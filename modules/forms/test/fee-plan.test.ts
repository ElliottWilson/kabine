// The fee plan question: options and prices from the membership fees, the plan set there, another amount suggested to
// the admins, and a plan changed later never overwritten by the form. Invented names only.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import { api, exec, freshDb, guardian, loginAs, member, one, person, rows, season, team } from "../../../test/helpers";
import { definitionProblem } from "../shared/rules";
import type { FieldDef } from "../types";

const FIELDS: FieldDef[] = [
  { key: "name", type: "text", label: "Nome completo", required: true },
  { key: "fee", type: "plan", label: "Como você quer contribuir?", otherOption: true, required: true },
];
const SETTINGS = {
  pixKey: "financeiro@example.org",
  name: "Clube de Rugby",
  city: "Rio de Janeiro",
  prices: { monthly: 10000, quarterly: 27500, yearly: 100000 },
  startMonth: "2026-01",
};

let squad: number;
let adminCookie: string;
let rui: number;
let ruiCookie: string;
let form: number;

const switchOn = (modules: Record<string, boolean>) => saveClub(env.DB, { modules: { ...DEFAULT_MODULES, forms: true, dues: true, ...modules } });
const page = (cookie = ruiCookie, personId = rui) => api(`/forms/${form}/people/${personId}`, { cookie });
const save = (answers: Record<string, unknown>, cookie = ruiCookie, personId = rui) =>
  api(`/forms/${form}/people/${personId}`, { method: "PUT", cookie, body: { answers: { name: "Rui Matos", ...answers } } });
const planOf = (personId = rui) => one<{ plan: string; amount_cents: number | null }>("SELECT plan, amount_cents FROM dues_members WHERE person_id = ?", personId);
const stored = async (personId = rui) => JSON.parse((await one<{ answers: string }>("SELECT answers FROM form_answers WHERE person_id = ?", personId))!.answers);
const setByAdmin = (plan: string | null, amountCents?: number) => api(`/dues/admin/members/${rui}`, { method: "PUT", cookie: adminCookie, body: { plan, amountCents } });
const waiting = async (cookie = ruiCookie) => (await api("/dues/mine/waiting", { cookie })).body.noPlan;
const planField = (body: any) => body.form.fields.find((f: FieldDef) => f.type === "plan") as FieldDef | undefined;

/** The prices in the options, whatever the language writes around them */
const prices = (body: any) => planField(body)!.plans!.map((p) => p.label.replace(/\D/g, ""));

async function openForm(fields = FIELDS) {
  form = (await api("/forms/admin", { cookie: adminCookie, body: { title: "Inscrição" } })).body.id as number;
  return api(`/forms/admin/${form}`, { method: "PUT", cookie: adminCookie, body: { title: "Inscrição", fields, teamIds: null, dueOn: null, isOpen: true, onJoin: true } });
}

beforeEach(async () => {
  await freshDb();
  await season();
  await switchOn({});
  squad = await team("Adultos", "Adults");
  adminCookie = await loginAs(await person("Rita", { lastName: "Admin", admin: true }));
  rui = await person("Rui", { lastName: "Matos" });
  await member(rui, squad);
  ruiCookie = await loginAs(rui);
  expect((await api("/dues/admin/settings", { method: "PUT", cookie: adminCookie, body: SETTINGS })).status).toBe(200);
  expect((await openForm()).status).toBe(200);
});

describe("fee plan question in a form", () => {
  it("offers the club's plans and prices, sets the plan, and nobody is asked again", async () => {
    const before = (await page()).body;
    expect(planField(before)!.plans!.map((p) => p.plan)).toEqual(["monthly", "quarterly", "yearly"]);
    expect(prices(before)).toEqual(["100", "275", "1000"]);
    expect(await waiting()).toHaveLength(1);
    expect((await save({})).body.error.code).toBe("missing");
    expect((await save({ fee: "weekly" })).body.error.code).toBe("missing"); // only what the club offers
    expect((await save({ fee: "exempt" })).body.error.code).toBe("missing");

    const saved = await save({ fee: "yearly" });
    expect(saved.body).toMatchObject({ answers: { fee: "yearly" }, status: { answered: true, missing: [] } });
    expect(await planOf()).toEqual({ plan: "yearly", amount_cents: null });
    expect(await waiting()).toEqual([]);

    // New prices show in the form without touching it
    await api("/dues/admin/settings", { method: "PUT", cookie: adminCookie, body: { ...SETTINGS, prices: { ...SETTINGS.prices, quarterly: 28000 } } });
    expect(prices((await page()).body)[1]).toBe("280");
    // Prices and names of the plans are not stored with the form
    expect((await api(`/forms/admin/${form}`, { cookie: adminCookie })).body.form.fields[1]).toEqual(FIELDS[1]);
  });

  it("a plan changed under Payments stays when the form is saved again", async () => {
    await save({ fee: "monthly" });
    await api("/dues/mine/plan", { method: "PUT", cookie: ruiCookie, body: { personId: rui, plan: "quarterly" } });
    expect((await page()).body.answers.fee).toBe("quarterly");
    // The app leaves the question out when it was not touched (a page opened before the change)
    const again = await save({});
    expect(again.status).toBe(200);
    expect(again.body.answers.fee).toBe("quarterly");
    expect(await planOf()).toEqual({ plan: "quarterly", amount_cents: null });
    // An own amount an admin set shows on the plan and stays too
    await setByAdmin("monthly", 5000);
    const shown = (await page()).body;
    expect(prices(shown)[0]).toBe("50");
    await save({ fee: shown.answers.fee });
    expect(await planOf()).toEqual({ plan: "monthly", amount_cents: 5000 });
  });

  it("a plan chosen under Payments first is already filled in", async () => {
    await api("/dues/mine/plan", { method: "PUT", cookie: ruiCookie, body: { personId: rui, plan: "monthly" } });
    expect((await page()).body).toMatchObject({ answers: { fee: "monthly" }, status: { answered: false } });
    expect((await save({})).status).toBe(200);
    expect(await planOf()).toMatchObject({ plan: "monthly" });
  });

  it("another amount without the amount is refused, also where the question is optional; nothing is dropped quietly", async () => {
    await openForm([FIELDS[0]!, { ...FIELDS[1]!, required: false }]);
    for (const answers of [{ fee: "__other" }, { fee: "__other", "fee:other": "  " }]) {
      const res = await save(answers);
      expect([res.status, res.body.error?.code]).toEqual([400, "missing"]);
      expect(res.body.error.message).toContain("Como você quer contribuir?");
    }
    expect(await rows("SELECT person_id FROM form_answers")).toEqual([]);
    // Leaving the question out is still fine
    expect((await save({})).status).toBe(200);
    // Someone who left it empty before it was checked is asked for it again
    await exec(`UPDATE form_answers SET answers = '{"name":"Rui Matos","fee":"__other"}'`);
    expect((await page()).body.status.missing).toEqual(["Como você quer contribuir?"]);
    expect((await save({})).body.error.code).toBe("missing");
    expect((await save({ fee: "__other", "fee:other": "R$ 10" })).status).toBe(200);
  });

  it("another amount waits for an admin: not asked again, not charged, shown with the suggestion", async () => {
    expect((await save({ fee: "__other" })).body.error.code).toBe("missing"); // the amount is needed
    expect((await save({ fee: "__other", "fee:other": "R$ 10" })).body.answers).toMatchObject({ fee: "__other", "fee:other": "R$ 10" });
    expect(await planOf()).toBeNull();
    // However the form's JSON is written (a restored or imported one)
    await exec("UPDATE forms SET fields = replace(fields, '\"type\":', '\"type\": ')");
    expect(await waiting()).toEqual([]);
    expect((await api("/dues/mine", { cookie: ruiCookie })).body.persons[0]).toMatchObject({ plan: null, suggestion: "R$ 10" });
    const month = (await api("/dues/admin/month/2026-02", { cookie: adminCookie })).body;
    expect(month.rows).toMatchObject([{ person: { id: rui }, plan: null, suggestion: "R$ 10" }]);
    expect((await api("/dues/admin/month/2026-02/charges", { cookie: adminCookie, body: {} })).body.created).toBe(0);

    // The admin agrees: the form shows the plan with that amount, and the suggestion is settled
    await setByAdmin("monthly", 1000);
    const agreed = (await page()).body;
    expect(agreed.answers).toEqual({ name: "Rui Matos", fee: "monthly" });
    expect(prices(agreed)[0]).toBe("10");
    expect(await stored()).toEqual({ name: "Rui Matos" });
    expect((await api("/dues/admin/month/2026-02", { cookie: adminCookie })).body.rows[0].suggestion).toBeNull();
  });

  it("an admin turns a suggestion down: the app asks again; with a plan, suggesting an amount gives it up", async () => {
    await save({ fee: "__other", "fee:other": "R$ 10" });
    await setByAdmin(null);
    expect(await waiting()).toMatchObject([{ id: rui }]);
    expect((await api("/forms/mine", { cookie: ruiCookie })).body.forms[0].status.missing).toEqual(["Como você quer contribuir?"]);
    await save({ fee: "monthly" });
    await save({ fee: "__other", "fee:other": "R$ 20" });
    expect(await planOf()).toBeNull();
    // Choosing a plan under Payments settles it as well
    await api("/dues/mine/plan", { method: "PUT", cookie: ruiCookie, body: { personId: rui, plan: "yearly" } });
    expect((await page()).body.answers).toEqual({ name: "Rui Matos", fee: "yearly" });
    expect(await stored()).toEqual({ name: "Rui Matos" });
  });

  it("someone exempt sees that and cannot change it", async () => {
    await setByAdmin("exempt");
    const shown = (await page()).body;
    expect(planField(shown)).toMatchObject({ planFixed: true, plans: [{ plan: "exempt" }] });
    expect(planField(shown)!.otherOption).toBeUndefined();
    for (const answers of [{}, { fee: "monthly" }, { fee: "__other", "fee:other": "R$ 1" }, { fee: "exempt" }]) expect((await save(answers)).status).toBe(200);
    expect(await planOf()).toMatchObject({ plan: "exempt" });
  });

  it("without membership fees the question is left out, and a suggestion is kept", async () => {
    await save({ fee: "__other", "fee:other": "R$ 10" });
    await switchOn({ dues: false });
    expect(planField((await page()).body)).toBeUndefined();
    expect((await api("/forms/mine", { cookie: ruiCookie })).body.forms[0].status.missing).toEqual([]);
    expect((await save({ name: "Rui A. Matos" })).body.answers).toEqual({ name: "Rui A. Matos" });
    await switchOn({});
    expect((await page()).body.answers).toEqual({ name: "Rui A. Matos", fee: "__other", "fee:other": "R$ 10" });
    // Fees on, but not set up yet: nothing to choose
    await exec("DELETE FROM app_meta WHERE key = 'dues'");
    expect(planField((await page()).body)).toBeUndefined();
    expect((await save({})).status).toBe(200);
  });

  it("a parent chooses for the child only while parents are in charge, as under Payments", async () => {
    const youth = await team("U16", "U16");
    const lia = await person("Lia", { lastName: "Melo" });
    const parent = await person("Davi", { lastName: "Melo" });
    await member(lia, youth);
    await guardian(parent, lia);
    const cookie = await loginAs(parent);
    await exec("UPDATE teams SET parents_enabled = 1 WHERE id = ?", youth);
    expect((await save({ fee: "monthly" }, cookie, lia)).status).toBe(200);
    expect(await planOf(lia)).toMatchObject({ plan: "monthly" });
    await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", youth);
    expect(planField((await page(cookie, lia)).body)).toBeUndefined();
    expect((await save({ fee: "yearly" }, cookie, lia)).status).toBe(200);
    expect(await planOf(lia)).toMatchObject({ plan: "monthly" });
  });

  it("the CSV export and the overview use the plan people have", async () => {
    await save({ fee: "monthly" });
    await api("/dues/mine/plan", { method: "PUT", cookie: ruiCookie, body: { personId: rui, plan: "quarterly" } });
    expect((await api(`/forms/admin/${form}`, { cookie: adminCookie })).body.rows).toMatchObject([{ status: { missing: [] } }]);
    const csv = await (await exports.default.fetch(new Request(`http://localhost:5173/api/forms/admin/${form}/export`, { headers: { cookie: adminCookie } }))).text();
    expect(csv).toContain("275");
    expect(csv).not.toContain("100");
  });

  it("a question that does not apply to the person changes nothing", async () => {
    await openForm([FIELDS[0]!, { key: "pays", type: "yesno", label: "Paga?" }, { ...FIELDS[1]!, when: [{ field: "pays", in: ["yes"] }] }]);
    expect((await save({ pays: "no", fee: "yearly" })).status).toBe(200);
    expect(await planOf()).toBeNull();
    await save({ pays: "yes", fee: "yearly" });
    expect(await planOf()).toMatchObject({ plan: "yearly" });
  });

  it("the text answer of a former choice question does not count; the plan does", async () => {
    await openForm([FIELDS[0]!, { key: "fee", type: "choice", label: "Contribuição", options: ["Anuidade (R$ 1.000)"], otherOption: true }]);
    await save({ fee: "Anuidade (R$ 1.000)" });
    const form1 = { title: "Inscrição", fields: FIELDS, teamIds: null, dueOn: null, isOpen: true };
    await api(`/forms/admin/${form}`, { method: "PUT", cookie: adminCookie, body: form1 });
    expect((await page()).body).toMatchObject({ answers: { name: "Rui Matos" }, status: { missing: ["Como você quer contribuir?"] } });
    await setByAdmin("yearly");
    expect((await page()).body).toMatchObject({ answers: { fee: "yearly" }, status: { missing: [] } });
  });

  it("a form asks for the plan once", async () => {
    expect(definitionProblem([FIELDS[1]!, { ...FIELDS[1]!, key: "fee2" }])).toMatch(/only once/);
    expect(definitionProblem([{ ...FIELDS[1]!, options: ["A"] }])).toMatch(/Only choices/);
    expect((await rows("SELECT id FROM forms")).length).toBe(1);
  });
});
