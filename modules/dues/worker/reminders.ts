// Membership fees, once a day: the charges due this month are created (from the first month on), and open charges are
// reminded 3 days before the due date, on it, and then every week until paid. "I have paid" pauses the reminders until
// an admin answers. Push, e-mail for whoever has no push (topic `dues` is marked `mail`), and channels such as WhatsApp
// (alerts `fee_due` and `charge_due`, with a link to the charge's QR code as a picture).
import { t } from "@lingui/core/macro";
import { intlTag } from "../../../shared/dates";
import { currentLocale } from "../../../worker/i18n";
import { type MailExtra, notifyPersons, shortDate } from "../../../worker/domain/notify";
import { escapeHtml } from "../../../worker/domain/mail";
import { appOrigin, loadClub } from "../../../worker/domain/club";
import { hmacB64url } from "../../../worker/lib/crypto";
import type { ChannelAlert } from "../../../worker/module-api";
import { all, first, run } from "../../../worker/lib/db";
import { addDays, nowLocal, todayLocal } from "../../../worker/lib/time";
import { pixPayload } from "../shared/pix";
import type { DuesSettings } from "../types";
import { CHARGE_SELECT, type ChargeRow, createCharges, ITEM_CHARGE_SELECT, loadSettings, type NewCharge } from "./domain";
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
export async function feeMail(settings: DuesSettings, charge: { amountCents: number; dueOn: string; reference: string }, primary = "#16202b"): Promise<MailExtra> {
  const pix = pixPayload({ key: settings.pixKey, name: settings.name, city: settings.city, amountCents: charge.amountCents, txid: charge.reference });
  const color = /^#[0-9a-f]{6}$/i.test(primary) ? primary : "#16202b";
  return {
    // Mail apps that show HTML: the amount large, the QR inside the message, the code to copy below it
    html: () => {
      const amount = brl(charge.amountCents);
      const due = shortDate(`${charge.dueOn}T00:00`);
      const reference = charge.reference;
      return [
        '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:440px;margin:16px 0;border:1px solid #e3e3e3;border-radius:12px"><tr><td style="padding:18px">',
        `<p style="margin:0;font-size:30px;font-weight:700;color:${color}">${escapeHtml(amount)}</p>`,
        `<p style="margin:4px 0 0;color:#444;font-size:14px">${escapeHtml(t`Due: ${due}`)} · ${escapeHtml(t`Reference: ${reference}`)}</p>`,
        `<p style="margin:18px 0;text-align:center"><img src="cid:pix-qr" width="220" height="220" alt="${escapeHtml(t`Pix QR code`)}" style="display:inline-block;width:220px;height:220px"></p>`,
        `<p style="margin:0 0 6px;font-weight:700;font-size:14px">${escapeHtml(t`Pix copia e cola (paste it in your bank app):`)}</p>`,
        `<p style="margin:0;padding:10px;background:#f3f3f3;border-radius:8px;font-family:Menlo,Consolas,monospace;font-size:12px;word-break:break-all">${escapeHtml(pix)}</p>`,
        "</td></tr></table>",
      ].join("");
    },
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
    // Shown in the HTML (cid:pix-qr); mail apps without HTML show it as an attachment
    attachments: [{ content: await qrPng(pix), filename: "pix-qr.png", type: "image/png", contentId: "pix-qr" }],
  };
}

/** The secret part of a charge's QR picture link (routes.ts serves it): only whoever got the link can load it. */
export async function qrToken(env: Pick<Env, "APP_SECRET">, reference: string): Promise<string> {
  return (await hmacB64url(env.APP_SECRET, `dues-qr:${reference}`)).slice(0, 22);
}

/** Public link to the PNG of a charge's Pix QR code, for WhatsApp's picture header; null without the app's address. */
export async function qrLink(env: Env, reference: string): Promise<string | null> {
  const origin = await appOrigin(env);
  return origin ? `${origin}/api/dues/qr/${encodeURIComponent(reference)}/${await qrToken(env, reference)}.png` : null;
}

/** The fee for channels with fixed templates (WhatsApp), in the language the channel asks for. */
async function feeAlert(env: Env, charge: { amountCents: number; dueOn: string; reference: string }): Promise<{ alert?: () => ChannelAlert }> {
  const image = await qrLink(env, charge.reference);
  if (!image) return {};
  return {
    alert: () => ({ kind: "fee_due", amount: brl(charge.amountCents), due: shortDate(`${charge.dueOn}T00:00`), reference: charge.reference, image, url: URL_MINE }),
  };
}

/** An installment of a one-off charge for the same channels: what (title and installment) is built in their language. */
async function chargeAlert(env: Env, charge: { amountCents: number; dueOn: string; reference: string }, what: () => string): Promise<{ alert?: () => ChannelAlert }> {
  const image = await qrLink(env, charge.reference);
  if (!image) return {};
  return {
    alert: () => ({ kind: "charge_due", what: what(), amount: brl(charge.amountCents), due: shortDate(`${charge.dueOn}T00:00`), reference: charge.reference, image, url: URL_MINE }),
  };
}

/** "Kit, installment 2 of 3", or the title alone for a single payment */
function itemLabel(c: { title?: string | null; installment?: number | null; installments?: number | null }): string {
  const title = c.title ?? "";
  const n = c.installment ?? 1;
  const count = c.installments ?? 1;
  return count > 1 ? t`${title}, installment ${n} of ${count}` : title;
}

/** Tells each person charged for an item, with the first installment's Pix code in the e-mail and its QR code on WhatsApp. */
export async function notifyItemCreated(
  env: Env,
  item: { id: number; title: string; amount_cents: number; installments: number },
  created: NewCharge[],
  settings: DuesSettings | null,
): Promise<void> {
  const primary = (await loadClub(env.DB)).colors.primary;
  for (const c of created) {
    const date = shortDate(`${c.dueOn}T00:00`);
    await notifyPersons(
      env,
      [c.personId],
      "dues",
      () => {
        const title = item.title;
        const amount = brl(c.amountCents);
        const total = brl(item.amount_cents);
        const count = item.installments;
        return {
          title: t`New charge`,
          body:
            count > 1
              ? t`${title}: ${total} in ${count} installments, the first of ${amount} due on ${date}. You can pay by Pix in the app.`
              : t`${title}: ${amount}, due on ${date}. You can pay by Pix in the app.`,
          url: URL_MINE,
          tag: `dues-item-${item.id}`,
        };
      },
      {
        teamIds: [],
        ...(settings
          ? { mail: await feeMail(settings, c, primary), ...(await chargeAlert(env, c, () => itemLabel({ title: item.title, installment: 1, installments: item.installments }))) }
          : {}),
      },
    );
  }
}

/** Tells the members their new charges, each with its Pix code in the e-mail and its QR code on WhatsApp. */
export async function notifyCreated(env: Env, month: string, created: NewCharge[], settings: DuesSettings): Promise<void> {
  for (const c of created) {
    await notifyPersons(
      env,
      [c.personId],
      "dues",
      () => ({ title: t`New membership fee`, body: t`A new fee is due. You can pay it by Pix in the app.`, url: URL_MINE, tag: `dues-${month}` }),
      { teamIds: [], mail: await feeMail(settings, c, (await loadClub(env.DB)).colors.primary), ...(await feeAlert(env, c)) },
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
  const fees = await all<ChargeRow & { last_reminded_on: string | null }>(
    env.DB,
    `${CHARGE_SELECT.replace("c.settled_at FROM", "c.settled_at, c.last_reminded_on FROM")} WHERE c.status = 'open' AND c.due_on <= ?`,
    addDays(today, 3),
  );
  // Installments of one-off charges, the same way
  const items = await all<ChargeRow & { last_reminded_on: string | null }>(env.DB, `${ITEM_CHARGE_SELECT} WHERE c.status = 'open' AND c.due_on <= ?`, addDays(today, 3));
  const open = [...fees, ...items];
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

/**
 * One charge's reminder now (the daily run, or an admin's "Remind now"): push, e-mail with the Pix code and QR, and
 * WhatsApp. A row with item_id is an installment of a one-off charge.
 */
export async function remindCharge(
  env: Env,
  c: Pick<ChargeRow, "id" | "person_id" | "amount_cents" | "due_on" | "reference" | "item_id" | "title" | "installment" | "installments">,
  today: string,
  pixSettings: DuesSettings | null,
): Promise<void> {
  const date = shortDate(`${c.due_on}T00:00`);
  const charge = { amountCents: c.amount_cents, dueOn: c.due_on, reference: c.reference };
  const isItem = !!c.item_id;
  const tag = isItem ? `dues-item-charge-${c.id}` : `dues-${c.id}`;
  await notifyPersons(
    env,
    [c.person_id],
    "dues",
    () => {
      const amount = brl(c.amount_cents);
      if (isItem) {
        const what = itemLabel(c);
        if (today < c.due_on) return { title: t`Payment due soon`, body: t`${what}: ${amount} due on ${date}. You can pay by Pix in the app.`, url: URL_MINE, tag };
        if (today === c.due_on) return { title: t`Payment due today`, body: t`${what}: ${amount} is due today. You can pay by Pix in the app.`, url: URL_MINE, tag };
        return { title: t`Payment overdue`, body: t`${what}: ${amount} has been due since ${date}. Please pay by Pix in the app.`, url: URL_MINE, tag };
      }
      if (today < c.due_on) return { title: t`Membership fee due soon`, body: t`Your fee of ${amount} is due on ${date}. You can pay by Pix in the app.`, url: URL_MINE, tag };
      if (today === c.due_on) return { title: t`Membership fee due today`, body: t`Your fee of ${amount} is due today. You can pay by Pix in the app.`, url: URL_MINE, tag };
      return { title: t`Membership fee overdue`, body: t`Your fee of ${amount} has been due since ${date}. Please pay by Pix in the app.`, url: URL_MINE, tag };
    },
    {
      teamIds: [],
      // WhatsApp has a template for each: "mensalidade" speaks of the membership fee, one-off charges name what they are for
      ...(pixSettings
        ? {
            mail: await feeMail(pixSettings, charge, (await loadClub(env.DB)).colors.primary),
            ...(isItem ? await chargeAlert(env, charge, () => itemLabel(c)) : await feeAlert(env, charge)),
          }
        : {}),
    },
  );
  await run(env.DB, `UPDATE ${isItem ? "dues_item_charges" : "dues_charges"} SET last_reminded_on = ? WHERE id = ?`, today, c.id);
}
