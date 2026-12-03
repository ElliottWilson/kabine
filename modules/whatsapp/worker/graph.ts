// Meta's WhatsApp Cloud API: template messages from the club's WhatsApp Business number. Only pre-approved templates
// can start a conversation, so every alert is a template with blanks ({{1}}, {{2}}, …) and a link button whose URL ends
// in a blank (the path in the app).

/** Graph API version; Meta supports a version for about two years. */
export const GRAPH_VERSION = "v24.0";

export interface GraphConfig {
  phoneNumberId: string;
  token: string;
}

export interface TemplateMessage {
  name: string;
  /** Template language as registered at Meta, e.g. "pt_BR" */
  language: string;
  /** Values for the body blanks, in order */
  body: string[];
  /** The end of the link button's URL (the template's URL ends in {{1}}); for authentication templates the code */
  button?: string;
  /** Public https link to the picture of a template with an image header (Meta fetches it when sending) */
  headerImage?: string;
}

export class WhatsappError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: number | null = null,
  ) {
    super(message);
  }
}

/** A blank may not contain line breaks, tabs or more than four spaces in a row, and Meta caps its length. */
export function blank(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").trim().slice(0, 900) || "-";
}

/** +55 21 99999-9999 or (21) 99999-9999 → +5521999999999; null if it cannot be a number. */
export function normalizeNumber(input: string, countryCode: string | null): string | null {
  let s = input.replace(/[\s()/.-]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (!s.startsWith("+")) {
    if (!countryCode) return null;
    s = `+${countryCode}${s.replace(/^0+/, "")}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

/** Calling codes of the countries clubs run in, for numbers typed without one. */
const CALLING_CODES: Record<string, string> = { BR: "55", PT: "351", DE: "49", AT: "43", CH: "41", GB: "44", IE: "353", US: "1", ES: "34", FR: "33", IT: "39", NL: "31" };
export const callingCode = (country: string): string | null => CALLING_CODES[country] ?? null;

export async function sendTemplate(config: GraphConfig, to: string, msg: TemplateMessage, fetcher: typeof fetch = fetch): Promise<void> {
  const components: unknown[] = [];
  if (msg.headerImage) components.push({ type: "header", parameters: [{ type: "image", image: { link: msg.headerImage } }] });
  if (msg.body.length) components.push({ type: "body", parameters: msg.body.map((text) => ({ type: "text", text: blank(text) })) });
  if (msg.button) components.push({ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: msg.button }] });
  const res = await fetcher(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(config.phoneNumberId)}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to.replace(/^\+/, ""),
      type: "template",
      template: { name: msg.name, language: { code: msg.language }, ...(components.length ? { components } : {}) },
    }),
  });
  if (res.ok) return;
  let message = `WhatsApp API ${res.status}`;
  let code: number | null = null;
  try {
    const body = (await res.json()) as { error?: { message?: string; code?: number } };
    if (body.error?.message) message = body.error.message;
    code = body.error?.code ?? null;
  } catch {
    // not JSON
  }
  throw new WhatsappError(res.status, message, code);
}
