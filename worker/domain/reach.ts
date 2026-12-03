// How the club reaches each person: push on a device, a confirmed e-mail address (while the club sends e-mail), and the
// channels of modules (worker hook `reaches`, e.g. WhatsApp). For coaches on the team page and admins in the forms, so
// they see who would miss a reminder. Yes or no only, never an address or number (docs/dev/decisions.md, Reach).
import type { Reach } from "../../shared/types";
import { all, list } from "../lib/db";
import { loadMailSettings } from "./mail";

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

/** Not reached at all (e.g. a person not in the list) */
export const NO_REACH: Reach = Object.freeze({ push: false, email: false, channels: [] as string[] });

/** Names of the module channels that can reach people now (e.g. ["WhatsApp"]), for columns in exports. */
export async function reachChannelLabels(): Promise<string[]> {
  const { activeWorkerModules } = await import("../modules");
  return activeWorkerModules().flatMap((m) => (m.reaches ? [m.reaches.label()] : []));
}
