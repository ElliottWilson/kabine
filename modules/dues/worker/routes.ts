// API of the membership fees module, mounted under /api. Admins manage settings, plans and charges; each member sees
// their own charges (and those of children whose parents are in charge) with the Pix code and reports a payment.
import { t } from "@lingui/core/macro";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../../../worker/app";
import { parentsInCharge, requireAdmin, scopePersonIds } from "../../../worker/auth/actor";
import { audit } from "../../../worker/domain/audit";
import { notifyPersons } from "../../../worker/domain/notify";
import { all, first, run, stmt } from "../../../worker/lib/db";
import { badRequest, conflict, forbidden, notFound, parse, readJson } from "../../../worker/lib/http";
import { addDays, todayLocal, utcIso } from "../../../worker/lib/time";
import { safeEqual } from "../../../worker/lib/crypto";
import { moduleFeeSuggestions, moduleSettleFeeSuggestion } from "../../../worker/modules";
import { isPixKey, pixPayload } from "../shared/pix";
import { MONTH } from "../shared/periods";
import { type DuesAdminMonth, type DuesAdminRow, type DuesWaiting, type MyDues, PAYING_PLANS, PLANS, type Plan } from "../types";
import { CHARGE_SELECT, type ChargeKind, type ChargeRow, createCharges, ITEM_CHARGE_SELECT, loadSettings, members, personRef, saveSettings, SOURCES, toView } from "./domain";
import { itemRoutes } from "./items";
import { setPlanStmt } from "./plans";
import { qrPng } from "./qr-png";
import { notifyCreated, qrToken, remindCharge } from "./reminders";

export const routes = new Hono<AppEnv>();

const URL_MINE = "/profil/mensalidades";
const cents = z.number().int().min(1).max(100_000_000);

/**
 * The Pix QR code of an open charge as a PNG, without signing in: WhatsApp's servers fetch it for the picture of the fee
 * message. The link carries a secret token per charge (HMAC of its reference, reminders.ts); paid or waived charges and
 * wrong tokens answer 404.
 */
routes.get("/dues/qr/:reference/:file", async (c) => {
  const reference = c.req.param("reference");
  const settings = await loadSettings(c.env.DB);
  if (!settings?.pixKey || !safeEqual(c.req.param("file"), `${await qrToken(c.env, reference)}.png`)) throw notFound();
  const charge =
    (await first<{ amount_cents: number; status: string }>(c.env.DB, "SELECT amount_cents, status FROM dues_charges WHERE reference = ? ORDER BY id DESC LIMIT 1", reference)) ??
    (await first<{ amount_cents: number; status: string }>(c.env.DB, "SELECT amount_cents, status FROM dues_item_charges WHERE reference = ?", reference));
  if (!charge || (charge.status !== "open" && charge.status !== "reported")) throw notFound();
  const pix = pixPayload({ key: settings.pixKey, name: settings.name, city: settings.city, amountCents: charge.amount_cents, txid: reference });
  const png = await qrPng(pix);
  return c.body(png.buffer as ArrayBuffer, 200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
});

// Admins -----------------------------------------------------------------------------------------------------------

const settingsSchema = z.object({
  pixKey: z
    .string()
    .trim()
    .refine(isPixKey, { error: () => t`Enter a Pix key: e-mail, CPF, CNPJ, phone with +55 or a random key.` }),
  name: z.string().trim().min(1).max(25),
  city: z.string().trim().min(1).max(15),
  prices: z.object({ monthly: cents, quarterly: cents, yearly: cents }),
  startMonth: z.string().regex(MONTH),
});

routes.put("/dues/admin/settings", async (c) => {
  requireAdmin(requireActor(c));
  const input = parse(settingsSchema, await readJson(c.req.raw));
  await saveSettings(c.env.DB, input);
  return c.json({ ok: true });
});

/** A month for admins: every member with plan and the charge due that month; reports waiting longer than 7 days. */
routes.get("/dues/admin/month/:month", async (c) => {
  requireAdmin(requireActor(c));
  const month = c.req.param("month");
  if (!MONTH.test(month)) throw notFound();
  const settings = await loadSettings(c.env.DB);
  const who = await members(c.env.DB);
  const plans = new Map(
    (await all<{ person_id: number; plan: Plan; amount_cents: number | null }>(c.env.DB, "SELECT person_id, plan, amount_cents FROM dues_members")).map((r) => [r.person_id, r]),
  );
  const charges = await all<ChargeRow>(c.env.DB, `${CHARGE_SELECT} WHERE c.due_on LIKE ? || '-%'`, month);
  const byPerson = new Map(charges.map((ch) => [ch.person_id, ch]));
  const suggestions = await moduleFeeSuggestions(c.env.DB);
  const today = todayLocal();
  const rows: DuesAdminRow[] = who.map((p) => {
    const plan = plans.get(p.id);
    const charge = byPerson.get(p.id);
    return {
      person: personRef(p),
      teams: JSON.parse(p.teams) as string[],
      plan: plan?.plan ?? null,
      ownAmountCents: plan?.amount_cents ?? null,
      suggestion: plan ? null : (suggestions.get(p.id) ?? null),
      charge: charge ? toView(charge, settings, today) : null,
    };
  });
  const weekAgo = utcIso(Date.now() - 7 * 86_400_000);
  const stale = await all<ChargeRow>(c.env.DB, `${CHARGE_SELECT} WHERE c.status = 'reported' AND c.reported_at < ? ORDER BY c.reported_at`, weekAgo);
  const body: DuesAdminMonth = { month, settings, rows, staleReports: stale.map((s) => toView(s, settings, today)) };
  return c.json(body);
});

/** Creates the charges due in a month and tells the members. */
routes.post("/dues/admin/month/:month/charges", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const month = c.req.param("month");
  if (!MONTH.test(month)) throw notFound();
  const settings = await loadSettings(c.env.DB);
  if (!settings) throw conflict(t`Set up the Pix key and the prices first.`, "dues_not_set_up");
  if (month < settings.startMonth) throw badRequest(t`Fees are charged from the first month set in the settings.`, "before_start");
  const created = await createCharges(c.env.DB, settings, month);
  if (created.length) {
    await audit(c.env.DB, actor, "dues.charges", { detail: { month, count: created.length } });
    await notifyCreated(c.env, month, created, settings);
  }
  return c.json({ created: created.length });
});

const settleSchema = z.object({ status: z.enum(["open", "paid", "waived"]) });

const loadCharge = (db: D1Database, kind: ChargeKind, id: number) => first<ChargeRow>(db, `${SOURCES[kind].select} WHERE c.id = ?`, id);

/**
 * An admin settles a charge: paid (confirmed or paid in cash), waived, or back to open ("not received" after a report,
 * or a mistake undone). The member hears about "not received" and "paid".
 */
routes.put("/dues/admin/charges/:id", (c) => settle(c, "fee"));
routes.put("/dues/admin/item-charges/:id", (c) => settle(c, "item"));

async function settle(c: Context<AppEnv>, kind: ChargeKind) {
  const actor = requireActor(c);
  requireAdmin(actor);
  const { status } = parse(settleSchema, await readJson(c.req.raw));
  const charge = await loadCharge(c.env.DB, kind, intParam(c, "id"));
  if (!charge) throw notFound();
  if (charge.status === status) return c.json({ ok: true });
  await run(
    c.env.DB,
    `UPDATE ${SOURCES[kind].table} SET status = ?, settled_at = ?, settled_by = ?, reported_at = CASE WHEN ? = 'open' THEN NULL ELSE reported_at END WHERE id = ?`,
    status,
    status === "open" ? null : utcIso(),
    status === "open" ? null : actor.personId,
    status,
    charge.id,
  );
  await audit(c.env.DB, actor, kind === "item" ? "dues.item_settle" : "dues.settle", {
    personId: charge.person_id,
    detail: { charge: charge.id, from: charge.status, to: status, ...(charge.item_id ? { item: charge.item_id } : {}) },
  });
  const amount = (charge.amount_cents / 100).toFixed(2);
  if (status === "open" && charge.status === "reported") {
    await notifyPersons(
      c.env,
      [charge.person_id],
      "dues",
      () => ({ title: t`Payment not found`, body: t`The club did not find your payment of R$ ${amount}. Please check and pay by Pix in the app.`, url: URL_MINE }),
      { teamIds: [] },
    );
  } else if (status === "paid") {
    await notifyPersons(c.env, [charge.person_id], "dues", () => ({ title: t`Payment confirmed`, body: t`Thank you! Your payment of R$ ${amount} is confirmed.`, url: URL_MINE }), { teamIds: [] });
  }
  return c.json({ ok: true });
}

/** "Remind now": an admin sends one member the reminder of an open charge at once, with the Pix code by e-mail. */
routes.post("/dues/admin/charges/:id/remind", (c) => remindNow(c, "fee"));
routes.post("/dues/admin/item-charges/:id/remind", (c) => remindNow(c, "item"));

async function remindNow(c: Context<AppEnv>, kind: ChargeKind) {
  const actor = requireActor(c);
  requireAdmin(actor);
  const charge = await loadCharge(c.env.DB, kind, intParam(c, "id"));
  if (!charge) throw notFound();
  if (charge.status !== "open") throw conflict(t`Only open fees are reminded.`, "not_open");
  await remindCharge(c.env, charge, todayLocal(), await loadSettings(c.env.DB));
  await audit(c.env.DB, actor, kind === "item" ? "dues.item_remind" : "dues.remind", { personId: charge.person_id, detail: { charge: charge.id } });
  return c.json({ ok: true });
}

const planSchema = z.object({ plan: z.enum(PLANS).nullable(), amountCents: cents.nullable().optional() });

/**
 * An admin sets a member's plan and, if needed, an own amount; null removes the plan. Applies to new charges. Either
 * way an amount the member suggested is settled: with null it is turned down and the app asks them again.
 */
routes.put("/dues/admin/members/:personId", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const personId = intParam(c, "personId");
  const input = parse(planSchema, await readJson(c.req.raw));
  if (!(await members(c.env.DB, [personId])).length) throw notFound();
  await c.env.DB.batch([
    input.plan === null
      ? stmt(c.env.DB, "DELETE FROM dues_members WHERE person_id = ?", personId)
      : setPlanStmt(c.env.DB, personId, input.plan, input.amountCents ?? null, actor.personId),
    ...(await moduleSettleFeeSuggestion(c.env.DB, personId)),
  ]);
  return c.json({ ok: true });
});

/** CSV of a month for the treasurer's records. */
routes.get("/dues/admin/month/:month/export", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const month = c.req.param("month");
  if (!MONTH.test(month)) throw notFound();
  const charges = await all<ChargeRow>(c.env.DB, `${CHARGE_SELECT} WHERE c.due_on LIKE ? || '-%' ORDER BY p.first_name, p.last_name`, month);
  const today = todayLocal();
  const status = (r: ChargeRow) =>
    r.status === "paid" ? t`paid` : r.status === "waived" ? t`waived` : r.status === "reported" ? t`reported as paid` : r.due_on < today ? t`late` : t`open`;
  const cell = (s: string) => (/[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [[t`Name`, t`Period`, t`Amount (R$)`, t`Due`, t`Reference`, t`Status`].join(",")];
  for (const r of charges) {
    lines.push([[r.first_name, r.last_name].filter(Boolean).join(" "), r.period ?? "", (r.amount_cents / 100).toFixed(2), r.due_on, r.reference, status(r)].map(cell).join(","));
  }
  await audit(c.env.DB, actor, "dues.export", { detail: { month } });
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="mensalidades-${month}.csv"`, "Cache-Control": "no-store" },
  });
});

// Members ----------------------------------------------------------------------------------------------------------

/** The own charges, and those of children whose parents are in charge, with the Pix code for what is open. */
routes.get("/dues/mine", async (c) => {
  const actor = requireActor(c);
  const ids = scopePersonIds(actor).filter((id) => id === actor.personId || parentsInCharge(actor, id));
  const settings = await loadSettings(c.env.DB);
  const who = await members(c.env.DB, ids);
  const plans = new Map(
    (await all<{ person_id: number; plan: Plan; amount_cents: number | null }>(
      c.env.DB,
      "SELECT person_id, plan, amount_cents FROM dues_members WHERE person_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(ids),
    )).map((r) => [r.person_id, r]),
  );
  const suggestions = await moduleFeeSuggestions(c.env.DB, ids);
  const today = todayLocal();
  const order = { open: 0, reported: 1, paid: 2, waived: 3 } as const;
  // One-off charges also reach people who pay no fees (a coach on the bus), so they bring their person along
  const itemCharges = await all<ChargeRow>(c.env.DB, `${ITEM_CHARGE_SELECT} WHERE c.person_id IN (SELECT value FROM json_each(?)) ORDER BY c.due_on DESC`, JSON.stringify(ids));
  const memberIds = new Set(who.map((p) => p.id));
  const persons = [...who.map(personRef)];
  for (const ch of itemCharges) {
    if (!persons.some((p) => p.id === ch.person_id)) persons.push({ id: ch.person_id, firstName: ch.first_name, lastName: ch.last_name });
  }
  // The account's own person first, then children by name
  persons.sort((a, b) => Number(b.id === actor.personId) - Number(a.id === actor.personId));
  const body: MyDues = {
    ready: !!settings,
    startMonth: settings?.startMonth ?? null,
    prices: settings?.prices ?? null,
    persons: await Promise.all(
      persons.map(async (p) => {
        const plan = plans.get(p.id);
        const fees = memberIds.has(p.id) ? await all<ChargeRow>(c.env.DB, `${CHARGE_SELECT} WHERE c.person_id = ? ORDER BY c.due_on DESC`, p.id) : [];
        const charges = [...fees, ...itemCharges.filter((ch) => ch.person_id === p.id)];
        return {
          person: p,
          member: memberIds.has(p.id),
          plan: plan?.plan ?? null,
          amountCents: plan ? (plan.amount_cents ?? (plan.plan === "exempt" ? null : (settings?.prices[plan.plan] ?? null))) : null,
          suggestion: plan ? null : (suggestions.get(p.id) ?? null),
          // What to pay first, earliest due first; then the history, newest first
          charges: charges
            .map((ch) => toView(ch, settings, today))
            .sort((a, b) => order[a.status] - order[b.status] || (a.status === "open" || a.status === "reported" ? a.dueOn.localeCompare(b.dueOn) : b.dueOn.localeCompare(a.dueOn))),
        };
      }),
    ),
  };
  return c.json(body);
});

/** For the start page: a plan to choose, fees due within 3 days or late. Cheap, without Pix codes. */
routes.get("/dues/mine/waiting", async (c) => {
  const actor = requireActor(c);
  const ids = scopePersonIds(actor).filter((id) => id === actor.personId || parentsInCharge(actor, id));
  const settings = await loadSettings(c.env.DB);
  const body: DuesWaiting = { noPlan: [], due: [] };
  if (!settings) return c.json(body);
  const today = todayLocal();
  const dueItems = await all<ChargeRow>(
    c.env.DB,
    `${ITEM_CHARGE_SELECT} WHERE c.status = 'open' AND c.due_on <= ? AND c.person_id IN (SELECT value FROM json_each(?)) ORDER BY c.due_on`,
    addDays(today, 3),
    JSON.stringify(ids),
  );
  const who = await members(c.env.DB, ids);
  let dueFees: ChargeRow[] = [];
  if (who.length) {
    const withPlan = new Set(
      (await all<{ person_id: number }>(c.env.DB, "SELECT person_id FROM dues_members WHERE person_id IN (SELECT value FROM json_each(?))", JSON.stringify(ids))).map((r) => r.person_id),
    );
    const without = who.filter((p) => !withPlan.has(p.id));
    const suggested = without.length
      ? await moduleFeeSuggestions(
          c.env.DB,
          without.map((p) => p.id),
        )
      : new Map<number, string>();
    body.noPlan = without.filter((p) => !suggested.has(p.id)).map(personRef);
    dueFees = await all<ChargeRow>(
      c.env.DB,
      `${CHARGE_SELECT} WHERE c.status = 'open' AND c.due_on <= ? AND c.person_id IN (SELECT value FROM json_each(?)) ORDER BY c.due_on`,
      addDays(today, 3),
      JSON.stringify(ids),
    );
  }
  body.due = [...dueFees, ...dueItems].map((r) => ({ ...toView(r, null, today), pix: null })).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  return c.json(body);
});

/** A member chooses or changes their plan (not "exempt", an admin decides that); it applies to the next charges. */
routes.put("/dues/mine/plan", async (c) => {
  const actor = requireActor(c);
  const { personId, plan } = parse(z.object({ personId: z.number().int().positive(), plan: z.enum(PAYING_PLANS) }), await readJson(c.req.raw));
  if (personId !== actor.personId && !(actor.children.some((ch) => ch.id === personId) && parentsInCharge(actor, personId))) throw forbidden();
  const current = await first<{ plan: Plan }>(c.env.DB, "SELECT plan FROM dues_members WHERE person_id = ?", personId);
  if (current?.plan === "exempt") throw conflict(t`You are exempt. Talk to an admin to change it.`, "exempt");
  await c.env.DB.batch([setPlanStmt(c.env.DB, personId, plan, null, actor.personId), ...(await moduleSettleFeeSuggestion(c.env.DB, personId))]);
  return c.json({ ok: true });
});

/** "I have paid": the reminders stop and an admin confirms (or answers "not received"). */
routes.post("/dues/charges/:id/report", (c) => report(c, "fee"));
routes.post("/dues/item-charges/:id/report", (c) => report(c, "item"));

async function report(c: Context<AppEnv>, kind: ChargeKind) {
  const actor = requireActor(c);
  const charge = await loadCharge(c.env.DB, kind, intParam(c, "id"));
  const mine = charge && (charge.person_id === actor.personId || (actor.children.some((ch) => ch.id === charge.person_id) && parentsInCharge(actor, charge.person_id)));
  if (!charge || !mine) throw notFound();
  if (charge.status !== "open") return c.json({ ok: true });
  await run(c.env.DB, `UPDATE ${SOURCES[kind].table} SET status = 'reported', reported_at = ? WHERE id = ? AND status = 'open'`, utcIso(), charge.id);
  return c.json({ ok: true });
}

// One-off charges (kit, games, transport) and the export of everything
routes.route("/", itemRoutes);
