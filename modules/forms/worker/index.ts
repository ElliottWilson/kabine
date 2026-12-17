// Worker part of the registration forms module. Hooks: worker/module-api.ts, guide: docs/dev/modules.md.
import { t } from "@lingui/core/macro";
import { isCoachOfAny } from "../../../worker/auth/actor";
import { EVENT_SELECT, type EventRow, eventTeams, eventTitle, loadEventContext } from "../../../worker/domain/events";
import { notifyPersons, shortDate, shortTime } from "../../../worker/domain/notify";
import { all, list, run, stmt } from "../../../worker/lib/db";
import { addDays, addMinutesLocal, nowLocal, todayLocal } from "../../../worker/lib/time";
import { defineWorkerModule } from "../../../worker/module-api";
import manifest from "../module";
import type { NotClearedSection } from "../types";
import { type FormRow, loadAnswers, notCleared, statusOf, targets, toDef } from "./domain";
import { feeSuggestions, loadPlans } from "./plan";
import { routes } from "./routes";

/** Players who are not cleared to play are reminded once per game, this many days before it. */
const GAME_REMINDER_DAYS = 5;

/** Reminders 3 days and 1 day before a form's due date, to whoever has not answered or has required answers missing. */
async function remindDue(env: Env, now: number): Promise<void> {
  const today = todayLocal(now);
  const forms = await all<FormRow>(env.DB, "SELECT * FROM forms WHERE is_open = 1 AND due_on IS NOT NULL AND due_on >= ?", today);
  for (const form of forms) {
    const days = form.due_on === addDays(today, 3) ? 3 : form.due_on === addDays(today, 1) ? 1 : 0;
    if (!days || (days === 3 ? form.reminded_3d : form.reminded_1d)) continue;
    const def = toDef(form);
    const who = await targets(env.DB, form);
    const [answers, plans] = await Promise.all([loadAnswers(env.DB, form.id), loadPlans(env.DB, def)]);
    const open = who.filter((p) => {
      const a = answers.get(p.id)?.answers ?? null;
      return !a || statusOf(def, plans, p.id, a, today).missing.length > 0;
    });
    if (open.length) {
      const title = form.title;
      const due = shortDate(`${form.due_on}T00:00`);
      await notifyPersons(
        env,
        open.map((p) => p.id),
        "forms",
        () => ({ title: t`Form to fill in`, body: t`${title}: please fill it in by ${due}.`, url: "/formulare", tag: `form-${form.id}` }),
        { teamIds: def.teamIds ?? [] },
      );
    }
    await run(env.DB, `UPDATE forms SET ${days === 3 ? "reminded_3d" : "reminded_1d"} = 1 WHERE id = ?`, form.id);
  }
}

/** Before each game: players taking part who are not cleared to play, once per game. */
async function remindBeforeGames(env: Env, now: number): Promise<void> {
  const nowL = nowLocal(now);
  const games = await all<EventRow>(
    env.DB,
    `${EVENT_SELECT} WHERE e.kind = 'game' AND e.cancelled_at IS NULL AND e.starts_at > ? AND e.starts_at <= ?`,
    nowL,
    addMinutesLocal(nowL, GAME_REMINDER_DAYS * 24 * 60),
  );
  if (!games.length) return;
  const ctx = await loadEventContext(env.DB, games);
  const today = todayLocal(now);
  for (const e of games) {
    const playing = (ctx.participants.get(e.id) ?? []).filter((p) => !p.optional && (p.status === "yes" || p.status === "open")).map((p) => p.person.id);
    if (!playing.length) continue;
    const missing = await notCleared(env.DB, playing, today);
    if (!missing.size) continue;
    const done = new Set(
      (await all<{ person_id: number }>(env.DB, "SELECT person_id FROM form_game_reminders WHERE event_id = ? AND person_id IN (SELECT value FROM json_each(?))", e.id, list([...missing.keys()]))).map(
        (r) => r.person_id,
      ),
    );
    const due = [...missing.keys()].filter((id) => !done.has(id));
    if (!due.length) continue;
    const teams = eventTeams(e, ctx).map((tm) => ({ id: tm.id, name: tm.name }));
    // One message per player: channels with fixed texts (WhatsApp) name what is missing for that player
    for (const id of due) {
      await notifyPersons(
        env,
        [id],
        "forms",
        () => {
          const title = eventTitle(e, teams);
          const date = shortDate(e.starts_at);
          const time = shortTime(e.starts_at);
          return { title: t`Not cleared to play yet`, body: t`${title} on ${date}, ${time}: documents are missing. Please complete your form.`, url: "/formulare", tag: `cleared-${e.id}` };
        },
        {
          teamIds: teams.map((tm) => tm.id),
          alert: () => ({
            kind: "documents_missing",
            label: eventTitle(e, teams),
            when: `${shortDate(e.starts_at)}, ${shortTime(e.starts_at)}`,
            missing: missing.get(id)!.join(", "),
            url: "/formulare",
          }),
        },
      );
    }
    await env.DB.batch(due.map((id) => stmt(env.DB, "INSERT OR IGNORE INTO form_game_reminders (event_id, person_id) VALUES (?, ?)", e.id, id)));
  }
}

export default defineWorkerModule({
  manifest,
  routes,
  feeSuggestions,
  async cron(env, now) {
    await remindDue(env, now);
    await remindBeforeGames(env, now);
  },
  // Games, for coaches and admins of the event's teams: who of the participants is not cleared to play (no details)
  async eventDetail(db, actor, event, ctx) {
    const teamIds = ctx.eventTeams.get(event.id) ?? [];
    if (event.kind !== "game" || !isCoachOfAny(actor, teamIds)) return null;
    const parts = (ctx.participants.get(event.id) ?? []).filter((p) => !p.optional && (p.status === "yes" || p.status === "open"));
    const missing = await notCleared(
      db,
      parts.map((p) => p.person.id),
      todayLocal(),
    );
    if (!missing.size) return null;
    const section: NotClearedSection = {
      persons: parts.filter((p) => missing.has(p.person.id)).map((p) => ({ person: p.person, missing: missing.get(p.person.id)!.length })),
    };
    return section;
  },
  personLeaves: (db, personId) => [
    stmt(db, "DELETE FROM form_answers WHERE person_id = ?", personId),
    stmt(db, "DELETE FROM form_files WHERE person_id = ?", personId),
    stmt(db, "DELETE FROM form_game_reminders WHERE person_id = ?", personId),
  ],
  exportTables: ["forms", "form_answers"],
  // Documents are too large for the export file and stay in the app; the reminders are bookkeeping
  exportExcluded: ["form_files", "form_game_reminders"],
});
