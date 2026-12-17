// API of the WhatsApp module, mounted under /api: the club's Meta settings (admins) and each person's own number.
// A number only gets alerts once its owner has confirmed it with a code sent to that number on WhatsApp.
import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, requireActor } from "../../../worker/app";
import { requireAdmin } from "../../../worker/auth/actor";
import { loadClub } from "../../../worker/domain/club";
import { safeEqual, sha256Hex } from "../../../worker/lib/crypto";
import { first, run } from "../../../worker/lib/db";
import { ApiError, badRequest, conflict, parse, readJson } from "../../../worker/lib/http";
import { utcIso } from "../../../worker/lib/time";
import { requiredNow, requireOtherWay } from "../../../worker/domain/reach";
import { type WhatsappAdmin, type WhatsappMe, carriesAll, KINDS, type Kind } from "../types";
import { callingCode, normalizeNumber } from "../../../shared/phone";
import { WhatsappError } from "./graph";
import { DEFAULT_TEMPLATES, loadSettings, saveSettings, send, whatsappReady } from "./settings";

export const routes = new Hono<AppEnv>();

const templateName = z.string().trim().regex(/^[a-z0-9_]{1,512}$/, { error: () => t`Template names use lower-case letters, digits and _.` });

const settingsSchema = z.object({
  phoneNumberId: z.string().trim().regex(/^\d{5,30}$/, { error: () => t`The phone number ID is a number from WhatsApp Manager.` }),
  token: z.string().trim().min(20).max(1000).optional(),
  language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/),
  templates: z.object({
    reminder: templateName,
    cancelled: templateName,
    changed: templateName,
    documents: templateName,
    // Added later: an app from before sends no name for it
    fee: templateName.default(DEFAULT_TEMPLATES.fee),
    charge: templateName.default(DEFAULT_TEMPLATES.charge),
    code: templateName,
  }),
});

routes.get("/whatsapp/admin", async (c) => {
  requireAdmin(requireActor(c));
  const s = await loadSettings(c.env.DB);
  const numbers = await first<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM whatsapp_numbers WHERE verified_at IS NOT NULL");
  const body: WhatsappAdmin = { phoneNumberId: s.phoneNumberId, hasToken: !!s.tokenSealed, language: s.language, templates: s.templates, confirmedNumbers: numbers?.n ?? 0 };
  return c.json(body);
});

routes.put("/whatsapp/admin", async (c) => {
  requireAdmin(requireActor(c));
  const input = parse(settingsSchema, await readJson(c.req.raw));
  const s = await saveSettings(c.env, input);
  if (!s.tokenSealed) throw badRequest(t`Please enter the access token.`, "token_missing");
  return c.json({ ok: true });
});

const SAMPLE_CODE = "000000";

/**
 * A test message to the admin's own confirmed number: the club's code template with a sample code, which is stored
 * nowhere. Every working setup has that template, nobody could confirm a number without it. Meta's "hello_world" does
 * not work here: it only goes out from Meta's own test numbers (error 131058).
 */
routes.post("/whatsapp/admin/test", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const own = await first<{ phone: string }>(c.env.DB, "SELECT phone FROM whatsapp_numbers WHERE account_id = ? AND verified_at IS NOT NULL", actor.accountId);
  if (!own) throw badRequest(t`Add and confirm your own WhatsApp number in your profile first; the test goes there.`, "no_own_number");
  const settings = await loadSettings(c.env.DB);
  try {
    await send(c.env, own.phone, { name: settings.templates.code, body: [SAMPLE_CODE], button: SAMPLE_CODE });
  } catch (err) {
    throw sendFailed(err);
  }
  return c.json({ ok: true });
});

function sendFailed(err: unknown): ApiError {
  const detail = err instanceof WhatsappError ? err.message : err instanceof Error ? err.message : String(err);
  return new ApiError(422, "send_failed", t`WhatsApp did not accept the message: ${detail}`);
}

// The person's own number ------------------------------------------------------------------------------------------

async function own(db: D1Database, accountId: number) {
  return first<{ phone: string; verified_at: string | null; kinds: string; code_hash: string | null; code_expires_at: string | null; code_attempts: number }>(
    db,
    "SELECT phone, verified_at, kinds, code_hash, code_expires_at, code_attempts FROM whatsapp_numbers WHERE account_id = ?",
    accountId,
  );
}

routes.get("/whatsapp/me", async (c) => {
  const actor = requireActor(c);
  const row = await own(c.env.DB, actor.accountId);
  const body: WhatsappMe = {
    available: await whatsappReady(c.env.DB),
    phone: row?.phone ?? null,
    confirmed: !!row?.verified_at,
    codeSent: !!row?.code_hash && !!row.code_expires_at && Date.parse(row.code_expires_at) >= Date.now() && row.code_attempts < MAX_ATTEMPTS,
    kinds: row ? (JSON.parse(row.kinds) as Kind[]) : [...KINDS],
  };
  return c.json(body);
});

const MAX_ATTEMPTS = 5;
const codeHash = (accountId: number, code: string) => sha256Hex(`whatsapp:${accountId}:${code}`);
const CODES_PER_DAY = 5;

/** Saves the number with the consent and sends a code to it on WhatsApp. */
routes.post("/whatsapp/me", async (c) => {
  const actor = requireActor(c);
  const input = parse(z.object({ phone: z.string().trim().min(6).max(30), consent: z.literal(true) }), await readJson(c.req.raw));
  if (!(await whatsappReady(c.env.DB))) throw conflict(t`WhatsApp alerts are not set up yet.`, "not_ready");
  const phone = normalizeNumber(input.phone, callingCode((await loadClub(c.env.DB)).country));
  if (!phone) throw badRequest(t`Please enter the number with area code, e.g. +55 21 99999-9999.`, "bad_number");
  const key = `whatsapp-codes:${actor.accountId}`;
  const count = Number((await c.env.KV.get(key)) ?? 0);
  if (count >= CODES_PER_DAY) throw new ApiError(429, "rate_limited", t`Too many codes today. Please try again tomorrow.`);
  await c.env.KV.put(key, String(count + 1), { expirationTtl: 86_400 });
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
  const settings = await loadSettings(c.env.DB);
  try {
    await send(c.env, phone, { name: settings.templates.code, body: [code], button: code });
  } catch (err) {
    throw sendFailed(err);
  }
  await run(
    c.env.DB,
    `INSERT INTO whatsapp_numbers (account_id, phone, consent_at, verified_at, code_hash, code_expires_at, code_attempts, kinds)
     VALUES (?1, ?2, ?3, NULL, ?4, ?5, 0, ?6)
     ON CONFLICT (account_id) DO UPDATE SET phone = excluded.phone, consent_at = excluded.consent_at,
       verified_at = CASE WHEN phone = excluded.phone THEN verified_at ELSE NULL END,
       code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at, code_attempts = 0`,
    actor.accountId,
    phone,
    utcIso(),
    await codeHash(actor.accountId, code),
    utcIso(Date.now() + 10 * 60_000),
    // A new number gets every kind of alert; a changed number keeps the person's choice
    JSON.stringify(KINDS),
  );
  return c.json({ ok: true, phone });
});

routes.post("/whatsapp/me/confirm", async (c) => {
  const actor = requireActor(c);
  const { code } = parse(z.object({ code: z.string().trim().regex(/^\d{6}$/, { error: () => t`The code has 6 digits.` }) }), await readJson(c.req.raw));
  const row = await own(c.env.DB, actor.accountId);
  if (!row?.code_hash || !row.code_expires_at) throw badRequest(t`Please ask for a new code.`, "no_code");
  if (Date.parse(row.code_expires_at) < Date.now() || row.code_attempts >= MAX_ATTEMPTS) throw badRequest(t`The code has expired. Please ask for a new one.`, "code_expired");
  if (!safeEqual(await codeHash(actor.accountId, code), row.code_hash)) {
    await run(c.env.DB, "UPDATE whatsapp_numbers SET code_attempts = code_attempts + 1 WHERE account_id = ?", actor.accountId);
    throw badRequest(t`The code is not right.`, "wrong_code");
  }
  await run(
    c.env.DB,
    "UPDATE whatsapp_numbers SET verified_at = ?, code_hash = NULL, code_expires_at = NULL, code_attempts = 0 WHERE account_id = ?",
    utcIso(),
    actor.accountId,
  );
  return c.json({ ok: true });
});

routes.put("/whatsapp/me/kinds", async (c) => {
  const actor = requireActor(c);
  const { kinds } = parse(z.object({ kinds: z.array(z.enum(KINDS)).max(KINDS.length) }), await readJson(c.req.raw));
  // Club setting "everyone reachable": without trainings or payments WhatsApp is not enough on its own
  if (!carriesAll(kinds, requiredNow())) await requireOtherWay(c.env, actor.accountId, { module: "whatsapp" });
  await run(c.env.DB, "UPDATE whatsapp_numbers SET kinds = ? WHERE account_id = ?", JSON.stringify([...new Set(kinds)]), actor.accountId);
  return c.json({ ok: true });
});

routes.delete("/whatsapp/me", async (c) => {
  const actor = requireActor(c);
  await run(c.env.DB, "DELETE FROM whatsapp_numbers WHERE account_id = ?", actor.accountId);
  return c.json({ ok: true });
});

