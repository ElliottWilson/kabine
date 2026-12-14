// WhatsApp module: the club's Meta settings (access token stored encrypted) and sending a template to one number.
import { isModuleOn } from "../../../worker/domain/club";
import { first, run } from "../../../worker/lib/db";
import { open, seal } from "../../../worker/lib/secret-box";
import type { TemplateNames } from "../types";
import { type TemplateMessage, sendTemplate } from "./graph";

export type { TemplateNames };

export interface WhatsappSettings {
  phoneNumberId: string;
  tokenSealed: string | null;
  /** Language of the templates as registered at Meta */
  language: string;
  templates: TemplateNames;
}

export const DEFAULT_TEMPLATES: TemplateNames = {
  reminder: "lembrete_resposta",
  cancelled: "evento_cancelado",
  changed: "evento_alterado",
  documents: "documentos_pendentes",
  fee: "mensalidade",
  charge: "cobranca_avulsa",
  code: "codigo_verificacao",
};

const KEY = "whatsapp";

export async function loadSettings(db: D1Database): Promise<WhatsappSettings> {
  const row = await first<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = ?", KEY);
  const stored = row ? (JSON.parse(row.value) as Partial<WhatsappSettings>) : {};
  return {
    phoneNumberId: stored.phoneNumberId ?? "",
    tokenSealed: stored.tokenSealed ?? null,
    language: stored.language ?? "pt_BR",
    templates: { ...DEFAULT_TEMPLATES, ...stored.templates },
  };
}

export async function saveSettings(
  env: Pick<Env, "DB" | "APP_SECRET">,
  input: { phoneNumberId: string; token?: string; language: string; templates: TemplateNames },
): Promise<WhatsappSettings> {
  const previous = await loadSettings(env.DB);
  const next: WhatsappSettings = {
    phoneNumberId: input.phoneNumberId,
    language: input.language,
    templates: input.templates,
    tokenSealed: input.token ? await seal(env.APP_SECRET, input.token) : previous.tokenSealed,
  };
  await run(env.DB, "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", KEY, JSON.stringify(next));
  return next;
}

export class WhatsappNotConfigured extends Error {}

/** Replaceable in tests: never call Meta from a test. */
export const transport = { send: sendTemplate };

export async function whatsappReady(db: D1Database): Promise<boolean> {
  if (!isModuleOn("whatsapp")) return false;
  const s = await loadSettings(db);
  return !!s.phoneNumberId && !!s.tokenSealed;
}

/** Sends a template to one number with the club's settings. */
export async function send(env: Env, to: string, msg: Omit<TemplateMessage, "language"> & { language?: string }): Promise<void> {
  if (!isModuleOn("whatsapp")) throw new WhatsappNotConfigured("The WhatsApp module is off.");
  const s = await loadSettings(env.DB);
  if (!s.phoneNumberId || !s.tokenSealed) throw new WhatsappNotConfigured("WhatsApp is not set up.");
  const token = await open(env.APP_SECRET, s.tokenSealed);
  await transport.send({ phoneNumberId: s.phoneNumberId, token }, to, { language: s.language, ...msg });
}
