// The fee plan question of a form (field type "plan"). What there is to choose and the plan each person has come from
// the membership fees module (worker hook feePlans); the form shows that plan and changes it, but never keeps a second
// one: a form saved again later (a new document) must not bring an old plan back. Only an amount someone suggests
// instead ("Other") lives in the answers, until an admin has set a plan for them (worker hook feeSuggestions).
import type { FeePlanOption, WorkerModule } from "../../../worker/module-api";
import { moduleFeePlans } from "../../../worker/modules";
import { all, list, stmt } from "../../../worker/lib/db";
import { OTHER, otherKey } from "../shared/rules";
import type { Answers, FieldDef, FormDef } from "../types";

const planField = (fields: FieldDef[]) => fields.find((f) => f.type === "plan");

export interface Plans {
  options: FeePlanOption[];
  current: Map<number, FeePlanOption & { fixed: boolean }>;
}

/** Plans for a form that asks for one; null: it does not, or the club charges no fees. */
export async function loadPlans(db: D1Database, def: FormDef, personIds?: number[]): Promise<Plans | null> {
  const source = planField(def.fields) ? moduleFeePlans() : null;
  const options = source ? await source.options(db) : [];
  return source && options.length ? { options, current: await source.current(db, personIds) } : null;
}

/**
 * The form as this person gets it: the plan question with what they can choose. Their own amount shows on their plan,
 * and someone exempt sees only that. Without plans, or for a viewer who may not choose for the person, it is left out.
 */
export function formFor(def: FormDef, plans: Plans | null, personId: number, mayChoose = true): FormDef {
  const field = planField(def.fields);
  if (!field) return def;
  if (!plans || !mayChoose) return { ...def, fields: def.fields.filter((f) => f !== field) };
  const current = plans.current.get(personId);
  const offered: FieldDef = current?.fixed
    ? { ...field, plans: [current], planFixed: true, otherOption: undefined }
    : { ...field, plans: plans.options.map((o) => (o.plan === current?.plan ? current : o)).map(({ plan, label }) => ({ plan, label })) };
  return { ...def, fields: def.fields.map((f) => (f === field ? offered : f)) };
}

/** The answers with the plan the person has now; without one, at most the amount they suggested. */
export function withPlan(def: FormDef, answers: Answers, plans: Plans | null, personId: number): Answers {
  const field = planField(def.fields);
  if (!field || !plans) return answers;
  const out = { ...answers };
  const current = plans.current.get(personId);
  if (current) {
    out[field.key] = current.plan;
    delete out[otherKey(field.key)];
  } else if (out[field.key] !== OTHER) delete out[field.key];
  return out;
}

/** The answer says something about the plan: a plan, or an amount that is written out. */
const answered = (key: string, a: Answers) => a[key] != null && (a[key] !== OTHER || !!a[otherKey(key)]);

/**
 * Saving: keeps the plan shown when the question was left empty, and the statements that set a plan chosen now or, for
 * an amount suggested now, leave the person without one until an admin decides.
 */
export function choosePlan(db: D1Database, def: FormDef, shown: Answers, answers: Answers, personId: number, by: number): { answers: Answers; statements: D1PreparedStatement[] } {
  const field = planField(def.fields);
  const source = field && moduleFeePlans();
  if (!field || !source) return { answers, statements: [] };
  const { key } = field;
  const other = otherKey(key);
  if (!answered(key, answers)) {
    const kept = { ...answers };
    delete kept[key];
    if (shown[key] != null) kept[key] = shown[key];
    if (shown[other] != null) kept[other] = shown[other];
    return { answers: kept, statements: [] };
  }
  if (answers[key] === shown[key]) return { answers, statements: [] };
  return { answers, statements: source.choose(db, personId, answers[key] === OTHER ? null : String(answers[key]), by) };
}

/** Every form with a plan question, also closed ones: a suggestion still waits after the registration is over. */
async function planQuestions(db: D1Database): Promise<{ id: number; key: string }[]> {
  return all<{ id: number; key: string }>(
    db,
    `SELECT f.id, json_extract(q.value, '$.key') AS key FROM forms f, json_each(f.fields) q WHERE json_extract(q.value, '$.type') = 'plan' ORDER BY f.id`,
  );
}

const path = (key: string) => `$."${key}"`;

/** Only the answer to the plan question is read, nothing else people wrote in the form. */
export const feeSuggestions: NonNullable<WorkerModule["feeSuggestions"]> = {
  async list(db, personIds) {
    const out = new Map<number, string>();
    for (const q of await planQuestions(db)) {
      const rows = await all<{ person_id: number; text: string | null }>(
        db,
        `SELECT person_id, json_extract(answers, ?2) AS text FROM form_answers
          WHERE form_id = ?1 AND json_extract(answers, ?3) = ?4 AND (?5 IS NULL OR person_id IN (SELECT value FROM json_each(?5)))`,
        q.id,
        path(otherKey(q.key)),
        path(q.key),
        OTHER,
        personIds ? list(personIds) : null,
      );
      for (const r of rows) if (r.text) out.set(r.person_id, String(r.text));
    }
    return out;
  },
  async settle(db, personId) {
    return (await planQuestions(db)).map((q) =>
      stmt(
        db,
        `UPDATE form_answers SET answers = json_remove(answers, ?3, ?4)
          WHERE form_id = ?1 AND person_id = ?2 AND json_extract(answers, ?3) = ?5`,
        q.id,
        personId,
        path(q.key),
        path(otherKey(q.key)),
        OTHER,
      ),
    );
  },
};
