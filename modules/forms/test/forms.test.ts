// Registration forms: building, answering, documents, who sees what, cleared to play. Invented names only.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import { addDays, todayLocal } from "../../../worker/lib/time";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { zipStored } from "../../../shared/zip";
import { unzip } from "../../../test/unzip";
import { documentsFilename, documentsOf } from "../shared/documents";
import { cleanAnswers, formStatus, helpSegments } from "../shared/rules";
import type { FieldDef } from "../types";
import forms from "../worker";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PDF = new TextEncoder().encode("%PDF-1.4\n%fake\n");

const year = todayLocal().slice(0, 4);

/** A form like the club's: ID number (one of two), date of birth, documents, insurance needed to play. */
const FIELDS: FieldDef[] = [
  { key: "cpf", type: "text", label: "CPF", oneOf: "id", required: true },
  { key: "passport", type: "text", label: "Passaporte", oneOf: "id", required: true },
  { key: "birth", type: "date", label: "Data de nascimento", required: true },
  { key: "position", type: "multi", label: "Posição", options: ["Pilar", "Hooker", "Ponta"] },
  { key: "medical", type: "file", label: "Atestado médico", fileDate: "issued", validity: "currentYear", playRequired: true },
  { key: "insurance", type: "file", label: "Seguro", fileDate: "validUntil", validity: "notExpired", playRequired: true },
  { key: "abroad", type: "yesno", label: "Transferido do exterior" },
  { key: "clearance", type: "file", label: "Clearance", playRequired: true, when: [{ field: "abroad", in: ["yes"] }] },
  { key: "guardian", type: "file", label: "Autorização do responsável", playRequired: true, when: [{ field: "birth", ageUnder: 18 }] },
  { key: "fee", type: "choice", label: "Mensalidade", options: ["Mensalidade", "Anuidade"], otherOption: true },
  { key: "lgpd", type: "consent", label: "Consentimento LGPD", required: true },
];

let squad: number;
let admin: number;
let adminCookie: string;
let rui: number;
let ruiCookie: string;
let coach: number;
let coachCookie: string;
let mate: number;
let mateCookie: string;

async function upload(formId: number, personId: number, field: string, body: Uint8Array, cookie: string) {
  const res = await exports.default.fetch(
    new Request(`http://localhost:5173/api/forms/${formId}/people/${personId}/files?field=${field}`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/octet-stream" },
      body,
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

async function openForm(fields = FIELDS, teamIds: number[] | null = null) {
  const id = (await api("/forms/admin", { cookie: adminCookie, body: { title: "Ficha de inscrição 2026" } })).body.id as number;
  const res = await api(`/forms/admin/${id}`, { method: "PUT", cookie: adminCookie, body: { title: "Ficha de inscrição 2026", fields, teamIds, dueOn: null, isOpen: true } });
  expect(res.status).toBe(200);
  return id;
}

const save = (formId: number, personId: number, answers: Record<string, unknown>, cookie = ruiCookie) =>
  api(`/forms/${formId}/people/${personId}`, { method: "PUT", cookie, body: { answers } });

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, forms: true } });
  squad = await team("Adultos", "Adults");
  admin = await person("Ana", { lastName: "Souza", admin: true });
  rui = await person("Rui", { lastName: "Matos" });
  coach = await person("Tânia", { lastName: "Lima" });
  mate = await person("Caio", { lastName: "Reis" });
  await member(rui, squad);
  await member(mate, squad);
  await member(coach, squad, "coach");
  adminCookie = await loginAs(admin);
  ruiCookie = await loginAs(rui);
  coachCookie = await loginAs(coach);
  mateCookie = await loginAs(mate);
});

describe("rules", () => {
  it("one of a group is enough; conditions switch fields on; validity by date", () => {
    const today = `${year}-06-15`;
    const base = { birth: "1995-03-02", lgpd: true };
    expect(formStatus(FIELDS, null, today).missingToPlay).toEqual(["Atestado médico", "Seguro"]);
    expect(formStatus(FIELDS, base, today).missing).toEqual(["CPF / Passaporte"]);
    expect(formStatus(FIELDS, { ...base, passport: "X123" }, today).missing).toEqual([]);
    // Medical certificate from last year and expired insurance do not count
    const docs = { ...base, cpf: "1", medical: { file: "a", date: `${Number(year) - 1}-12-01` }, insurance: { file: "b", date: `${year}-06-14` } };
    expect(formStatus(FIELDS, docs, today).missingToPlay).toEqual(["Atestado médico", "Seguro"]);
    const valid = { ...docs, medical: { file: "a", date: `${year}-01-10` }, insurance: { file: "b", date: `${year}-12-31` } };
    expect(formStatus(FIELDS, valid, today).missingToPlay).toEqual([]);
    // Transferred from abroad: clearance needed; under 18: guardian authorization needed
    expect(formStatus(FIELDS, { ...valid, abroad: "yes" }, today).missingToPlay).toEqual(["Clearance"]);
    expect(formStatus(FIELDS, { ...valid, birth: `${Number(year) - 17}-01-01` }, today).missingToPlay).toEqual(["Autorização do responsável"]);
    // Phone numbers: 8 to 15 digits with usual separators
    const phone: FieldDef[] = [{ key: "tel", type: "phone", label: "Telefone", required: true }];
    expect(formStatus(phone, { tel: "+55 21 99999-9999" }, today).missing).toEqual([]);
    expect(formStatus(phone, { tel: "12345" }, today).missing).toEqual(["Telefone"]);
    expect(cleanAnswers(phone, { tel: "abc" })).toEqual({});
    // "Other" needs its text
    expect(formStatus([{ key: "fee", type: "choice", label: "Fee", options: ["A"], otherOption: true, required: true }], { fee: "__other" }, today).missing).toEqual(["Fee"]);
    // Also where the question is optional: "Other" without saying what helps nobody
    const optional: FieldDef[] = [{ key: "fee", type: "choice", label: "Fee", options: ["A"], otherOption: true }];
    expect(formStatus(optional, {}, today).missing).toEqual([]);
    expect(formStatus(optional, { fee: "A" }, today).missing).toEqual([]);
    expect(formStatus(optional, { fee: "__other" }, today).missing).toEqual(["Fee"]);
    expect(formStatus(optional, { fee: "__other", "fee:other": " " }, today).missing).toEqual(["Fee"]);
    expect(formStatus(optional, { fee: "__other", "fee:other": "R$ 10" }, today).missing).toEqual([]);
  });
});

describe("registration forms", () => {
  it("only admins build forms; a form in preparation is not shown to players", async () => {
    expect((await api("/forms/admin", { cookie: coachCookie, body: { title: "X" } })).status).toBe(403);
    const id = (await api("/forms/admin", { cookie: adminCookie, body: { title: "Ficha" } })).body.id as number;
    expect((await api("/forms/mine", { cookie: ruiCookie })).body.forms).toEqual([]);
    expect((await api(`/forms/${id}/people/${rui}`, { cookie: ruiCookie })).status).toBe(404);
    // Broken definitions are refused
    const bad = await api(`/forms/admin/${id}`, {
      method: "PUT",
      cookie: adminCookie,
      body: { title: "Ficha", fields: [{ key: "a", type: "choice", label: "A" }], teamIds: null, dueOn: null, isOpen: true },
    });
    expect(bad.body.error.code).toBe("invalid_form");
  });

  it("players answer with documents; the admin sees answers and who is not cleared", async () => {
    const id = await openForm();
    const mine = (await api("/forms/mine", { cookie: ruiCookie })).body.forms;
    expect(mine).toMatchObject([{ form: { id }, person: { id: rui }, status: { answered: false } }]);

    expect((await save(id, rui, { birth: "1995-03-02", lgpd: true })).body.error.code).toBe("missing");
    const medical = await upload(id, rui, "medical", JPEG, ruiCookie);
    expect(medical).toMatchObject({ status: 201, body: { mime: "image/jpeg", fieldKey: "medical" } });
    expect((await upload(id, rui, "cpf", JPEG, ruiCookie)).status).toBe(400); // not a file field
    expect((await upload(id, rui, "insurance", new Uint8Array([1, 2, 3]), ruiCookie)).body.error.code).toBe("file_type");

    const saved = await save(id, rui, { cpf: "123", birth: "1995-03-02", lgpd: true, medical: { file: medical.body.id, date: `${year}-01-10` }, fee: "__other", "fee:other": "Sócio" });
    expect(saved.status).toBe(200);
    expect(saved.body.status).toMatchObject({ answered: true, missing: [], missingToPlay: ["Seguro"] });
    expect(saved.body.answers).toMatchObject({ fee: "__other", "fee:other": "Sócio" });

    // A file of someone else cannot be slipped in
    const other = await upload(id, mate, "insurance", PDF, mateCookie);
    const slipped = await save(id, rui, {
      cpf: "123",
      birth: "1995-03-02",
      lgpd: true,
      medical: { file: medical.body.id, date: `${year}-01-10` },
      insurance: { file: other.body.id, date: `${year}-12-31` },
    });
    expect(slipped.body.answers.insurance).toBeUndefined();
    expect(slipped.body.answers.medical).toMatchObject({ file: medical.body.id });

    const overview = (await api(`/forms/admin/${id}`, { cookie: adminCookie })).body;
    expect(overview.rows.map((r: any) => [r.person.firstName, r.status.answered, r.status.missingToPlay])).toEqual([
      ["Caio", false, ["Atestado médico", "Seguro"]],
      ["Rui", true, ["Seguro"]],
    ]);
    const csv = await exports.default.fetch(new Request(`http://localhost:5173/api/forms/admin/${id}/export`, { headers: { cookie: adminCookie } }));
    expect(await csv.text()).toContain("Rui Matos");
  });

  it("answers and documents: the person, their parents and admins; never coaches or teammates", async () => {
    const id = await openForm();
    const file = (await upload(id, rui, "medical", JPEG, ruiCookie)).body.id as string;
    await save(id, rui, { cpf: "123", birth: "1995-03-02", lgpd: true, medical: { file, date: `${year}-01-10` } });
    const mum = await person("Rosa", { lastName: "Matos" });
    await guardian(mum, rui);
    const get = (cookie: string) => exports.default.fetch(new Request(`http://localhost:5173/api/forms/files/${file}`, { headers: { cookie } }));
    expect((await get(ruiCookie)).status).toBe(200);
    expect((await get(await loginAs(mum))).status).toBe(200);
    expect((await get(adminCookie)).status).toBe(200);
    expect((await get(coachCookie)).status).toBe(404);
    expect((await get(mateCookie)).status).toBe(404);
    expect((await api(`/forms/${id}/people/${rui}`, { cookie: coachCookie })).status).toBe(403);
    expect((await api(`/forms/${id}/people/${rui}`, { cookie: mateCookie })).status).toBe(403);
    // The admin's look is in the protocol
    await api(`/forms/${id}/people/${rui}`, { cookie: adminCookie });
    const logged = await rows<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'forms.%' ORDER BY id");
    expect(logged.map((l) => l.action)).toEqual(expect.arrayContaining(["forms.file", "forms.view"]));
  });

  it("asked when joining: the setting is kept unless sent, and the players' list says so", async () => {
    const id = await openForm();
    expect((await api(`/forms/mine`, { cookie: ruiCookie })).body.forms[0].form.onJoin).toBe(false);
    const body = { title: "Ficha", fields: FIELDS, teamIds: null, dueOn: null, isOpen: true };
    expect((await api(`/forms/admin/${id}`, { method: "PUT", cookie: adminCookie, body: { ...body, onJoin: true } })).status).toBe(200);
    expect((await api(`/forms/mine`, { cookie: ruiCookie })).body.forms[0].form.onJoin).toBe(true);
    // An older app that does not send it leaves it as it is
    expect((await api(`/forms/admin/${id}`, { method: "PUT", cookie: adminCookie, body })).status).toBe(200);
    expect((await api(`/forms/admin/${id}`, { cookie: adminCookie })).body.form.onJoin).toBe(true);
  });

  it("coaches see who is not cleared to play on the event page, without details", async () => {
    await openForm();
    const game = await eventIn(squad, 3, { kind: "game", title: "Carioca – Niterói" });
    await exec("UPDATE teams SET game_all_players = 1 WHERE id = ?", squad);
    const coachView = (await api(`/events/${game}`, { cookie: coachCookie })).body.modules.forms;
    expect(coachView.persons.map((p: any) => [p.person.firstName, p.missing])).toEqual([
      ["Caio", 2],
      ["Rui", 2],
    ]);
    expect((await api(`/events/${game}`, { cookie: ruiCookie })).body.modules?.forms ?? null).toBeNull();
  });

  it("leaving the club deletes answers and documents; reminders before a game go out once", async () => {
    const id = await openForm();
    const file = (await upload(id, rui, "medical", JPEG, ruiCookie)).body.id as string;
    await save(id, rui, { cpf: "123", birth: "1995-03-02", lgpd: true, medical: { file, date: `${year}-01-10` } });

    await exec("UPDATE teams SET game_all_players = 1 WHERE id = ?", squad);
    const game = await eventIn(squad, 2, { kind: "game", title: "Carioca – Vitória" });
    await forms.cron!(env, Date.now());
    await forms.cron!(env, Date.now());
    expect(await rows("SELECT person_id FROM form_game_reminders WHERE event_id = ? ORDER BY person_id", game)).toEqual([{ person_id: rui }, { person_id: mate }]);

    const statements = forms.personLeaves!(env.DB, rui, `${addDays(todayLocal(), 0)}T00:00`);
    await env.DB.batch(statements);
    expect(await one("SELECT count(*) AS n FROM form_answers WHERE person_id = ?", rui)).toEqual({ n: 0 });
    expect(await one("SELECT count(*) AS n FROM form_files WHERE person_id = ?", rui)).toEqual({ n: 0 });
  });
});

describe("all documents in one ZIP file", () => {
  const file = (id: string, fieldKey: string, mime: string) => ({ id, fieldKey, mime, size: 10 });
  const today = `${year}-06-15`;

  it("the documents the form shows, named by person and field in ASCII; hidden, missing and replaced ones are left out", () => {
    const answers = {
      birth: "1995-03-02",
      medical: { file: "m2", date: `${year}-01-10` },
      insurance: { file: "i1", date: null },
      // Uploaded before "from abroad" was set back to no, and for an adult: both fields are hidden
      abroad: "no",
      clearance: { file: "c1", date: null },
      guardian: { file: "g1", date: null },
    };
    const files = [file("m1", "medical", "image/jpeg"), file("m2", "medical", "application/pdf"), file("i1", "insurance", "image/jpeg"), file("c1", "clearance", "image/png"), file("g1", "guardian", "image/png")];
    expect(documentsOf("João Conceição", FIELDS, answers, files, today)).toEqual([
      { id: "m2", name: "Joao Conceicao - Atestado medico.pdf" },
      { id: "i1", name: "Joao Conceicao - Seguro.jpg" },
    ]);
    expect(documentsOf("João", FIELDS, { medical: { file: "gone", date: null } }, files, today)).toEqual([]);
    expect(documentsFilename("Inscrição 2027", "João Conceição")).toBe("Inscricao 2027 - Joao Conceicao.zip");
  });

  it("fields with the same label keep their own file", () => {
    const fields: FieldDef[] = [
      { key: "a", type: "file", label: "RG: frente/verso" },
      { key: "b", type: "file", label: "RG: frente/verso" },
    ];
    const names = documentsOf("Rui", fields, { a: { file: "1", date: null }, b: { file: "2", date: null } }, [file("1", "a", "image/jpeg"), file("2", "b", "image/jpeg")], today).map((d) => d.name);
    expect(names).toEqual(["Rui - RG frente verso.jpg", "Rui - RG frente verso 2.jpg"]);
  });

  it("what an admin downloads is byte for byte what the player uploaded, and each document is in the protocol", async () => {
    const form = await openForm();
    const medical = (await upload(form, rui, "medical", PDF, ruiCookie)).body.id as string;
    const insurance = (await upload(form, rui, "insurance", JPEG, ruiCookie)).body.id as string;
    await save(form, rui, { cpf: "123", birth: "1995-03-02", lgpd: true, medical: { file: medical, date: `${year}-01-10` }, insurance: { file: insurance, date: `${year}-12-31` } });
    const page = (await api(`/forms/${form}/people/${rui}`, { cookie: adminCookie })).body;
    const documents = documentsOf("Rui Matos", page.form.fields, page.answers, page.files, todayLocal());
    const load = async (id: string) => {
      const res = await exports.default.fetch(new Request(`http://localhost:5173/api/forms/files/${id}`, { headers: { cookie: adminCookie } }));
      expect(res.status).toBe(200);
      return new Uint8Array(await res.arrayBuffer());
    };
    const entries = await Promise.all(documents.map(async (d): Promise<[string, Uint8Array]> => [d.name, await load(d.id)]));
    const zip = unzip(zipStored(entries));
    expect([...zip.keys()]).toEqual(["Rui Matos - Atestado medico.pdf", "Rui Matos - Seguro.jpg"]);
    expect(zip.get("Rui Matos - Atestado medico.pdf")).toEqual(PDF);
    expect(zip.get("Rui Matos - Seguro.jpg")).toEqual(JPEG);
    expect((await rows("SELECT 1 FROM audit_log WHERE action = 'forms.file'")).length).toBe(2);
  });
});

describe("migration 202612011426_forms_tables.sql", () => {
  it("adds empty tables to an existing club; deleting a person removes their answers", async () => {
    await upgradeFrom("202612011426_forms_tables.sql");
    const p = (await one<{ id: number }>("INSERT INTO persons (first_name) VALUES ('Lia') RETURNING id")).id;
    await migrateRest();
    expect(await rows("SELECT * FROM forms")).toEqual([]);
    const f = (await one<{ id: number }>("INSERT INTO forms (title) VALUES ('Ficha') RETURNING id")).id;
    await exec("INSERT INTO form_answers (form_id, person_id) VALUES (?, ?)", f, p);
    await exec("DELETE FROM forms WHERE id = ?", f);
    expect(await rows("SELECT * FROM form_answers")).toEqual([]);
  });
});

describe("migration 202612011507_forms_on-join.sql", () => {
  it("existing forms are not asked when joining", async () => {
    await upgradeFrom("202612011507_forms_on-join.sql");
    const f = (await one<{ id: number }>("INSERT INTO forms (title, is_open) VALUES ('Ficha', 1) RETURNING id")).id;
    await migrateRest();
    expect(await one("SELECT on_join FROM forms WHERE id = ?", f)).toEqual({ on_join: 0 });
  });
});

describe("help text links", () => {
  it("[text](link) becomes a link, only to web pages and the app's own paths", () => {
    expect(helpSegments("Leia antes: [Código de Conduta](/documentos/codigo.pdf).")).toEqual([
      { text: "Leia antes: " },
      { text: "Código de Conduta", href: "/documentos/codigo.pdf" },
      { text: "." },
    ]);
    expect(helpSegments("[site](https://example.org/a)")).toEqual([{ text: "site", href: "https://example.org/a" }]);
    // Anything else stays text
    expect(helpSegments("[x](javascript:alert(1)) e [y](//evil.example)")).toEqual([{ text: "[x](javascript:alert(1)) e [y](//evil.example)" }]);
    expect(helpSegments("Sem link")).toEqual([{ text: "Sem link" }]);
  });
});
