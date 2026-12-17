// API of the registration forms module, mounted under /api. Admins build forms and read the answers; players (or
// their parents) answer them. Coaches never see answers, only who is not cleared to play (event page, worker/index.ts).
import { t } from "@lingui/core/macro";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../../../worker/app";
import { type Actor, parentsInCharge, requireAdmin } from "../../../worker/auth/actor";
import { audit } from "../../../worker/domain/audit";
import { loadClub } from "../../../worker/domain/club";
import { loadReach, NO_REACH, reachChannelLabels } from "../../../worker/domain/reach";
import { randomToken } from "../../../worker/lib/crypto";
import { all, first, run, stmt } from "../../../worker/lib/db";
import { badRequest, forbidden, notFound, parse, readJson } from "../../../worker/lib/http";
import { todayLocal, utcIso } from "../../../worker/lib/time";
import { applies, cleanAnswers, definitionProblem, formStatus, isFileAnswer, isWrong, OTHER, otherEmpty, otherKey } from "../shared/rules";
import {
  type Answers,
  FIELD_TYPES,
  type FileMeta,
  type FormAdminSummary,
  type FormAnswerRow,
  type FormAnswersPage,
  MAX_FILE_BYTES,
  type MyForm,
} from "../types";
import { loadAnswers, loadForm, maySee, personRef, statusOf, targets, toDef } from "./domain";
import { choosePlan, formFor, loadPlans, withPlan } from "./plan";

export const routes = new Hono<AppEnv>();

const condition = z.union([
  z.object({ field: z.string(), in: z.array(z.string().max(100)).min(1).max(30) }).strict(),
  z.object({ field: z.string(), filled: z.literal(true) }).strict(),
  z.object({ field: z.string(), ageUnder: z.number().int().min(1).max(120) }).strict(),
]);

const field = z
  .object({
    key: z.string().max(30),
    type: z.enum(FIELD_TYPES),
    label: z.string().trim().min(1).max(200),
    help: z.string().trim().max(500).optional(),
    required: z.boolean().optional(),
    playRequired: z.boolean().optional(),
    options: z.array(z.string().trim().min(1).max(100)).max(30).optional(),
    otherOption: z.boolean().optional(),
    fileDate: z.enum(["issued", "validUntil"]).optional(),
    validity: z.enum(["currentYear", "notExpired"]).optional(),
    oneOf: z.string().trim().min(1).max(40).optional(),
    when: z.array(condition).max(5).optional(),
  })
  .strict();

const formSchema = z.object({
  title: z.string().trim().min(1, { error: () => t`Please enter a title.` }).max(120),
  intro: z.string().trim().max(2000).nullable().optional(),
  fields: z.array(field).max(60),
  teamIds: z.array(z.number().int().positive()).max(30).nullable(),
  dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  isOpen: z.boolean(),
  /** Left out: stays as it is */
  onJoin: z.boolean().optional(),
});

// Admin ----------------------------------------------------------------------------------------------------------

routes.get("/forms/admin", async (c) => {
  requireAdmin(requireActor(c));
  const today = todayLocal();
  const forms = await all<Parameters<typeof toDef>[0]>(c.env.DB, "SELECT * FROM forms ORDER BY created_at DESC, id DESC");
  const out: FormAdminSummary[] = [];
  for (const f of forms) {
    const def = toDef(f);
    const who = await targets(c.env.DB, f);
    const [answers, plans] = await Promise.all([loadAnswers(c.env.DB, f.id), loadPlans(c.env.DB, def)]);
    let answered = 0;
    let notCleared = 0;
    for (const p of who) {
      const a = answers.get(p.id)?.answers ?? null;
      if (a) answered++;
      if (statusOf(def, plans, p.id, a, today).missingToPlay.length) notCleared++;
    }
    out.push({ id: f.id, title: f.title, isOpen: def.isOpen, dueOn: def.dueOn, teamIds: def.teamIds, targets: who.length, answered, notCleared });
  }
  return c.json({ forms: out });
});

routes.post("/forms/admin", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const { title } = parse(z.object({ title: formSchema.shape.title }), await readJson(c.req.raw));
  const row = await first<{ id: number }>(c.env.DB, "INSERT INTO forms (title, created_by) VALUES (?, ?) RETURNING id", title, actor.personId);
  await audit(c.env.DB, actor, "forms.create", { detail: { form: row!.id } });
  return c.json({ id: row!.id }, 201);
});

routes.get("/forms/admin/:id", async (c) => {
  requireAdmin(requireActor(c));
  const form = await loadForm(c.env.DB, intParam(c, "id"));
  if (!form) throw notFound();
  const def = toDef(form);
  const today = todayLocal();
  const who = await targets(c.env.DB, form);
  const [answers, plans] = await Promise.all([loadAnswers(c.env.DB, form.id), loadPlans(c.env.DB, def)]);
  const reach = await loadReach(c.env, who.map((p) => p.id));
  const rows: FormAnswerRow[] = who.map((p) => {
    const a = answers.get(p.id);
    return {
      person: personRef(p),
      teams: JSON.parse(p.teams) as string[],
      status: statusOf(def, plans, p.id, a?.answers ?? null, today),
      updatedAt: a?.updatedAt ?? null,
      reach: reach.get(p.id) ?? NO_REACH,
    };
  });
  return c.json({ form: def, rows });
});

routes.put("/forms/admin/:id", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const form = await loadForm(c.env.DB, intParam(c, "id"));
  if (!form) throw notFound();
  const input = parse(formSchema, await readJson(c.req.raw));
  const problem = definitionProblem(input.fields);
  if (problem) throw badRequest(problem, "invalid_form");
  if (input.teamIds?.length) {
    const known = await all<{ id: number }>(c.env.DB, "SELECT id FROM teams WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(input.teamIds));
    if (known.length !== new Set(input.teamIds).size) throw badRequest(t`This team does not exist.`);
  }
  await run(
    c.env.DB,
    `UPDATE forms SET title = ?, intro = ?, fields = ?, team_ids = ?, due_on = ?, is_open = ?, on_join = coalesce(?, on_join),
       reminded_3d = CASE WHEN due_on IS ? THEN reminded_3d ELSE 0 END, reminded_1d = CASE WHEN due_on IS ? THEN reminded_1d ELSE 0 END
     WHERE id = ?`,
    input.title,
    input.intro || null,
    JSON.stringify(input.fields),
    input.teamIds?.length ? JSON.stringify(input.teamIds) : null,
    input.dueOn,
    input.isOpen ? 1 : 0,
    input.onJoin === undefined ? null : input.onJoin ? 1 : 0,
    input.dueOn,
    input.dueOn,
    form.id,
  );
  await audit(c.env.DB, actor, "forms.update", { detail: { form: form.id, open: input.isOpen } });
  return c.json({ ok: true });
});

routes.delete("/forms/admin/:id", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const form = await loadForm(c.env.DB, intParam(c, "id"));
  if (!form) throw notFound();
  await run(c.env.DB, "DELETE FROM forms WHERE id = ?", form.id);
  await audit(c.env.DB, actor, "forms.delete", { detail: { form: form.id, title: form.title } });
  return c.json({ ok: true });
});

/** Text of an answer for the CSV export; files only say that there is one (and its date). */
function answerText(def: ReturnType<typeof toDef>["fields"][number], answers: Answers): string {
  const v = answers[def.key];
  if (v == null) return "";
  if (def.type === "file") return isFileAnswer(v) ? (v.date ?? "✓") : "";
  if ((def.type === "choice" || def.type === "plan") && v === OTHER) return String(answers[otherKey(def.key)] ?? "");
  if (Array.isArray(v)) return v.join("; ");
  if (def.type === "plan") return def.plans?.find((p) => p.plan === v)?.label ?? "";
  if (def.type === "consent") return v === true ? "✓" : "";
  if (def.type === "yesno") return v === "yes" ? t`Yes` : t`No`;
  return String(v);
}

/** One CSV cell; cells that a spreadsheet would read as a formula get a leading apostrophe. */
function cell(s: string): string {
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

routes.get("/forms/admin/:id/export", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const form = await loadForm(c.env.DB, intParam(c, "id"));
  if (!form) throw notFound();
  const raw = toDef(form);
  const today = todayLocal();
  const who = await targets(c.env.DB, form);
  const [answers, plans] = await Promise.all([loadAnswers(c.env.DB, form.id), loadPlans(c.env.DB, raw)]);
  // How the club reaches each person: a column per channel (push, e-mail, WhatsApp), ✓ or empty
  const reach = await loadReach(c.env, who.map((p) => p.id));
  const channels = await reachChannelLabels();
  const header = [t`Name`, t`Teams`, ...formFor(raw, plans, 0).fields.map((f) => f.label), t`Missing to play`, t`Push`, t`E-mail`, ...channels];
  const lines = [header.map(cell).join(",")];
  for (const p of who) {
    const stored = answers.get(p.id)?.answers ?? null;
    const def = formFor(raw, plans, p.id);
    const a = stored && withPlan(def, stored, plans, p.id);
    const name = [p.first_name, p.last_name].filter(Boolean).join(" ");
    const status = statusOf(raw, plans, p.id, stored, today);
    const r = reach.get(p.id) ?? NO_REACH;
    const mark = (on: boolean) => (on ? "✓" : "");
    lines.push(
      [
        name,
        (JSON.parse(p.teams) as string[]).join("; "),
        ...def.fields.map((f) => (a ? answerText(f, a) : "")),
        status.missingToPlay.join("; "),
        mark(r.push),
        mark(r.email),
        ...channels.map((ch) => mark(r.channels.includes(ch))),
      ]
        .map(cell)
        .join(","),
    );
  }
  await audit(c.env.DB, actor, "forms.export", { detail: { form: form.id } });
  const name = form.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "form";
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv`,
      "Cache-Control": "no-store",
    },
  });
});

/**
 * Who chooses a person's fee plan in the form: the same people as under Payments (themselves, parents in charge), and
 * admins. Other parents do not get the question.
 */
const mayChoosePlan = (actor: Actor, personId: number) => personId === actor.personId || actor.isAdmin || parentsInCharge(actor, personId);

// People -----------------------------------------------------------------------------------------------------------

/** Open forms for the account's own person and children: to answer, or with something missing to play. */
routes.get("/forms/mine", async (c) => {
  const actor = requireActor(c);
  const today = todayLocal();
  const people = [actor.personId, ...actor.children.map((ch) => ch.id)];
  const forms = await all<Parameters<typeof toDef>[0]>(c.env.DB, "SELECT * FROM forms WHERE is_open = 1 ORDER BY due_on IS NULL, due_on, id");
  const out: MyForm[] = [];
  for (const f of forms) {
    const def = toDef(f);
    const who = await targets(c.env.DB, f, people);
    if (!who.length) continue;
    const ids = who.map((p) => p.id);
    const [answers, plans] = await Promise.all([loadAnswers(c.env.DB, f.id, ids), loadPlans(c.env.DB, def, ids)]);
    for (const p of who) {
      const status = statusOf(def, plans, p.id, answers.get(p.id)?.answers ?? null, today, mayChoosePlan(actor, p.id));
      out.push({ form: { id: f.id, title: f.title, dueOn: f.due_on, onJoin: def.onJoin }, person: personRef(p), status });
    }
  }
  return c.json({ forms: out });
});

/** The form with a person's answers; stored: what the database holds for questions this page leaves out (fee plan). */
async function loadPage(c: Context<AppEnv>, formId: number, personId: number): Promise<{ page: FormAnswersPage; stored: Answers }> {
  const actor = requireActor(c);
  if (!maySee(actor, personId)) throw forbidden(t`Only the person, their parents and admins see these answers.`);
  const form = await loadForm(c.env.DB, formId);
  if (!form || (!form.is_open && !actor.isAdmin)) throw notFound();
  const [target] = await targets(c.env.DB, form, [personId]);
  if (!target) throw notFound(t`This form is not for this person.`);
  const answers = (await loadAnswers(c.env.DB, form.id, [personId])).get(personId)?.answers ?? null;
  const files = await all<{ id: string; field_key: string; mime: string; size: number }>(
    c.env.DB,
    "SELECT id, field_key, mime, size FROM form_files WHERE form_id = ? AND person_id = ?",
    form.id,
    personId,
  );
  const raw = toDef(form);
  const plans = await loadPlans(c.env.DB, raw, [personId]);
  const mayChoose = mayChoosePlan(actor, personId);
  const def = formFor(raw, plans, personId, mayChoose);
  // Questions left out of the page keep what was answered before, and the page does not carry it
  const left = raw.fields.filter((f) => !def.fields.some((x) => x.key === f.key)).flatMap((f) => [f.key, otherKey(f.key)]);
  const entries = Object.entries(answers ?? {});
  const page: FormAnswersPage = {
    form: def,
    person: personRef(target),
    // Before the first save too: a plan chosen under Payments is already filled in
    answers: withPlan(def, Object.fromEntries(entries.filter(([k]) => !left.includes(k))), plans, personId),
    files: files.map((f): FileMeta => ({ id: f.id, fieldKey: f.field_key, mime: f.mime, size: f.size })),
    status: statusOf(raw, plans, personId, answers, todayLocal(), mayChoose),
    asAdmin: actor.isAdmin && personId !== actor.personId && !actor.children.some((ch) => ch.id === personId),
  };
  return { page, stored: Object.fromEntries(entries.filter(([k]) => left.includes(k))) };
}

routes.get("/forms/:id/people/:personId", async (c) => {
  const { page } = await loadPage(c, intParam(c, "id"), intParam(c, "personId"));
  if (page.asAdmin) await audit(c.env.DB, requireActor(c), "forms.view", { personId: page.person.id, detail: { form: page.form.id } });
  return c.json(page);
});

routes.put("/forms/:id/people/:personId", async (c) => {
  const actor = requireActor(c);
  const formId = intParam(c, "id");
  const personId = intParam(c, "personId");
  const { page: before, stored } = await loadPage(c, formId, personId);
  if (!before.form.isOpen) throw badRequest(t`This form is not open yet.`, "not_open");
  const { answers: input } = parse(z.object({ answers: z.record(z.string(), z.unknown()) }), await readJson(c.req.raw));
  const fields = before.form.fields;
  const { country } = await loadClub(c.env.DB);
  const given = cleanAnswers(fields, input, country);
  // A wrong number is said so, not dropped without a word
  const wrong = fields.filter((f) => isWrong(f, input[f.key], country) && applies(f, fields, given, todayLocal()));
  if (wrong.length) {
    const items = wrong.map((f) => f.label).join(", ");
    throw badRequest(t`Please check: ${items}`, "wrong_number");
  }
  // Before the fee plan is looked at: choosePlan would take "Other" without its text for not answered and drop it
  const unsaid = fields.filter((f) => otherEmpty(f, given) && applies(f, fields, given, todayLocal()));
  if (unsaid.length) {
    const missing = unsaid.map((f) => f.label).join(", ");
    throw badRequest(t`Please fill in: ${missing}`, "missing");
  }
  // The fee plan goes to the membership fees; a question that does not apply to this person changes nothing there
  const planField = fields.find((f) => f.type === "plan");
  if (planField && !applies(planField, fields, given, todayLocal())) delete given[planField.key];
  const { answers, statements } = choosePlan(c.env.DB, before.form, before.answers, given, personId, actor.personId);
  // Files must have been uploaded for this person and field
  for (const f of before.form.fields) {
    const v = answers[f.key];
    if (f.type === "file" && isFileAnswer(v) && !before.files.some((x) => x.id === v.file && x.fieldKey === f.key)) delete answers[f.key];
  }
  const status = formStatus(fields, answers, todayLocal());
  if (status.missing.length) {
    const missing = status.missing.join(", ");
    throw badRequest(t`Please fill in: ${missing}`, "missing");
  }
  const kept = before.form.fields.flatMap((f) => {
    const v = answers[f.key];
    return f.type === "file" && isFileAnswer(v) ? [v.file] : [];
  });
  await c.env.DB.batch([
    stmt(
      c.env.DB,
      `INSERT INTO form_answers (form_id, person_id, answers, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (form_id, person_id) DO UPDATE SET answers = excluded.answers, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      formId,
      personId,
      JSON.stringify({ ...stored, ...answers }),
      utcIso(),
      actor.personId,
    ),
    // Uploads that the saved answers no longer use go
    stmt(c.env.DB, "DELETE FROM form_files WHERE form_id = ? AND person_id = ? AND id NOT IN (SELECT value FROM json_each(?))", formId, personId, JSON.stringify(kept)),
    ...statements,
  ]);
  if (before.asAdmin) await audit(c.env.DB, actor, "forms.edit", { personId, detail: { form: formId } });
  return c.json((await loadPage(c, formId, personId)).page);
});

/** Detect the format from the first bytes, not from the declared type. */
function detectMime(b: Uint8Array): FileMeta["mime"] | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length > 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (b.length > 5 && ascii(0, 5) === "%PDF-") return "application/pdf";
  return null;
}

routes.put("/forms/:id/people/:personId/files", async (c) => {
  const formId = intParam(c, "id");
  const personId = intParam(c, "personId");
  const { page } = await loadPage(c, formId, personId);
  if (!page.form.isOpen) throw badRequest(t`This form is not open yet.`, "not_open");
  const key = c.req.query("field") ?? "";
  const field = page.form.fields.find((f) => f.key === key && f.type === "file");
  if (!field) throw badRequest(t`This field takes no file.`);
  if (Number(c.req.header("content-length") ?? 0) > MAX_FILE_BYTES) throw badRequest(t`The file may be at most 1.8 MB.`, "too_large");
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw badRequest(t`The file may be at most 1.8 MB.`, "too_large");
  const mime = detectMime(bytes);
  if (!mime) throw badRequest(t`Please upload a photo (JPEG, PNG, WebP) or a PDF.`, "file_type");
  // At most the saved file and one new one per field: an earlier upload that was never saved goes
  const saved = page.answers[key];
  const id = randomToken(16);
  await c.env.DB.batch([
    stmt(
      c.env.DB,
      "DELETE FROM form_files WHERE form_id = ? AND person_id = ? AND field_key = ? AND id IS NOT ?",
      formId,
      personId,
      key,
      isFileAnswer(saved) ? saved.file : null,
    ),
    stmt(c.env.DB, "INSERT INTO form_files (id, form_id, person_id, field_key, mime, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)", id, formId, personId, key, mime, bytes.length, bytes),
  ]);
  const meta: FileMeta = { id, fieldKey: key, mime, size: bytes.length };
  return c.json(meta, 201);
});

routes.get("/forms/files/:fileId", async (c) => {
  const actor = requireActor(c);
  const row = await first<{ person_id: number; form_id: number; mime: string; content: ArrayBuffer | number[] }>(
    c.env.DB,
    "SELECT person_id, form_id, mime, content FROM form_files WHERE id = ?",
    c.req.param("fileId"),
  );
  if (!row || !maySee(actor, row.person_id)) throw notFound();
  const own = row.person_id === actor.personId || actor.children.some((ch) => ch.id === row.person_id);
  if (!own) await audit(c.env.DB, actor, "forms.file", { personId: row.person_id, detail: { form: row.form_id } });
  const body = row.content instanceof ArrayBuffer ? row.content : new Uint8Array(row.content).buffer;
  return new Response(body, {
    headers: {
      "Content-Type": row.mime,
      // Photos open in the browser; a PDF is downloaded, so no PDF viewer runs it under the app's address
      "Content-Disposition": row.mime === "application/pdf" ? "attachment" : "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

