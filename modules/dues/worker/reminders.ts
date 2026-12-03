// Membership fees, once a day: the charges due this month are created (from the first month on), and open charges are
// reminded 3 days before the due date, on it, and then every week until paid. "I have paid" pauses the reminders until
// an admin answers. Push, and e-mail for whoever has no push (topic `dues` is marked `mail`).
import { t } from "@lingui/core/macro";
import { intlTag } from "../../../shared/dates";
import { currentLocale } from "../../../worker/i18n";
import { type MailExtra, notifyPersons, shortDate } from "../../../worker/domain/notify";
import { all, first, run } from "../../../worker/lib/db";
import { addDays, nowLocal, todayLocal } from "../../../worker/lib/time";
import { pixPayload } from "../shared/pix";
import type { DuesSettings } from "../types";
import { CHARGE_SELECT, type ChargeRow, createCharges, loadSettings, type NewCharge } from "./domain";
import { qrPng } from "./qr-png";

const URL_MINE = "/profil/mensalidades";
const STATE = "dues_daily";
/** Local hour from which the daily run starts (the cron runs every hour) */
const FROM_HOUR = 9;

/** "R$ 100,00" in the recipient's language */
function brl(cents: number): string {
  return new Intl.NumberFormat(intlTag(currentLocale()), { style: "currency", currency: "BRL" }).format(cents / 100);
}

/**
 * For the e-mail: amount, due date, reference and the Pix "copia e cola" in the text, the QR code as a picture, so a
 * member can pay straight from the mail (copy on the phone, scan when reading it on a computer).
 */
export async function feeMail(settings: DuesSettings, charge: { amountCents: number; dueOn: string; reference: string }): Promise<MailExtra> {
  const pix = pixPayload({ key: settings.pixKey, name: settings.name, city: settings.city, amountCents: charge.amountCents, txid: charge.reference });
  return {
    text: () => {
      const amount = brl(charge.amountCents);
      const due = shortDate(`${charge.dueOn}T00:00`);
      const reference = charge.reference;
      return [
        t`Amount: ${amount}`,
        t`Due: ${due}`,
        t`Reference: ${reference}`,
        "",
        t`Pix copia e cola (paste it in your bank app):`,
        pix,
        "",
        t`The Pix QR code is attached.`,
      ].join("\n");
    },
    attachments: [{ content: await qrPng(pix), filename: "pix-qr.png", type: "image/png" }],
  };
}

/** Tells the members their new charges, each with its Pix code in the e-mail. */
export async function notifyCreated(env: Env, month: string, created: NewCharge[], settings: DuesSettings): Promise<void> {
  for (const c of created) {
    await notifyPersons(
      env,
      [c.personId],
      "dues",
      () => ({ title: t`New membership fee`, body: t`A new fee is due. You can pay it by Pix in the app.`, url: URL_MINE, tag: `dues-${month}` }),
      { teamIds: [], mail: await feeMail(settings, c) },
    );
  }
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
    await notifyCreated(env, month, created, settings);
  }
  await remind(env, today, settings);
}

/**
 * Open charges whose reminder is due today: the first from 3 days before the due date, one on the due date (if the
 * last was before it), then one when the last is a week old. Charges created late are reminded at once.
 */
export async function remind(env: Env, today: string, settings?: DuesSettings | null): Promise<number> {
  const pixSettings = settings ?? (await loadSettings(env.DB));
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
  for (const c of due) await remindCharge(env, c, today, pixSettings);
  return due.length;
}

/** One charge's reminder now (the daily run, or an admin's "Remind now"): push, and e-mail with the Pix code and QR. */
export async function remindCharge(
  env: Env,
  c: Pick<ChargeRow, "id" | "person_id" | "amount_cents" | "due_on" | "reference">,
  today: string,
  pixSettings: DuesSettings | null,
): Promise<void> {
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
    { teamIds: [], ...(pixSettings ? { mail: await feeMail(pixSettings, { amountCents: c.amount_cents, dueOn: c.due_on, reference: c.reference }) } : {}) },
  );
  await run(env.DB, "UPDATE dues_charges SET last_reminded_on = ? WHERE id = ?", today, c.id);
}
