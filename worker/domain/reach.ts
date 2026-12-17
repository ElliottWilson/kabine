// How the club reaches each person: push on a device, a confirmed e-mail address (while the club sends e-mail), and the
// channels of modules (worker hook `reaches`, e.g. WhatsApp). For coaches on the team page and admins in the forms, so
// they see who would miss a reminder. Yes or no only, never an address or number (docs/dev/decisions.md, Reach).
import { t } from "@lingui/core/macro";
import { MODULES, moduleTopics, requiredTopics } from "../../shared/modules";
import type { NotificationTopic, Reach } from "../../shared/types";
import { all, first, list } from "../lib/db";
import { conflict } from "../lib/http";
import { isModuleOn, notificationsRequired } from "./club";
import { loadMailSettings } from "./mail";
import { pushConfigured } from "./notify";

export async function loadReach(env: Env, personIds: readonly number[]): Promise<Map<number, Reach>> {
  const ids = [...new Set(personIds)];
  const out = new Map<number, Reach>();
  if (!ids.length) return out;
  const mailOn = (await loadMailSettings(env)).mode !== "off";
  const rows = await all<{ person_id: number; push: number; email: number }>(
    env.DB,
    `SELECT p.value AS person_id,
            EXISTS (SELECT 1 FROM accounts a JOIN push_subscriptions ps ON ps.account_id = a.id
                     WHERE a.person_id = p.value AND a.disabled_at IS NULL) AS push,
            EXISTS (SELECT 1 FROM accounts a
                     WHERE a.person_id = p.value AND a.disabled_at IS NULL AND a.email IS NOT NULL AND a.email_verified_at IS NOT NULL) AS email
       FROM json_each(?) p`,
    list(ids),
  );
  for (const r of rows) out.set(r.person_id, { push: r.push === 1, email: mailOn && r.email === 1, channels: [] });
  // Dynamic: the modules import the core domain
  const { activeWorkerModules } = await import("../modules");
  for (const m of activeWorkerModules()) {
    if (!m.reaches) continue;
    const label = m.reaches.label();
    for (const id of await m.reaches.persons(env, ids)) out.get(id)?.channels.push(label);
  }
  return out;
}

// Everyone reachable (club setting notificationsRequired) ----------------------------------------------------------

/** The required topics this club has: those of events, and of its switched-on modules. */
export function requiredNow(): NotificationTopic[] {
  const off = new Set(MODULES.filter((m) => !isModuleOn(m.id)).flatMap((m) => moduleTopics(m.id)));
  return [...requiredTopics()].filter((topic) => !off.has(topic)) as NotificationTopic[];
}

/** A way about to be switched off, left out when looking at what remains. */
export interface SwitchedOff {
  /** Push on this device */
  endpoint?: string;
  /** The module whose channel it is */
  module?: string;
}

/**
 * Whether an account gets what the club requires (trainings, reminders to respond, fees) on at least one way: push on a
 * device, a confirmed e-mail address, or a module's channel that carries all of it. canSetUp: e-mail or a module's
 * channel can be set up on any device; push alone depends on the device, so the app decides about that.
 */
export async function requiredReach(env: Env, accountId: number, off: SwitchedOff = {}): Promise<{ reached: boolean; canSetUp: boolean }> {
  const row = await first<{ push: number; email: number }>(
    env.DB,
    `SELECT EXISTS (SELECT 1 FROM push_subscriptions WHERE account_id = ?1 AND endpoint <> ?2) AS push,
            EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND email IS NOT NULL AND email_verified_at IS NOT NULL) AS email`,
    accountId,
    off.endpoint ?? "",
  );
  const mailOn = (await loadMailSettings(env)).mode !== "off";
  let reached = (pushConfigured(env) && row?.push === 1) || (mailOn && row?.email === 1);
  let canSetUp = mailOn;
  const topics = requiredNow();
  // Dynamic: the modules import the core domain
  const { activeWorkerModules } = await import("../modules");
  for (const m of activeWorkerModules()) {
    const carries = await m.reaches?.carries?.(env, accountId, topics);
    if (carries == null) continue;
    canSetUp = true;
    if (carries && m.manifest.id !== off.module) reached = true;
  }
  return { reached, canSetUp };
}

/**
 * Before a way is switched off: refused when it is the last one and the club wants everyone reachable. Removing an
 * address or number is never refused (it is the person's data, and the consent can be withdrawn at any time); the app
 * then asks for another way before it opens again (src/reach-redirect.tsx).
 */
export async function requireOtherWay(env: Env, accountId: number, off: SwitchedOff): Promise<void> {
  if (!notificationsRequired()) return;
  if (!(await requiredReach(env, accountId, off)).reached)
    throw conflict(t`The club needs at least one way to reach you. Please switch on another one first.`, "last_way");
}

/** Cannot be switched off now: the club wants everyone reachable, and the topic belongs to it. */
export function topicRequired(topic: string): boolean {
  return notificationsRequired() && requiredTopics().has(topic);
}

/** Not reached at all (e.g. a person not in the list) */
export const NO_REACH: Reach = Object.freeze({ push: false, email: false, channels: [] as string[] });

/** Names of the module channels that can reach people now (e.g. ["WhatsApp"]), for columns in exports. */
export async function reachChannelLabels(): Promise<string[]> {
  const { activeWorkerModules } = await import("../modules");
  return activeWorkerModules().flatMap((m) => (m.reaches ? [m.reaches.label()] : []));
}
