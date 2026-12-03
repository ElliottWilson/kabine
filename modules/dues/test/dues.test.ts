// Membership fees: the Pix code, due dates, charges per plan, "I have paid" and the admin's answer, who sees what.
// Invented names only.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import type { PushJob } from "../../../worker/domain/notify";
import { type MailMessage, mailer } from "../../../worker/domain/email-login";
import { localToInstant } from "../../../worker/lib/time";
import { api, exec, freshDb, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { crc16, isPixKey, pixPayload } from "../shared/pix";
import { lastMonday, monthsOf, periodChargedIn } from "../shared/periods";
import { qrPng } from "../worker/qr-png";
import type { TemplateMessage } from "../../whatsapp/worker/graph";
import { transport } from "../../whatsapp/worker/settings";
import dues from "../worker";
import { duesDaily, remind } from "../worker/reminders";

describe("Pix code", () => {
  it("matches the Banco Central's example code to the checksum", () => {
    expect(pixPayload({ key: "123e4567-e12b-12d1-a456-426655440000", name: "Fulano de Tal", city: "BRASILIA" })).toBe(
      "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D",
    );
  });

  it("carries amount and reference, without accents, and a valid checksum", () => {
    const code = pixPayload({ key: "financeiro@example.org", name: "Clube Carioca", city: "Rio de Janeiro", amountCents: 10000, txid: "CR202701P12" });
    expect(code).toContain("0014br.gov.bcb.pix0122financeiro@example.org");
    expect(code).toContain("5406100.00");
    expect(code).toContain("6014Rio de Janeiro");
    expect(code).toContain("62150511CR202701P12");
    expect(code.slice(-4)).toBe(crc16(code.slice(0, -4)));
    expect(pixPayload({ key: "a@b.co", name: "São João", city: "Niterói" })).toContain("5908Sao Joao6007Niteroi");
  });

  it("knows a Pix key", () => {
    for (const ok of ["financeiro@example.org", "12345678901", "12345678000199", "+5521999991234", "123e4567-e12b-12d1-a456-426655440000"]) expect(isPixKey(ok)).toBe(true);
    for (const bad of ["", "abc", "1234", "+55219", "financeiro@example.org;", "a b@example.org", "x@example"]) expect(isPixKey(bad)).toBe(false);
  });
});

describe("QR code as a picture", () => {
  it("is a PNG of the code's size whose pixels unpack", async () => {
    const png = await qrPng("00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D");
    const view = new DataView(png.buffer, png.byteOffset);
    expect(String.fromCharCode(...png.slice(12, 16))).toBe("IHDR");
    const width = view.getUint32(16);
    expect(view.getUint32(20)).toBe(width);
    expect(width % 6).toBe(0);
    expect(width).toBeGreaterThan(200);
    // IDAT: inflate and count a filter byte plus one byte per pixel on every row
    const idatLength = view.getUint32(33);
    expect(String.fromCharCode(...png.slice(37, 41))).toBe("IDAT");
    const idat = png.slice(41, 41 + idatLength);
    const raw = new Uint8Array(await new Response(new Blob([idat]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    expect(raw.length).toBe(width * (width + 1));
    expect(String.fromCharCode(...png.slice(-8, -4))).toBe("IEND");
  });
});

describe("periods and due dates", () => {
  it("due on the last Monday of the month", () => {
    expect(lastMonday("2026-12")).toBe("2026-12-28");
    expect(lastMonday("2027-01")).toBe("2027-01-25");
    expect(lastMonday("2027-02")).toBe("2027-02-22");
    expect(lastMonday("2027-03")).toBe("2027-03-29");
    // The last day itself is a Monday
    expect(lastMonday("2027-05")).toBe("2027-05-31");
  });

  it("quarters in January, April, July and October; years in January", () => {
    expect(periodChargedIn("monthly", "2027-02")).toBe("2027-02");
    expect(periodChargedIn("quarterly", "2027-04")).toBe("2027-Q2");
    expect(periodChargedIn("quarterly", "2027-05")).toBeNull();
    expect(periodChargedIn("yearly", "2027-01")).toBe("2027");
    expect(periodChargedIn("yearly", "2027-02")).toBeNull();
    expect(monthsOf("2027-Q2")).toEqual(["2027-04", "2027-05", "2027-06"]);
    expect(monthsOf("2027")).toHaveLength(12);
  });
});

describe("charges and payments", () => {
  let adminCookie: string;
  let squad: number;
  let ana: number;
  let anaCookie: string;
  let bia: number;
  let caio: number;
  let davi: number;
  let pushes: PushJob[];
  const SETTINGS = {
    pixKey: "financeiro@example.org",
    name: "Clube de Rugby",
    city: "Rio de Janeiro",
    prices: { monthly: 10000, quarterly: 25000, yearly: 100000 },
    startMonth: "2026-01",
  };
  const setPlan = (personId: number, plan: string | null, amountCents?: number) =>
    api(`/dues/admin/members/${personId}`, { method: "PUT", cookie: adminCookie, body: { plan, amountCents } });
  const create = (month: string) => api(`/dues/admin/month/${month}/charges`, { cookie: adminCookie, body: {} });

  beforeEach(async () => {
    await freshDb();
    await season();
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, dues: true } });
    squad = await team("Adultos", "Adults");
    const admin = await person("Rita", { lastName: "Admin", admin: true });
    adminCookie = await loginAs(admin);
    ana = await person("Ana", { lastName: "Souza" });
    bia = await person("Bia", { lastName: "Lima" });
    caio = await person("Caio", { lastName: "Reis" });
    davi = await person("Davi", { lastName: "Melo" });
    for (const p of [ana, bia, caio, davi]) await member(p, squad);
    anaCookie = await loginAs(ana);
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
    pushes = [];
    vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
      pushes.push(...[...jobs].map((j) => j.body as PushJob));
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
    });
    expect((await api("/dues/admin/settings", { method: "PUT", cookie: adminCookie, body: SETTINGS })).status).toBe(200);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("only admins manage; a bad Pix key is refused", async () => {
    expect((await api("/dues/admin/month/2027-01", { cookie: anaCookie })).status).toBe(403);
    expect((await api("/dues/admin/settings", { method: "PUT", cookie: anaCookie, body: SETTINGS })).status).toBe(403);
    expect((await api("/dues/admin/settings", { method: "PUT", cookie: adminCookie, body: { ...SETTINGS, pixKey: "nope" } })).status).toBe(400);
  });

  it("each plan is charged in its month, once, and nothing a yearly fee already covers", async () => {
    await setPlan(ana, "monthly");
    await setPlan(bia, "quarterly");
    await setPlan(caio, "yearly", 90000);
    await setPlan(davi, "exempt");
    expect((await create("2027-01")).body).toEqual({ created: 3 });
    expect(await rows("SELECT person_id, period, amount_cents, due_on FROM dues_charges ORDER BY person_id")).toEqual([
      { person_id: ana, period: "2027-01", amount_cents: 10000, due_on: "2027-01-25" },
      { person_id: bia, period: "2027-Q1", amount_cents: 25000, due_on: "2027-01-25" },
      { person_id: caio, period: "2027", amount_cents: 90000, due_on: "2027-01-25" },
    ]);
    expect((await create("2027-01")).body).toEqual({ created: 0 });
    expect((await create("2027-02")).body).toEqual({ created: 1 }); // only the monthly one
    // Caio switches to monthly: the year he paid still covers March
    await setPlan(caio, "monthly");
    expect((await create("2027-03")).body).toEqual({ created: 1 }); // Ana only
    // Not before the first month
    await api("/dues/admin/settings", { method: "PUT", cookie: adminCookie, body: { ...SETTINGS, startMonth: "2027-06" } });
    expect((await create("2027-05")).body.error.code).toBe("before_start");
  });

  it("the member pays by Pix, says so, the admin answers: not received, then confirmed", async () => {
    await setPlan(ana, "monthly");
    await create("2026-01"); // in the past: late
    const mine = (await api("/dues/mine", { cookie: anaCookie })).body;
    const charge = mine.persons[0].charges[0];
    expect(charge).toMatchObject({ status: "open", late: true, amountCents: 10000, period: "2026-01" });
    expect(charge.pix).toContain("5406100.00");
    expect(charge.pix).toContain(charge.reference);

    // Someone else's charge is out of reach
    const biaCookie = await loginAs(bia);
    expect((await api(`/dues/charges/${charge.id}/report`, { cookie: biaCookie, body: {} })).status).toBe(404);
    expect((await api("/dues/mine", { cookie: biaCookie })).body.persons[0].charges).toEqual([]);

    expect((await api(`/dues/charges/${charge.id}/report`, { cookie: anaCookie, body: {} })).status).toBe(200);
    expect((await one<{ status: string }>("SELECT status FROM dues_charges WHERE id = ?", charge.id)).status).toBe("reported");

    pushes = [];
    expect((await api(`/dues/admin/charges/${charge.id}`, { method: "PUT", cookie: adminCookie, body: { status: "open" } })).status).toBe(200);
    expect(pushes).toHaveLength(1);
    expect((await api("/dues/mine", { cookie: anaCookie })).body.persons[0].charges[0]).toMatchObject({ status: "open", late: true, reportedAt: null });

    await api(`/dues/charges/${charge.id}/report`, { cookie: anaCookie, body: {} });
    await api(`/dues/admin/charges/${charge.id}`, { method: "PUT", cookie: adminCookie, body: { status: "paid" } });
    const paid = (await api("/dues/mine", { cookie: anaCookie })).body.persons[0].charges[0];
    expect(paid).toMatchObject({ status: "paid", late: false, pix: null });
  });

  it("members choose monthly, quarterly or yearly, not exempt; the admin month lists everyone", async () => {
    expect((await api("/dues/mine/plan", { method: "PUT", cookie: anaCookie, body: { personId: ana, plan: "quarterly" } })).status).toBe(200);
    expect((await api("/dues/mine/plan", { method: "PUT", cookie: anaCookie, body: { personId: ana, plan: "exempt" } })).status).toBe(400);
    expect((await api("/dues/mine/plan", { method: "PUT", cookie: anaCookie, body: { personId: bia, plan: "monthly" } })).status).toBe(403);
    const month = (await api("/dues/admin/month/2027-01", { cookie: adminCookie })).body;
    expect(month.rows.map((r: { person: { firstName: string }; plan: string | null }) => [r.person.firstName, r.plan])).toEqual([
      ["Ana", "quarterly"],
      ["Bia", null],
      ["Caio", null],
      ["Davi", null],
    ]);
  });

  it("a plan switch after paying keeps what was charged: a paid monthly fee stays a monthly fee", async () => {
    await setPlan(ana, "monthly");
    await create("2027-01");
    const id = (await one<{ id: number }>("SELECT id FROM dues_charges")).id;
    await api(`/dues/admin/charges/${id}`, { method: "PUT", cookie: adminCookie, body: { status: "paid" } });
    await api("/dues/mine/plan", { method: "PUT", cookie: anaCookie, body: { personId: ana, plan: "yearly" } });
    const row = (await api("/dues/admin/month/2027-01", { cookie: adminCookie })).body.rows.find((r: { person: { id: number } }) => r.person.id === ana);
    expect(row).toMatchObject({ plan: "yearly", charge: { plan: "monthly", amountCents: 10000, status: "paid" } });
    // Until January, monthly
    await create("2027-02");
    expect(await one("SELECT plan, amount_cents FROM dues_charges WHERE period = '2027-02'")).toEqual({ plan: "monthly", amount_cents: 10000 });
  });

  it("once a day from 9:00: the month's charges are created and the members told, once", async () => {
    await setPlan(ana, "monthly");
    await setPlan(bia, "quarterly");
    await duesDaily(env, localToInstant("2027-01-04T08:00"));
    expect(await rows("SELECT * FROM dues_charges")).toEqual([]);
    pushes = [];
    await duesDaily(env, localToInstant("2027-01-04T10:00"));
    expect(await rows("SELECT person_id, period FROM dues_charges ORDER BY person_id")).toEqual([
      { person_id: ana, period: "2027-01" },
      { person_id: bia, period: "2027-Q1" },
    ]);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.payload.tag).toBe("dues-2027-01");
    pushes = [];
    await duesDaily(env, localToInstant("2027-01-04T15:00"));
    expect(pushes).toEqual([]);
  });

  it("joining mid-quarter on a quarterly plan: monthly until the quarter starts", async () => {
    await setPlan(bia, "quarterly", 30000);
    expect((await create("2027-02")).body).toEqual({ created: 1 });
    expect(await one("SELECT period, plan, amount_cents FROM dues_charges WHERE person_id = ?", bia)).toEqual({ period: "2027-02", plan: "monthly", amount_cents: 10000 });
    await create("2027-03");
    await create("2027-04");
    expect((await rows<{ period: string }>("SELECT period FROM dues_charges WHERE person_id = ? ORDER BY id", bia)).map((r) => r.period)).toEqual(["2027-02", "2027-03", "2027-Q2"]);
  });

  it("reminders: 3 days before, on the due date, then weekly until paid; not while reported", async () => {
    await setPlan(ana, "monthly");
    await create("2027-01"); // due Monday Jan 25
    const sent = async (day: string) => {
      pushes = [];
      await remind(env, day);
      return pushes.length;
    };
    expect(await sent("2027-01-21")).toBe(0);
    expect(await sent("2027-01-22")).toBe(1);
    expect(await sent("2027-01-23")).toBe(0);
    expect(await sent("2027-01-25")).toBe(1);
    expect(await sent("2027-01-26")).toBe(0);
    expect(await sent("2027-01-31")).toBe(0);
    expect(await sent("2027-02-01")).toBe(1);
    const id = (await one<{ id: number }>("SELECT id FROM dues_charges")).id;
    await api(`/dues/charges/${id}/report`, { cookie: anaCookie, body: {} });
    expect(await sent("2027-02-08")).toBe(0);
    // "Not received": weekly again
    await api(`/dues/admin/charges/${id}`, { method: "PUT", cookie: adminCookie, body: { status: "open" } });
    expect(await sent("2027-02-08")).toBe(1);
  });

  it("an admin reminds one member now; only open fees, only admins", async () => {
    await setPlan(ana, "monthly");
    await create("2027-01");
    const id = (await one<{ id: number }>("SELECT id FROM dues_charges")).id;
    expect((await api(`/dues/admin/charges/${id}/remind`, { cookie: anaCookie, body: {} })).status).toBe(403);
    pushes = [];
    expect((await api(`/dues/admin/charges/${id}/remind`, { cookie: adminCookie, body: {} })).status).toBe(200);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.payload.tag).toBe(`dues-${id}`);
    expect((await one<{ last_reminded_on: string }>("SELECT last_reminded_on FROM dues_charges WHERE id = ?", id)).last_reminded_on).not.toBeNull();
    await api(`/dues/admin/charges/${id}`, { method: "PUT", cookie: adminCookie, body: { status: "paid" } });
    expect((await api(`/dues/admin/charges/${id}/remind`, { cookie: adminCookie, body: {} })).body.error.code).toBe("not_open");
  });

  it("whoever has no push gets the reminder by e-mail", async () => {
    const mails: MailMessage[] = [];
    vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
    await exec(`INSERT INTO app_meta (key, value) VALUES ('mail', '{"mode":"cloudflare","from":"clube@example.org","smtp":null}')`);
    await exec("DELETE FROM push_subscriptions WHERE account_id IN (SELECT id FROM accounts WHERE person_id = ?)", ana);
    await exec("UPDATE accounts SET email = 'ana@example.org', email_verified_at = '2026-11-01T00:00:00Z', locale = 'en' WHERE person_id = ?", ana);
    await setPlan(ana, "monthly");
    await create("2027-01");
    mails.length = 0;
    await remind(env, "2027-01-25");
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["ana@example.org", "Membership fee due today"]]);
    // The Pix code to copy, and its QR code as a picture
    expect(mails[0]!.text).toContain("Pix copia e cola");
    expect(mails[0]!.text).toContain("0014br.gov.bcb.pix");
    expect(mails[0]!.text).toContain("5406100.00");
    expect(mails[0]!.attachments).toEqual([expect.objectContaining({ filename: "pix-qr.png", type: "image/png", contentId: "pix-qr" })]);
    // The HTML version shows the QR inside the message, and the code to copy
    expect(mails[0]!.html).toContain('src="cid:pix-qr"');
    expect(mails[0]!.html).toContain("0014br.gov.bcb.pix");
    expect([...new Uint8Array(mails[0]!.attachments![0]!.content).slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("on WhatsApp: the fee template with its QR code as the picture, from a link only that charge's token opens", async () => {
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, dues: true, whatsapp: true } });
    const sent: { to: string; msg: TemplateMessage }[] = [];
    vi.spyOn(transport, "send").mockImplementation(async (_config, to, msg) => void sent.push({ to, msg }));
    const templates = { reminder: "lembrete_resposta", cancelled: "evento_cancelado", changed: "evento_alterado", documents: "documentos_pendentes", code: "codigo_verificacao" };
    const whatsapp = { phoneNumberId: "123456789012345", token: "EAAG-test-token-of-a-system-user-0123456789", language: "pt_BR", templates };
    expect((await api("/whatsapp/admin", { method: "PUT", cookie: adminCookie, body: whatsapp })).status).toBe(200);
    // Ana confirms her number with the code sent to it; a new number gets every kind of alert, fees included
    await api("/whatsapp/me", { cookie: anaCookie, body: { phone: "+5521999991234", consent: true } });
    expect((await api("/whatsapp/me/confirm", { cookie: anaCookie, body: { code: sent[0]!.msg.body[0] } })).status).toBe(200);
    expect((await api("/whatsapp/me", { cookie: anaCookie })).body.kinds).toContain("fees");
    sent.length = 0;
    await setPlan(ana, "monthly");
    await create("2027-01");
    await remind(env, "2027-01-25");
    expect(sent.map((s) => [s.to, s.msg.name])).toEqual([
      ["+5521999991234", "mensalidade"],
      ["+5521999991234", "mensalidade"],
    ]);
    const msg = sent[1]!.msg;
    expect(msg).toMatchObject({ language: "pt_BR", button: "profil/mensalidades" });
    expect(msg.body[0]).toBe("Ana");
    expect(msg.body[1]).toMatch(/^R\$\s100,00$/);
    const reference = msg.body[3]!;
    expect(msg.headerImage).toMatch(new RegExp(`^http://localhost:5173/api/dues/qr/${reference}/[A-Za-z0-9_-]{22}\\.png$`));
    // Meta fetches the picture without signing in: the PNG of the charge's Pix code
    const image = await exports.default.fetch(new Request(msg.headerImage!));
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect([...new Uint8Array(await image.arrayBuffer()).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    // A guessed token or another charge's reference opens nothing; once paid, the picture is gone
    const wrong = msg.headerImage!.replace(/\/[A-Za-z0-9_-]{22}\.png$/, "/AAAAAAAAAAAAAAAAAAAAAA.png");
    expect((await exports.default.fetch(new Request(wrong))).status).toBe(404);
    const other = msg.headerImage!.replace(`/qr/${reference}/`, `/qr/${reference.replace(/\d+$/, "999")}/`);
    expect((await exports.default.fetch(new Request(other))).status).toBe(404);
    await exec("UPDATE dues_charges SET status = 'paid' WHERE reference = ?", reference);
    expect((await exports.default.fetch(new Request(msg.headerImage!))).status).toBe(404);
    // Without "Membership fees" among her WhatsApp alerts, none come there
    await exec("UPDATE dues_charges SET status = 'open', last_reminded_on = NULL WHERE reference = ?", reference);
    expect((await api("/whatsapp/me/kinds", { method: "PUT", cookie: anaCookie, body: { kinds: ["reminders"] } })).status).toBe(200);
    sent.length = 0;
    await remind(env, "2027-01-25");
    expect(sent).toEqual([]);
  });

  it("the start page shows a plan to choose and fees due soon or late", async () => {
    await setPlan(ana, "monthly");
    expect((await api("/dues/mine/waiting", { cookie: await loginAs(bia) })).body.noPlan).toEqual([{ id: bia, firstName: "Bia", lastName: "Lima" }]);
    await create("2026-01"); // late
    const waiting = (await api("/dues/mine/waiting", { cookie: anaCookie })).body;
    expect(waiting.noPlan).toEqual([]);
    expect(waiting.due).toHaveLength(1);
    expect(waiting.due[0]).toMatchObject({ period: "2026-01", late: true, pix: null });
  });

  it("leaving the club removes the plan and what is still to pay", async () => {
    await setPlan(ana, "monthly");
    await create("2027-01");
    await env.DB.batch(dues.personLeaves!(env.DB, ana, "2027-01-01T00:00"));
    expect(await rows("SELECT * FROM dues_members")).toEqual([]);
    expect(await rows("SELECT * FROM dues_charges")).toEqual([]);
  });
});

describe("migration 202612032000_dues_reminders.sql", () => {
  it("existing charges have not been reminded yet", async () => {
    await upgradeFrom("202612032000_dues_reminders.sql");
    const p = (await one<{ id: number }>("INSERT INTO persons (first_name) VALUES ('Ana') RETURNING id")).id;
    await exec("INSERT INTO dues_charges (person_id, period, plan, amount_cents, due_on, reference) VALUES (?, '2027-01', 'monthly', 10000, '2027-01-25', 'X1')", p);
    await migrateRest();
    expect(await one("SELECT last_reminded_on FROM dues_charges")).toEqual({ last_reminded_on: null });
  });
});

describe("migration 202612031500_dues_tables.sql", () => {
  it("adds the empty tables to an existing club", async () => {
    await upgradeFrom("202612031500_dues_tables.sql");
    await migrateRest();
    expect(await rows("SELECT * FROM dues_members")).toEqual([]);
    expect(await rows("SELECT * FROM dues_charges")).toEqual([]);
  });
});
