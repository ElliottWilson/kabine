// One-off charges of the membership fees module: installments, charging picked people or an event's, paying by Pix,
// the admin's answers, reminders, removing people, the export of everything. Invented names only.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import type { PushJob } from "../../../worker/domain/notify";
import { type MailMessage, mailer } from "../../../worker/domain/email-login";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import type { TemplateMessage } from "../../whatsapp/worker/graph";
import { transport } from "../../whatsapp/worker/settings";
import { addMonthsClamped, installmentsOf } from "../shared/installments";
import dues from "../worker";
import { qrLink, remind } from "../worker/reminders";

describe("installments", () => {
  it("split evenly, the remainder on the first, a month apart", () => {
    expect(installmentsOf(100000, 3, "2027-02-10")).toEqual([
      { installment: 1, amountCents: 33334, dueOn: "2027-02-10" },
      { installment: 2, amountCents: 33333, dueOn: "2027-03-10" },
      { installment: 3, amountCents: 33333, dueOn: "2027-04-10" },
    ]);
    expect(installmentsOf(5000, 1, "2027-02-10")).toEqual([{ installment: 1, amountCents: 5000, dueOn: "2027-02-10" }]);
  });

  it("a day the month does not have becomes its last day", () => {
    expect(addMonthsClamped("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2027-01-31", 2)).toBe("2027-03-31");
    expect(addMonthsClamped("2027-11-30", 3)).toBe("2028-02-29");
    expect(installmentsOf(30000, 3, "2027-01-31").map((i) => i.dueOn)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });
});

describe("one-off charges", () => {
  let adminCookie: string;
  let squad: number;
  let ana: number;
  let anaCookie: string;
  let bia: number;
  let caio: number;
  let davi: number;
  let coach: number;
  let pushes: PushJob[];
  const SETTINGS = {
    pixKey: "financeiro@example.org",
    name: "Clube de Rugby",
    city: "Rio de Janeiro",
    prices: { monthly: 10000, quarterly: 25000, yearly: 100000 },
    startMonth: "2026-01",
  };
  const newItem = (body: Record<string, unknown>) =>
    api("/dues/admin/items", {
      cookie: adminCookie,
      body: { title: "Kit 2027", amountCents: 30000, installments: 1, firstDueOn: "2027-02-10", ...body },
    });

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
    coach = await person("Otto", { lastName: "Treinador" });
    for (const p of [ana, bia, caio, davi]) await member(p, squad);
    await member(coach, squad, "coach");
    anaCookie = await loginAs(ana);
    // Everyone has an account with push
    for (const p of [bia, caio, davi, coach]) await loginAs(p);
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

  it("only admins make and see charges; the Pix key must be set up; installments of at least R$ 1", async () => {
    expect((await api("/dues/admin/items", { cookie: anaCookie })).status).toBe(403);
    expect((await api("/dues/admin/items", { cookie: anaCookie, body: { title: "x", amountCents: 1000, installments: 1, firstDueOn: "2027-02-10", personIds: [ana] } })).status).toBe(
      403,
    );
    expect((await api("/dues/admin/payers", { cookie: anaCookie })).status).toBe(403);
    expect((await api("/dues/admin/export", { cookie: anaCookie })).status).toBe(403);
    expect((await newItem({ amountCents: 1000, installments: 12, personIds: [ana] })).status).toBe(400);
    expect((await newItem({ personIds: [] })).status).toBe(400);
    expect((await newItem({ personIds: [ana, 999999] })).body.error.code).toBe("unknown_person");
    await exec("DELETE FROM app_meta WHERE key = 'dues'");
    expect((await newItem({ personIds: [ana] })).body.error.code).toBe("dues_not_set_up");
  });

  it("charges each person every installment and tells them once, with the Pix code by e-mail", async () => {
    const mails: MailMessage[] = [];
    vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
    await exec(`INSERT INTO app_meta (key, value) VALUES ('mail', '{"mode":"cloudflare","from":"clube@example.org","smtp":null}')`);
    await exec("DELETE FROM push_subscriptions WHERE account_id IN (SELECT id FROM accounts WHERE person_id = ?)", bia);
    await exec("UPDATE accounts SET email = 'bia@example.org', email_verified_at = '2026-11-01T00:00:00Z', locale = 'en' WHERE person_id = ?", bia);
    pushes = [];
    const res = await newItem({ title: "Tour 2027", amountCents: 90000, installments: 3, firstDueOn: "2027-01-31", personIds: [ana, bia, ana] });
    expect(res.status).toBe(200);
    expect(res.body.charged).toBe(2);
    const charged = await rows<{ person_id: number; installment: number; amount_cents: number; due_on: string; reference: string }>(
      "SELECT person_id, installment, amount_cents, due_on, reference FROM dues_item_charges ORDER BY person_id, installment",
    );
    expect(charged.map((r) => [r.person_id, r.installment, r.amount_cents, r.due_on])).toEqual([
      [ana, 1, 30000, "2027-01-31"],
      [ana, 2, 30000, "2027-02-28"],
      [ana, 3, 30000, "2027-03-31"],
      [bia, 1, 30000, "2027-01-31"],
      [bia, 2, 30000, "2027-02-28"],
      [bia, 3, 30000, "2027-03-31"],
    ]);
    // References: never like a fee's (which never end in N and a number), unique
    expect(charged[0]!.reference).toMatch(new RegExp(`^[A-Z0-9]+X${res.body.id}P${ana}N1$`));
    expect(new Set(charged.map((r) => r.reference)).size).toBe(6);
    // A push for Ana, an e-mail for Bia who has no push, with the first installment's Pix code
    expect(pushes.map((p) => p.payload.tag)).toEqual([`dues-item-${res.body.id}`]);
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["bia@example.org", "New charge"]]);
    expect(mails[0]!.text).toContain("5406300.00");
    expect(mails[0]!.text).toContain(`P${bia}N1`);
  });

  it("the payer sees it with the Pix code, reports it, the admin answers; nobody else reaches it", async () => {
    const { id } = (await newItem({ title: "Bus to the away game", amountCents: 4000, firstDueOn: "2026-01-10", personIds: [ana, coach] })).body;
    const mine = (await api("/dues/mine", { cookie: anaCookie })).body;
    expect(mine.persons).toHaveLength(1);
    expect(mine.persons[0]).toMatchObject({ member: true });
    const charge = mine.persons[0].charges[0];
    expect(charge).toMatchObject({ kind: "item", status: "open", late: true, amountCents: 4000, period: null, plan: null, item: { id, title: "Bus to the away game", installment: 1, installments: 1 } });
    expect(charge.pix).toContain("540540.00");
    expect(charge.pix).toContain(charge.reference);

    // A coach pays no fees, but sees the charge
    const coachMine = (await api("/dues/mine", { cookie: await loginAs(coach) })).body;
    expect(coachMine.persons).toHaveLength(1);
    expect(coachMine.persons[0]).toMatchObject({ member: false, plan: null });
    expect(coachMine.persons[0].charges).toHaveLength(1);

    // Someone else's charge is out of reach, and fee ids are not item ids
    const biaCookie = await loginAs(bia);
    expect((await api(`/dues/item-charges/${charge.id}/report`, { cookie: biaCookie, body: {} })).status).toBe(404);
    expect((await api(`/dues/charges/${charge.id}/report`, { cookie: anaCookie, body: {} })).status).toBe(404);

    expect((await api(`/dues/item-charges/${charge.id}/report`, { cookie: anaCookie, body: {} })).status).toBe(200);
    expect((await one<{ status: string }>("SELECT status FROM dues_item_charges WHERE id = ?", charge.id)).status).toBe("reported");
    pushes = [];
    expect((await api(`/dues/admin/item-charges/${charge.id}`, { method: "PUT", cookie: adminCookie, body: { status: "open" } })).status).toBe(200);
    expect(pushes).toHaveLength(1);
    await api(`/dues/item-charges/${charge.id}/report`, { cookie: anaCookie, body: {} });
    await api(`/dues/admin/item-charges/${charge.id}`, { method: "PUT", cookie: adminCookie, body: { status: "paid" } });
    expect((await api("/dues/mine", { cookie: anaCookie })).body.persons[0].charges[0]).toMatchObject({ status: "paid", pix: null });
    expect(await one("SELECT action FROM audit_log WHERE action = 'dues.item_settle' ORDER BY id DESC LIMIT 1")).toEqual({ action: "dues.item_settle" });

    const view = (await api(`/dues/admin/items/${id}`, { cookie: adminCookie })).body;
    expect(view.item.counts).toMatchObject({ persons: 2, paid: 1, late: 1, collectedCents: 4000, expectedCents: 8000 });
    expect(view.rows.map((r: { person: { firstName: string } }) => r.person.firstName)).toEqual(["Ana", "Otto"]);
  });

  it("parents in charge see and pay their child's charge", async () => {
    const mom = await person("Lia", { lastName: "Souza" });
    await guardian(mom, ana);
    await exec("UPDATE teams SET parents_enabled = 1 WHERE id = ?", squad);
    await newItem({ personIds: [ana] });
    const momCookie = await loginAs(mom);
    const mine = (await api("/dues/mine", { cookie: momCookie })).body;
    const forAna = mine.persons.find((p: { person: { id: number } }) => p.person.id === ana);
    expect(forAna.charges).toHaveLength(1);
    expect((await api(`/dues/item-charges/${forAna.charges[0].id}/report`, { cookie: momCookie, body: {} })).status).toBe(200);
  });

  it("from an event: its people taking part are proposed, the charge shows on the event page", async () => {
    const trip = await eventIn(squad, 10, { kind: "special", title: "Trip to the tournament" });
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01T00:00:00Z')", trip, davi);
    const payers = (await api(`/dues/admin/events/${trip}/payers`, { cookie: adminCookie })).body;
    expect(payers.title).toBe("Trip to the tournament");
    expect([...payers.personIds].sort()).toEqual([ana, bia, caio].sort());
    expect((await api(`/dues/admin/events/${trip}/payers`, { cookie: anaCookie })).status).toBe(403);

    // Before a charge: only admins get the section (to make one)
    expect((await api(`/events/${trip}`, { cookie: anaCookie })).body.modules.dues).toBeUndefined();
    expect((await api(`/events/${trip}`, { cookie: adminCookie })).body.modules.dues).toEqual({ canCreate: true, items: [], mine: [] });

    const { id } = (await newItem({ title: "Transport", amountCents: 5000, eventId: trip, personIds: payers.personIds })).body;
    const section = (await api(`/events/${trip}`, { cookie: anaCookie })).body.modules.dues;
    expect(section).toMatchObject({ canCreate: false, items: [], mine: [{ kind: "item", amountCents: 5000, pix: null, item: { title: "Transport" } }] });
    // Davi said no and was not charged: nothing for him
    expect((await api(`/events/${trip}`, { cookie: await loginAs(davi) })).body.modules.dues).toBeUndefined();
    expect((await api(`/events/${trip}`, { cookie: adminCookie })).body.modules.dues.items).toEqual([{ id, title: "Transport", paid: 0, total: 3 }]);
    const list = (await api("/dues/admin/items", { cookie: adminCookie })).body;
    expect(list.items[0]).toMatchObject({ id, event: { id: trip, title: "Trip to the tournament" }, counts: { persons: 3 } });
    // Trainings have no section
    const training = await eventIn(squad, 3);
    expect((await api(`/events/${training}`, { cookie: adminCookie })).body.modules.dues).toBeUndefined();
  });

  it("reminders for each installment: 3 days before, on the due date, then weekly; on the start page when due", async () => {
    await newItem({ amountCents: 20000, installments: 2, firstDueOn: "2027-02-10", personIds: [ana] });
    const sent = async (day: string) => {
      pushes = [];
      await remind(env, day);
      return pushes.map((p) => p.payload.tag);
    };
    expect(await sent("2027-02-06")).toEqual([]);
    expect((await sent("2027-02-07")).length).toBe(1);
    expect(await sent("2027-02-08")).toEqual([]);
    expect((await sent("2027-02-10")).length).toBe(1);
    expect((await sent("2027-02-17")).length).toBe(1);
    // The late first one weekly, and the second from 3 days before its due date
    expect(await sent("2027-03-07")).toHaveLength(2);
    expect(await sent("2027-03-10")).toHaveLength(1);
    expect(pushes.every((p) => p.payload.url === "/profil/mensalidades")).toBe(true);
    // "I have paid" pauses them: only the second one after a week
    const first = await one<{ id: number }>("SELECT id FROM dues_item_charges WHERE installment = 1");
    await api(`/dues/item-charges/${first.id}/report`, { cookie: anaCookie, body: {} });
    expect(await sent("2027-03-17")).toHaveLength(1);
  });

  it("the start page card shows installments due within 3 days or late, not reported ones", async () => {
    await newItem({ amountCents: 20000, installments: 2, firstDueOn: "2026-01-10", personIds: [ana] }); // both late
    const first = await one<{ id: number }>("SELECT id FROM dues_item_charges WHERE installment = 1");
    await api(`/dues/item-charges/${first.id}/report`, { cookie: anaCookie, body: {} });
    const waiting = (await api("/dues/mine/waiting", { cookie: anaCookie })).body;
    expect(waiting.due.map((c: { kind: string; late: boolean; item: { installment: number } }) => [c.kind, c.late, c.item.installment])).toEqual([["item", true, 2]]);
  });

  it("an admin reminds one installment now; the QR picture link works for it", async () => {
    await newItem({ personIds: [ana] });
    const charge = await one<{ id: number; reference: string }>("SELECT id, reference FROM dues_item_charges");
    expect((await api(`/dues/admin/item-charges/${charge.id}/remind`, { cookie: anaCookie, body: {} })).status).toBe(403);
    pushes = [];
    expect((await api(`/dues/admin/item-charges/${charge.id}/remind`, { cookie: adminCookie, body: {} })).status).toBe(200);
    expect(pushes.map((p) => p.payload.tag)).toEqual([`dues-item-charge-${charge.id}`]);
    const link = await qrLink(env, charge.reference);
    const image = await exports.default.fetch(new Request(link!));
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    await exec("UPDATE dues_item_charges SET status = 'paid'");
    expect((await exports.default.fetch(new Request(link!))).status).toBe(404);
  });

  it("on WhatsApp: the charge template with what it is for and the installment, its QR code as the picture", async () => {
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, dues: true, whatsapp: true } });
    const sent: { to: string; msg: TemplateMessage }[] = [];
    vi.spyOn(transport, "send").mockImplementation(async (_config, to, msg) => void sent.push({ to, msg }));
    // Settings from before the charge template existed: it gets its default name
    const templates = { reminder: "lembrete_resposta", cancelled: "evento_cancelado", changed: "evento_alterado", documents: "documentos_pendentes", fee: "mensalidade", code: "codigo_verificacao" };
    const whatsapp = { phoneNumberId: "123456789012345", token: "EAAG-test-token-of-a-system-user-0123456789", language: "pt_BR", templates };
    expect((await api("/whatsapp/admin", { method: "PUT", cookie: adminCookie, body: whatsapp })).status).toBe(200);
    expect((await api("/whatsapp/admin", { cookie: adminCookie })).body.templates.charge).toBe("cobranca_avulsa");
    await api("/whatsapp/me", { cookie: anaCookie, body: { phone: "+5521999991234", consent: true } });
    expect((await api("/whatsapp/me/confirm", { cookie: anaCookie, body: { code: sent[0]!.msg.body[0] } })).status).toBe(200);
    sent.length = 0;

    await newItem({ title: "Kit 2027", amountCents: 30000, installments: 2, firstDueOn: "2027-02-10", personIds: [ana] });
    expect(sent.map((s) => [s.to, s.msg.name])).toEqual([["+5521999991234", "cobranca_avulsa"]]);
    const msg = sent[0]!.msg;
    expect(msg).toMatchObject({ language: "pt_BR", button: "profil/mensalidades" });
    expect(msg.body.slice(0, 3)).toEqual(["Ana", "Kit 2027, parcela 1 de 2", expect.stringMatching(/^R\$\s150,00$/)]);
    const first = await one<{ reference: string }>("SELECT reference FROM dues_item_charges WHERE installment = 1");
    expect(msg.body[4]).toBe(first.reference);
    // Meta fetches the picture without signing in: the PNG of that installment's Pix code
    expect(msg.headerImage).toBe(await qrLink(env, first.reference));
    const image = await exports.default.fetch(new Request(msg.headerImage!));
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");

    // Each installment's reminder names its own installment
    sent.length = 0;
    await remind(env, "2027-03-07");
    expect(sent.map((s) => [s.msg.name, s.msg.body[1]]).sort()).toEqual([
      ["cobranca_avulsa", "Kit 2027, parcela 1 de 2"],
      ["cobranca_avulsa", "Kit 2027, parcela 2 de 2"],
    ]);

    // A single payment is named by its title alone; a renamed template is used
    expect((await api("/whatsapp/admin", { method: "PUT", cookie: adminCookie, body: { ...whatsapp, templates: { ...templates, charge: "cobranca_v2" } } })).status).toBe(200);
    sent.length = 0;
    await newItem({ title: "Ônibus para Niterói", amountCents: 4000, personIds: [ana] });
    expect(sent.map((s) => [s.msg.name, s.msg.body[1]])).toEqual([["cobranca_v2", "Ônibus para Niterói"]]);

    // With "Payments" switched off among her WhatsApp alerts, none come there
    expect((await api("/whatsapp/me/kinds", { method: "PUT", cookie: anaCookie, body: { kinds: ["reminders"] } })).status).toBe(200);
    sent.length = 0;
    await newItem({ title: "Jogo em Petrópolis", amountCents: 3000, personIds: [ana] });
    expect(sent).toEqual([]);
  });

  it("people added later get every installment; removing someone drops only what is open", async () => {
    const { id } = (await newItem({ amountCents: 20000, installments: 2, personIds: [ana] })).body;
    pushes = [];
    expect((await api(`/dues/admin/items/${id}/persons`, { cookie: adminCookie, body: { personIds: [ana, bia] } })).body).toEqual({ charged: 1 });
    expect(pushes).toHaveLength(1);
    expect(await rows("SELECT person_id, installment FROM dues_item_charges WHERE person_id = ? ORDER BY installment", bia)).toEqual([
      { person_id: bia, installment: 1 },
      { person_id: bia, installment: 2 },
    ]);
    // Bia paid the first installment, then drops out: the second goes, the first stays
    await exec("UPDATE dues_item_charges SET status = 'paid' WHERE person_id = ? AND installment = 1", bia);
    expect((await api(`/dues/admin/items/${id}/persons/${bia}`, { method: "DELETE", cookie: adminCookie })).body).toEqual({ removed: 1 });
    expect(await rows("SELECT installment, status FROM dues_item_charges WHERE person_id = ?", bia)).toEqual([{ installment: 1, status: "paid" }]);
    // With a payment the charge cannot be deleted; without, it can
    expect((await api(`/dues/admin/items/${id}`, { method: "DELETE", cookie: adminCookie })).body.error.code).toBe("item_has_payments");
    await exec("UPDATE dues_item_charges SET status = 'waived' WHERE person_id = ?", bia);
    expect((await api(`/dues/admin/items/${id}`, { method: "DELETE", cookie: adminCookie })).status).toBe(200);
    expect(await rows("SELECT * FROM dues_item_charges")).toEqual([]);
  });

  it("title and note change; amounts stay", async () => {
    const { id } = (await newItem({ personIds: [ana] })).body;
    expect((await api(`/dues/admin/items/${id}`, { method: "PUT", cookie: adminCookie, body: { title: "Kit 2027 (jersey and shorts)", note: "Sizes at training" } })).status).toBe(200);
    expect(await one("SELECT title, note, amount_cents FROM dues_items")).toEqual({ title: "Kit 2027 (jersey and shorts)", note: "Sizes at training", amount_cents: 30000 });
  });

  it("the export has every fee and charge, also of people who left", async () => {
    await api(`/dues/admin/members/${bia}`, { method: "PUT", cookie: adminCookie, body: { plan: "monthly" } });
    await api("/dues/admin/month/2027-01/charges", { cookie: adminCookie, body: {} });
    await newItem({ title: "Kit, size M", amountCents: 20000, installments: 2, firstDueOn: "2027-02-10", personIds: [ana, bia] });
    await exec("UPDATE dues_item_charges SET status = 'paid', settled_at = '2027-02-11T10:00:00Z', settled_by = (SELECT id FROM persons WHERE first_name = 'Rita') WHERE person_id = ? AND installment = 1", bia);
    await env.DB.batch(dues.personLeaves!(env.DB, bia, "2027-03-01T00:00"));
    await exec("UPDATE persons SET is_former = 1 WHERE id = ?", bia);
    await exec("UPDATE accounts SET locale = 'en' WHERE person_id = (SELECT id FROM persons WHERE first_name = 'Rita')");
    const res = await exports.default.fetch(new Request("http://localhost/api/dues/admin/export", { headers: { cookie: adminCookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    const lines = (await res.text()).replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Name,Kind,What,Installment,Amount (R$),Due,Reference,Status,Reported on,Settled on,Settled by");
    // Ana's two installments; Bia's paid first installment stays after leaving, her open ones and fee are gone
    expect(lines.slice(1).map((l) => l.replace(/,[A-Z0-9]+X\d+P\d+N\d,/, ",REF,"))).toEqual([
      'Ana Souza,One-off charge,"Kit, size M",1/2,100.00,2027-02-10,REF,open,,,',
      'Bia Lima,One-off charge,"Kit, size M",1/2,100.00,2027-02-10,REF,paid,,2027-02-11,Rita Admin',
      'Ana Souza,One-off charge,"Kit, size M",2/2,100.00,2027-03-10,REF,open,,,',
    ]);
    expect(await one("SELECT action FROM audit_log WHERE action = 'dues.export_all'")).toEqual({ action: "dues.export_all" });
  });

  it("leaving the club removes what is still to pay", async () => {
    await newItem({ amountCents: 20000, installments: 2, personIds: [ana] });
    await exec("UPDATE dues_item_charges SET status = 'paid' WHERE installment = 1");
    await env.DB.batch(dues.personLeaves!(env.DB, ana, "2027-01-01T00:00"));
    expect(await rows("SELECT installment, status FROM dues_item_charges")).toEqual([{ installment: 1, status: "paid" }]);
  });
});

describe("migration 202612141400_dues_items.sql", () => {
  it("adds the empty tables to an existing club, fees untouched", async () => {
    await upgradeFrom("202612141400_dues_items.sql");
    const p = (await one<{ id: number }>("INSERT INTO persons (first_name) VALUES ('Ana') RETURNING id")).id;
    await exec("INSERT INTO dues_charges (person_id, period, plan, amount_cents, due_on, reference) VALUES (?, '2027-01', 'monthly', 10000, '2027-01-25', 'X1')", p);
    await migrateRest();
    expect(await rows("SELECT * FROM dues_items")).toEqual([]);
    expect(await rows("SELECT * FROM dues_item_charges")).toEqual([]);
    expect(await one("SELECT reference FROM dues_charges")).toEqual({ reference: "X1" });
  });
});
