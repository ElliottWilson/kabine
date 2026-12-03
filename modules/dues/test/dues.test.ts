// Membership fees: the Pix code, due dates, charges per plan, "I have paid" and the admin's answer, who sees what.
// Invented names only.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import type { PushJob } from "../../../worker/domain/notify";
import { api, exec, freshDb, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { crc16, isPixKey, pixPayload } from "../shared/pix";
import { lastMonday, monthsOf, periodChargedIn } from "../shared/periods";
import dues from "../worker";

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
    for (const bad of ["", "abc", "1234", "+55219"]) expect(isPixKey(bad)).toBe(false);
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

  it("leaving the club removes the plan and what is still to pay", async () => {
    await setPlan(ana, "monthly");
    await create("2027-01");
    await env.DB.batch(dues.personLeaves!(env.DB, ana, "2027-01-01T00:00"));
    expect(await rows("SELECT * FROM dues_members")).toEqual([]);
    expect(await rows("SELECT * FROM dues_charges")).toEqual([]);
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
