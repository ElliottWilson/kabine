// Membership fees, once a day: the charges due this month are created (from the first month on), and open charges are
// reminded 3 days before the due date, on it, and then every week until paid. "I have paid" pauses the reminders until
// an admin answers. Push, and e-mail for whoever has no push (topic `dues` is marked `mail`).
import { t } from "@lingui/core/macro";
import { intlTag } from "../../../shared/dates";
import { currentLocale } from "../../../worker/i18n";
import { notifyPersons, shortDate } from "../../../worker/domain/notify";
import { all, first, run } from "../../../worker/lib/db";
import { addDays, nowLocal, todayLocal } from "../../../worker/lib/time";
import { CHARGE_SELECT, type ChargeRow, createCharges, loadSettings } from "./domain";

const URL_MINE = "/profil/mensalidades";
const STATE = "dues_daily";
/** Local hour from which the daily run starts (the cron runs every hour) */
const FROM_HOUR = 9;

/** "R$ 100,00" in the recipient's language */
function brl(cents: number): string {
  return new Intl.NumberFormat(intlTag(currentLocale()), { style: "currency", currency: "BRL" }).format(cents / 100);
}

/** Tells the members their new charges. */
export async function notifyCreated(env: Env, month: string, personIds: number[]): Promise<void> {
  if (!personIds.length) return;
  await notifyPersons(
    env,
    personIds,
    "dues",
    () => ({ title: t`New membership fee`, body: t`A new fee is due. You can pay it by Pix in the app.`, url: URL_MINE, tag: `dues-${month}` }),
    { teamIds: [] },
  );
}

/** The daily run; at most once per local day, from 9:00. */
export async function duesDaily(env: Env, now: number): Promise<void> {
  if (Number(nowLocal(now).slice(11, 13)) < FROM_HOUR) return;
  const today = todayLocal(now);
  const state = await first<{ value: string }>(env.DB, "SELECT value FROM app_meta WHERE key = ?", STATE);
  if (state?.value === today) return;
  const settings = await loadSettings(env.DB);
  if (!settings) return;
  // Marked first: a failure later in the run waits for tomorrow instead of repeating messages every hour
  await run(env.DB, "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", STATE, today);
  const month = today.slice(0, 7);
  if (month >= settings.startMonth) {
    const created = await createCharges(env.DB, settings, month);
    await notifyCreated(env, month, created.map((c) => c.personId));
  }
  await remind(env, today);
}

/**
 * Open charges whose reminder is due today: the first from 3 days before the due date, one on the due date (if the
 * last was before it), then one when the last is a week old. Charges created late are reminded at once.
 */
export async function remind(env: Env, today: string): Promise<number> {
  const open = await all<ChargeRow & { last_reminded_on: string | null }>(
    env.DB,
    `${CHARGE_SELECT.replace("c.settled_at FROM", "c.settled_at, c.last_reminded_on FROM")} WHERE c.status = 'open' AND c.due_on <= ?`,
    addDays(today, 3),
  );
  const weekAgo = addDays(today, -7);
  const due = open.filter((c) => {
    const last = c.last_reminded_on;
    if (!last) return true;
    if (today < c.due_on) return false;
    return last < c.due_on || last <= weekAgo;
  });
  for (const c of due) {
    const date = shortDate(`${c.due_on}T00:00`);
    await notifyPersons(
      env,
      [c.person_id],
      "dues",
      () => {
        const amount = brl(c.amount_cents);
        if (today < c.due_on) return { title: t`Membership fee due soon`, body: t`Your fee of ${amount} is due on ${date}. You can pay by Pix in the app.`, url: URL_MINE, tag: `dues-${c.id}` };
        if (today === c.due_on) return { title: t`Membership fee due today`, body: t`Your fee of ${amount} is due today. You can pay by Pix in the app.`, url: URL_MINE, tag: `dues-${c.id}` };
        return { title: t`Membership fee overdue`, body: t`Your fee of ${amount} has been due since ${date}. Please pay by Pix in the app.`, url: URL_MINE, tag: `dues-${c.id}` };
      },
      { teamIds: [] },
    );
    await run(env.DB, "UPDATE dues_charges SET last_reminded_on = ? WHERE id = ?", today, c.id);
  }
  return due.length;
}
