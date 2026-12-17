// Data of the registration forms module: forms, who answers them, answers and the status per person.
import type { Actor } from "../../../worker/auth/actor";
import { all, first, list } from "../../../worker/lib/db";
import type { PersonRef } from "../../../shared/types";
import { formStatus, isFileAnswer } from "../shared/rules";
import type { Answers, FieldDef, FormDef, FormStatus } from "../types";
import { formFor, loadPlans, type Plans, withPlan } from "./plan";

export interface FormRow {
  id: number;
  title: string;
  intro: string | null;
  fields: string;
  team_ids: string | null;
  due_on: string | null;
  is_open: number;
  on_join: number;
  reminded_3d: number;
  reminded_1d: number;
}

export function toDef(r: FormRow): FormDef {
  return {
    id: r.id,
    title: r.title,
    intro: r.intro,
    fields: JSON.parse(r.fields) as FieldDef[],
    teamIds: r.team_ids ? (JSON.parse(r.team_ids) as number[]) : null,
    dueOn: r.due_on,
    isOpen: r.is_open === 1,
    onJoin: r.on_join === 1,
  };
}

export async function loadForm(db: D1Database, id: number): Promise<FormRow | null> {
  return first<FormRow>(db, "SELECT * FROM forms WHERE id = ?", id);
}

export interface TargetRow {
  id: number;
  first_name: string;
  last_name: string | null;
  teams: string;
}

/** Players who answer the form: of its teams, or of every team; people who left are out. */
export async function targets(db: D1Database, form: Pick<FormRow, "team_ids">, personIds?: number[]): Promise<TargetRow[]> {
  const teamIds = form.team_ids ? (JSON.parse(form.team_ids) as number[]) : null;
  return all<TargetRow>(
    db,
    `SELECT p.id, p.first_name, p.last_name, json_group_array(t.name) AS teams
       FROM team_memberships tm
       JOIN persons p ON p.id = tm.person_id
       JOIN teams t ON t.id = tm.team_id
      WHERE tm.role = 'player' AND p.is_former = 0
        AND (?1 IS NULL AND t.kind = 'team' OR t.id IN (SELECT value FROM json_each(?1)))
        AND (?2 IS NULL OR p.id IN (SELECT value FROM json_each(?2)))
      GROUP BY p.id
      ORDER BY p.first_name, p.last_name`,
    teamIds ? list(teamIds) : null,
    personIds ? list(personIds) : null,
  );
}

export const personRef = (r: { id: number; first_name: string; last_name: string | null }): PersonRef => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
});

/**
 * Answers per person. A file answer whose document is not there (e.g. after a restore, which brings answers but no
 * documents) is left out, so the document counts as missing.
 */
export async function loadAnswers(db: D1Database, formId: number, personIds?: number[]): Promise<Map<number, { answers: Answers; updatedAt: string }>> {
  const people = personIds ? list(personIds) : null;
  const [rows, files] = await Promise.all([
    all<{ person_id: number; answers: string; updated_at: string }>(
      db,
      `SELECT person_id, answers, updated_at FROM form_answers
        WHERE form_id = ?1 AND (?2 IS NULL OR person_id IN (SELECT value FROM json_each(?2)))`,
      formId,
      people,
    ),
    all<{ id: string }>(db, "SELECT id FROM form_files WHERE form_id = ?1 AND (?2 IS NULL OR person_id IN (SELECT value FROM json_each(?2)))", formId, people),
  ]);
  const present = new Set(files.map((f) => f.id));
  return new Map(
    rows.map((r) => {
      const answers = JSON.parse(r.answers) as Answers;
      for (const [key, value] of Object.entries(answers)) if (isFileAnswer(value) && !present.has(value.file)) delete answers[key];
      return [r.person_id, { answers, updatedAt: r.updated_at }];
    }),
  );
}

/** The person, their parents, and admins see and change the answers. Coaches never see them. */
export function maySee(actor: Actor, personId: number): boolean {
  return personId === actor.personId || actor.children.some((c) => c.id === personId) || actor.isAdmin;
}

/**
 * Cleared to play, per person: what is missing in the open forms that ask them for something needed to play.
 * Persons without anything missing are left out.
 */
export async function notCleared(db: D1Database, personIds: number[], today: string): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!personIds.length) return out;
  const forms = (await all<FormRow>(db, "SELECT * FROM forms WHERE is_open = 1 ORDER BY id")).filter((f) => f.fields.includes('"playRequired":true'));
  for (const form of forms) {
    const def = toDef(form);
    const who = await targets(db, form, personIds);
    if (!who.length) continue;
    const ids = who.map((p) => p.id);
    const [answers, plans] = await Promise.all([loadAnswers(db, form.id, ids), loadPlans(db, def, ids)]);
    for (const p of who) {
      const status = statusOf(def, plans, p.id, answers.get(p.id)?.answers ?? null, today);
      if (status.missingToPlay.length) out.set(p.id, [...(out.get(p.id) ?? []), ...status.missingToPlay]);
    }
  }
  return out;
}

/** What is missing for a person; a fee plan they have counts as answered, whatever the form stored. */
export function statusOf(def: FormDef, plans: Plans | null, personId: number, answers: Answers | null, today: string, mayChoose = true): FormStatus {
  const own = formFor(def, plans, personId, mayChoose);
  return formStatus(own.fields, answers && withPlan(own, answers, plans, personId), today);
}
