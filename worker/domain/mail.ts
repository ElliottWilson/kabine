// E-mail settings and sending. The club sends either through Cloudflare Email Sending (binding EMAIL)
// or through its own SMTP server (TLS only). The SMTP password is stored encrypted (lib/secret-box).
import { t } from "@lingui/core/macro";
import type { ClubProfile } from "../../shared/club";
import { appOrigin, loadClub } from "./club";
import { withLocale } from "../i18n";
import { first, run } from "../lib/db";
import { buildMime, type MailAttachment } from "../lib/mime";
import { open, seal } from "../lib/secret-box";
import { type SmtpConfig, smtpSend } from "../lib/smtp";

export interface MailSettings {
  /** cloudflare: binding EMAIL; smtp: the club's server; off: no mail (e-mail login unavailable) */
  mode: "cloudflare" | "smtp" | "off";
  /** Sender address; empty: MAIL_FROM of the installation */
  from: string;
  smtp: { host: string; port: number; security: "tls" | "starttls"; user: string; passwordSealed: string | null } | null;
}

const KEY = "mail";

export async function loadMailSettings(env: Pick<Env, "DB" | "EMAIL" | "MAIL_FROM">): Promise<MailSettings> {
  const row = await first<{ value: string }>(env.DB, "SELECT value FROM app_meta WHERE key = ?", KEY);
  if (row) return JSON.parse(row.value) as MailSettings;
  // Not set up yet: Cloudflare if the binding and a sender exist
  return { mode: env.EMAIL && env.MAIL_FROM ? "cloudflare" : "off", from: env.MAIL_FROM ?? "", smtp: null };
}

export async function saveMailSettings(
  env: Pick<Env, "DB" | "APP_SECRET">,
  input: { mode: MailSettings["mode"]; from: string; smtp?: { host: string; port: number; security: "tls" | "starttls"; user: string; password?: string } | null },
  previous: MailSettings,
): Promise<MailSettings> {
  let smtp: MailSettings["smtp"] = null;
  if (input.smtp) {
    // Without a new password the stored one stays (the form never shows it)
    const passwordSealed = input.smtp.password ? await seal(env.APP_SECRET, input.smtp.password) : (previous.smtp?.passwordSealed ?? null);
    smtp = { host: input.smtp.host, port: input.smtp.port, security: input.smtp.security, user: input.smtp.user, passwordSealed };
  }
  const next: MailSettings = { mode: input.mode, from: input.from, smtp };
  await run(env.DB, "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", KEY, JSON.stringify(next));
  return next;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  /** An HTML version next to the text; pictures in it are attachments with a contentId (<img src="cid:…">) */
  html?: string;
  fromName?: string;
  replyTo?: string;
  /** Language of the recipient for the footer; without it, the language of the request. */
  locale?: string | null;
  attachments?: MailAttachment[];
}

export class MailNotConfigured extends Error {}

/** Transport functions, replaceable in tests. */
export const transports = {
  smtp: smtpSend,
};

export async function deliver(env: Env, msg: OutgoingMail): Promise<void> {
  const settings = await loadMailSettings(env);
  const from = settings.from || env.MAIL_FROM;
  if (settings.mode === "off" || !from) throw new MailNotConfigured("E-mail sending is not set up.");
  const club = await loadClub(env.DB);
  const fromName = msg.fromName ?? club.shortName;
  const origin = await appOrigin(env);
  // In the recipient's language: the footer, and the button texts of an HTML version made from the text
  const inLocale = <T>(fn: () => T): T => (msg.locale === undefined ? fn() : withLocale(msg.locale, fn));
  const { footer, html } = inLocale(() => ({
    footer: legalFooter(club),
    html: mailLayout(club, origin, msg.subject, msg.html ?? textHtml(msg.text, club.colors.primary), legalFooterHtml(club)),
  }));
  msg = { ...msg, text: msg.text + footer, html };
  if (settings.mode === "smtp") {
    if (!settings.smtp?.passwordSealed) throw new MailNotConfigured("SMTP server incomplete.");
    const config: SmtpConfig = {
      host: settings.smtp.host,
      port: settings.smtp.port,
      security: settings.smtp.security,
      user: settings.smtp.user,
      password: await open(env.APP_SECRET, settings.smtp.passwordSealed),
    };
    await transports.smtp(config, { from: { email: from, name: fromName }, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html, replyTo: msg.replyTo, attachments: msg.attachments });
    return;
  }
  if (!env.EMAIL) throw new MailNotConfigured("E-mail sending is not set up (binding EMAIL missing).");
  await env.EMAIL.send({
    from: { email: from, name: fromName },
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    ...(msg.html ? { html: msg.html } : {}),
    ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
    ...(msg.attachments?.length
      ? {
          attachments: msg.attachments.map((a) =>
            msg.html && a.contentId
              ? { content: a.content, filename: a.filename, type: a.type, disposition: "inline" as const, contentId: a.contentId }
              : { content: a.content, filename: a.filename, type: a.type, disposition: "attachment" as const },
          ),
        }
      : {}),
  });
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const FONT = "Arial,Helvetica,sans-serif";
const DEFAULT_PRIMARY = "#16202b";

/** The club's main color for e-mails; anything but a plain hex color falls back to the default. */
export function mailColor(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_PRIMARY;
}

/** A link as a button in the club's color (tables, so Outlook shows it too). */
export function mailButton(url: string, label: string, color: string): string {
  const bg = mailColor(color);
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0"><tr><td style="border-radius:8px;background:${bg}">` +
    `<a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(label)}</a>` +
    "</td></tr></table>"
  );
}

const URL_RE = /(https?:\/\/[^\s<]*[^\s<.,;:!?)])/g;
const linkify = (escaped: string) => escaped.replace(URL_RE, '<a href="$1" style="color:inherit">$1</a>');

/**
 * The HTML version of a plain text e-mail: paragraphs at blank lines, links clickable, a line that is only a link
 * as a button, an indented paragraph (a sign-in code) large, the part after a "-- " line small and grey.
 */
export function textHtml(text: string, color: string): string {
  const out: string[] = [];
  let signature = false;
  for (const paragraph of text.trim().split(/\n[ \t]*\n/)) {
    let lines = paragraph.split("\n");
    if (lines[0] === "-- " || lines[0] === "--") {
      signature = true;
      lines = lines.slice(1);
      if (!lines.length) continue;
    }
    if (!signature && lines.every((l) => /^ {4}\S/.test(l))) {
      out.push(`<p style="margin:16px 0;font-family:Menlo,Consolas,monospace;font-size:28px;font-weight:700;letter-spacing:4px">${escapeHtml(lines.map((l) => l.trim()).join(" "))}</p>`);
      continue;
    }
    const style = signature ? ' style="margin:0 0 12px;color:#666;font-size:13px"' : ' style="margin:0 0 14px"';
    let open: string[] = [];
    const flush = () => {
      if (open.length) out.push(`<p${style}>${open.join("<br>")}</p>`);
      open = [];
    };
    for (const line of lines) {
      const only = line.trim();
      if (!signature && /^https?:\/\/\S+$/.test(only)) {
        flush();
        out.push(mailButton(only, t`Open in the app`, color));
      } else open.push(linkify(escapeHtml(line)));
    }
    flush();
  }
  return out.join("\n");
}

/** The legal notice and privacy policy as small links, for under the HTML version. */
function legalFooterHtml(club: Pick<ClubProfile, "legalNoticeUrl" | "privacyUrl">): string {
  const link = (url: string | null, label: string) => (url ? `<a href="${escapeHtml(url)}" style="color:#666">${escapeHtml(label)}</a>` : "");
  return [link(club.legalNoticeUrl, t`Legal notice`), link(club.privacyUrl, t`Privacy policy`)].filter(Boolean).join(" &middot; ");
}

/**
 * Every e-mail's HTML version: a white card with a band in the club's color, the app icon and the club's name, the
 * message, and the legal links below the card. The icon comes from the app's address (none without one); mail apps
 * that block pictures show the name alone.
 */
export function mailLayout(club: Pick<ClubProfile, "name" | "colors">, origin: string, subject: string, body: string, footer: string): string {
  const color = mailColor(club.colors.primary);
  const icon = origin
    ? `<td style="padding-right:12px;vertical-align:middle"><img src="${escapeHtml(origin)}/icons/icon-192.png" width="44" height="44" alt="" style="display:block;width:44px;height:44px;border:0"></td>`
    : "";
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">',
    `<title>${escapeHtml(subject)}</title></head>`,
    `<body style="margin:0;padding:0;background:#f2f3f5;font-family:${FONT}">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f3f5"><tr><td align="center" style="padding:24px 12px">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border-top:6px solid ${color}">`,
    `<tr><td style="padding:20px 24px 4px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${icon}`,
    `<td style="vertical-align:middle;font-family:${FONT};font-size:18px;font-weight:700;color:${color}">${escapeHtml(club.name)}</td></tr></table></td></tr>`,
    `<tr><td style="padding:12px 24px 24px;font-family:${FONT};font-size:15px;line-height:1.5;color:#1a1a1a">${body}</td></tr>`,
    "</table>",
    footer ? `<p style="max-width:560px;margin:16px auto 0;font-family:${FONT};font-size:12px;color:#666;text-align:center">${footer}</p>` : "",
    "</td></tr></table></body></html>",
  ].join("\n");
}

/** The club's legal notice and privacy policy under every e-mail, after the usual signature separator. */
export function legalFooter(club: Pick<ClubProfile, "legalNoticeUrl" | "privacyUrl">): string {
  const { legalNoticeUrl: notice, privacyUrl: privacy } = club;
  const lines = [notice ? t`Legal notice: ${notice}` : "", privacy ? t`Privacy policy: ${privacy}` : ""].filter(Boolean);
  return lines.length ? `\n-- \n${lines.join("\n")}\n` : "";
}

/** The MIME text of a message, for checks and tests. */
export { buildMime };
