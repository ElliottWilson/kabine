import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import type { ChildPermission, ChildPermissions, MailPrefs, NotificationTopic } from "../../shared/types";
import { CHAT_TOPICS, childPermissionLabels, CORE_NOTIFICATION_TOPICS } from "../../shared/types";
import { MODULES, moduleTopics, selfOnlyTopics } from "../../shared/modules";
import { type AppEnv, intParam, requireActor } from "../app";
import { ALL_PERMISSIONS, type Actor, parentsInCharge } from "../auth/actor";
import { childAccountAllowed, limitedTeamsOf } from "../domain/child-limits";
import { isChatOn, isModuleOn, notificationsRequired } from "../domain/club";
import { loadMailSettings } from "../domain/mail";
import { enqueuePush } from "../domain/notify";
import { requiredReach, topicRequired } from "../domain/reach";
import { all, first, run, stmt } from "../lib/db";
import { badRequest, conflict, forbidden, parse, readJson } from "../lib/http";
import { utcIso } from "../lib/time";
import { revalidateChatAccess } from "../domain/chat";

export const parentRoutes = new Hono<AppEnv>();

const PERMISSIONS = Object.keys(ALL_PERMISSIONS) as ChildPermission[];

function requireGuardian(actor: Actor, childId: number) {
  if (!actor.children.some((c) => c.id === childId)) throw forbidden(t`Only linked parents can set this.`);
}

/** Permissions and notifications for a child exist only if parents are involved in one of the child's teams. */
function requireInCharge(actor: Actor, childId: number) {
  requireGuardian(actor, childId);
  if (!parentsInCharge(actor, childId)) throw forbidden(t`Parents are not involved in your child's teams.`);
}

async function permissionsOf(db: D1Database, childId: number): Promise<ChildPermissions> {
  const row = await first<Record<ChildPermission, number>>(db, "SELECT * FROM child_permissions WHERE child_id = ?", childId);
  const out = { ...ALL_PERMISSIONS };
  if (row) for (const p of PERMISSIONS) out[p] = row[p] === 1;
  return out;
}

parentRoutes.get("/children/:id/permissions", async (c) => {
  const actor = requireActor(c);
  const childId = intParam(c, "id");
  requireGuardian(actor, childId);
  const [permissions, log, info, guardians, accountAllowed, limitedTeams] = await Promise.all([
    permissionsOf(c.env.DB, childId),
    all<{ permission: ChildPermission; value: number; changed_at: string; first_name: string | null }>(
      c.env.DB,
      `SELECT l.permission, l.value, l.changed_at, p.first_name
         FROM child_permission_log l LEFT JOIN accounts a ON a.id = l.account_id LEFT JOIN persons p ON p.id = a.person_id
        WHERE l.child_id = ? ORDER BY l.changed_at DESC LIMIT 30`,
      childId,
    ),
    first<{ has_account: number }>(c.env.DB, "SELECT EXISTS (SELECT 1 FROM accounts WHERE person_id = ?) AS has_account", childId),
    all<{ first_name: string; last_name: string | null; has_account: number }>(
      c.env.DB,
      `SELECT p.first_name, p.last_name, EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id) AS has_account
         FROM guardianships g JOIN persons p ON p.id = g.guardian_id WHERE g.child_id = ? ORDER BY p.first_name`,
      childId,
    ),
    childAccountAllowed(c.env.DB, childId),
    // Teams of the child whose age class or team limit what the child may do (children in the app)
    limitedTeamsOf(c.env.DB, childId),
  ]);
  return c.json({
    permissions,
    parentsInCharge: parentsInCharge(actor, childId),
    labels: childPermissionLabels(),
    childHasAccount: info?.has_account === 1,
    childAccountAllowed: accountAllowed,
    limitedTeams,
    guardians: guardians.map((g) => ({ firstName: g.first_name, lastName: g.last_name, hasAccount: g.has_account === 1 })),
    log: log.map((l) => ({ permission: l.permission, value: l.value === 1, at: l.changed_at, byName: l.first_name ?? t`Former parent` })),
  });
});

const permissionSchema = z.object({
  permission: z.enum(PERMISSIONS as [ChildPermission, ...ChildPermission[]]),
  value: z.boolean(),
});

parentRoutes.put("/children/:id/permissions", async (c) => {
  const actor = requireActor(c);
  const childId = intParam(c, "id");
  requireInCharge(actor, childId);
  const { permission, value } = parse(permissionSchema, await readJson(c.req.raw));
  const current = await permissionsOf(c.env.DB, childId);
  if (current[permission] === value) return c.json({ ok: true, permissions: current });
  const now = utcIso();
  await c.env.DB.batch([
    stmt(c.env.DB, "INSERT OR IGNORE INTO child_permissions (child_id) VALUES (?)", childId),
    stmt(c.env.DB, `UPDATE child_permissions SET ${permission} = ?, updated_at = ? WHERE child_id = ?`, value ? 1 : 0, now, childId),
    stmt(c.env.DB, "INSERT INTO child_permission_log (child_id, account_id, permission, value, changed_at) VALUES (?, ?, ?, ?, ?)", childId, actor.accountId, permission, value ? 1 : 0, now),
  ]);
  // The child's open chats reconnect with the new permission (reading or writing)
  if (permission.includes("chat")) c.executionCtx.waitUntil(revalidateChatAccess(c.env, { personIds: [childId] }));
  // Inform the other parent
  const others = await all<{ id: number }>(
    c.env.DB,
    `SELECT a.id FROM guardianships g JOIN accounts a ON a.person_id = g.guardian_id
      WHERE g.child_id = ? AND a.id <> ? AND a.disabled_at IS NULL`,
    childId,
    actor.accountId,
  );
  const child = actor.children.find((ch) => ch.id === childId)!;
  const name = actor.firstName;
  const childName = child.firstName;
  await enqueuePush(c.env, others.map((o) => o.id), () => {
    const label = childPermissionLabels()[permission];
    return {
      title: t`Permission changed`,
      body: value ? t`${name} has allowed “${label}” for ${childName}.` : t`${name} has turned off “${label}” for ${childName}.`,
      url: `/profil/kind/${childId}`,
    };
  });
  return c.json({ ok: true, permissions: await permissionsOf(c.env.DB, childId) });
});

// Notification settings -----------------------------------------------------------

/** Core topics and those of all modules (settings of switched-off modules are kept, but not shown). */
const TOPICS = [...CORE_NOTIFICATION_TOPICS, ...MODULES.flatMap((m) => moduleTopics(m.id))] as NotificationTopic[];

/** Topics shown now: core topics and those of active modules. */
/** Module topics only for the account's own person (shared/module-api.ts, notificationTopics). */
const selfOnly = selfOnlyTopics();

const shownTopics = () =>
  [
    // Chat switched off by the club: its topics are not offered (the settings are kept)
    ...CORE_NOTIFICATION_TOPICS.filter((topic) => isChatOn() || !CHAT_TOPICS.includes(topic)),
    ...MODULES.filter((m) => isModuleOn(m.id)).flatMap((m) => moduleTopics(m.id)),
  ] as NotificationTopic[];

parentRoutes.get("/me/notifications", async (c) => {
  const actor = requireActor(c);
  const rows = await all<{ person_id: number; topic: NotificationTopic; enabled: number }>(
    c.env.DB,
    "SELECT person_id, topic, enabled FROM notification_settings WHERE account_id = ?",
    actor.accountId,
  );
  const persons = [
    { id: actor.personId, firstName: actor.firstName, lastName: actor.lastName, self: true },
    ...actor.children.filter((ch) => parentsInCharge(actor, ch.id)).map((ch) => ({ ...ch, self: false })),
  ];
  const isCoach = actor.coachTeamIds.length > 0 || actor.isAdmin;
  // "Responses by others" is only needed by someone whose parents act for them
  const selfInCharge = actor.hasGuardians && parentsInCharge(actor, actor.personId);
  return c.json({
    // Cannot be switched off (club setting notificationsRequired)
    required: shownTopics().filter(topicRequired),
    persons: persons.map((p) => {
      const topics = shownTopics()
        .filter((t) => (t === "coach" ? p.self && isCoach : true))
        // New Kabine versions: admins only (worker/domain/releases.ts)
        .filter((t) => (t === "updates" ? p.self && actor.isAdmin : true))
        .filter((t) => !(t === "responses" && p.self && !selfInCharge))
        // Module topics about the account itself (games of followed teams) are not offered per child
        .filter((t) => p.self || !selfOnly.has(t));
      return {
        person: { id: p.id, firstName: p.firstName, lastName: p.lastName },
        self: p.self,
        topics: Object.fromEntries(
          topics.map((t) => [t, topicRequired(t) || rows.find((r) => r.person_id === p.id && r.topic === t)?.enabled !== 0]),
        ),
      };
    }),
  });
});

const settingSchema = z.object({
  personId: z.number().int().positive(),
  topic: z.enum(TOPICS as [NotificationTopic, ...NotificationTopic[]]),
  enabled: z.boolean(),
});

/**
 * "Also by e-mail": reminders to respond and squads by e-mail even with push on a device (worker/domain/notify.ts,
 * mailWhereWanted). Needs a confirmed address while the club sends e-mail.
 */
parentRoutes.get("/me/notifications/mail", async (c) => {
  const actor = requireActor(c);
  const row = await first<{ confirmed: number; mail_also: number; email: string | null; push: number }>(
    c.env.DB,
    "SELECT (email IS NOT NULL AND email_verified_at IS NOT NULL) AS confirmed, mail_also, email, EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.account_id = accounts.id) AS push FROM accounts WHERE id = ?",
    actor.accountId,
  );
  const body: MailPrefs = {
    clubSends: (await loadMailSettings(c.env)).mode !== "off",
    confirmed: row?.confirmed === 1,
    address: row?.email ?? null,
    also: row?.mail_also === 1,
    noPush: row?.push !== 1,
  };
  return c.json(body);
});

/**
 * Asked by the app while the club wants everyone reachable: is the person missing a way? canSetUp: e-mail or a module's
 * channel can be set up on any device (src/reach-redirect.tsx).
 */
parentRoutes.get("/me/reach", async (c) => {
  const actor = requireActor(c);
  if (!notificationsRequired()) return c.json({ missing: false, canSetUp: false });
  const { reached, canSetUp } = await requiredReach(c.env, actor.accountId);
  return c.json({ missing: !reached, canSetUp });
});

parentRoutes.put("/me/notifications/mail", async (c) => {
  const actor = requireActor(c);
  const { also } = parse(z.object({ also: z.boolean() }), await readJson(c.req.raw));
  if (also) {
    const row = await first<{ confirmed: number }>(c.env.DB, "SELECT (email IS NOT NULL AND email_verified_at IS NOT NULL) AS confirmed FROM accounts WHERE id = ?", actor.accountId);
    if (row?.confirmed !== 1) throw badRequest(t`Please confirm your e-mail address first.`, "email_unconfirmed");
  }
  await run(c.env.DB, "UPDATE accounts SET mail_also = ? WHERE id = ?", also ? 1 : 0, actor.accountId);
  return c.json({ ok: true });
});

parentRoutes.put("/me/notifications", async (c) => {
  const actor = requireActor(c);
  const input = parse(settingSchema, await readJson(c.req.raw));
  if (input.personId !== actor.personId) requireInCharge(actor, input.personId);
  if (!input.enabled && topicRequired(input.topic)) throw conflict(t`The club keeps this topic on for everyone.`, "topic_required");
  await c.env.DB.prepare(
    `INSERT INTO notification_settings (account_id, person_id, topic, enabled) VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, person_id, topic) DO UPDATE SET enabled = excluded.enabled`,
  )
    .bind(actor.accountId, input.personId, input.topic, input.enabled ? 1 : 0)
    .run();
  return c.json({ ok: true });
});
