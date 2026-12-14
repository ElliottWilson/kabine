// One-off charges (kit, a game, transport), mounted with the fee routes under /api. Admins make a charge for the people
// they pick (whole teams, single people, or those taking part in an event), split into monthly installments if they
// want; each person pays every installment by Pix like a fee (routes.ts: "I have paid", confirm, remind). Also the
// export of every fee and charge for the treasurer's records.
import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../../../worker/app";
import { requireAdmin } from "../../../worker/auth/actor";
import { audit } from "../../../worker/domain/audit";
import { EVENT_SELECT, type EventRow, eventTitle, loadEventContext } from "../../../worker/domain/events";
import { all, first, list, run } from "../../../worker/lib/db";
import { badRequest, conflict, notFound, parse, readJson } from "../../../worker/lib/http";
import { todayLocal } from "../../../worker/lib/time";
import type { PersonRef, TeamRef } from "../../../shared/types";
import { DATE, MAX_INSTALLMENTS, MIN_INSTALLMENT_CENTS } from "../shared/installments";
import type { EventPayers, ItemAdminRow, ItemAdminView, ItemCounts, ItemSummary, PayerCandidate, PayerChoice } from "../types";
import { CHARGE_SELECT, type ChargeRow, chargeItem, ITEM_CHARGE_SELECT, type ItemRow, loadSettings, payerCandidates, toView } from "./domain";
import { notifyItemCreated } from "./reminders";

export const itemRoutes = new Hono<AppEnv>();

const ITEM_SELECT = "SELECT id, title, note, amount_cents, installments, first_due_on, event_id, created_at FROM dues_items";

/** Titles and start of the events charges were made from */
async function eventsOf(db: D1Database, ids: number[]): Promise<Map<number, { id: number; title: string; startsAt: string }>> {
  if (!ids.length) return new Map();
  const events = await all<EventRow>(db, `${EVENT_SELECT} WHERE e.id IN (SELECT value FROM json_each(?))`, list(ids));
  const teams = await all<{ event_id: number; id: number; name: string }>(
    db,
    "SELECT et.event_id, t.id, t.name FROM event_teams et JOIN teams t ON t.id = et.team_id WHERE et.event_id IN (SELECT value FROM json_each(?))",
    list(ids),
  );
  return new Map(
    events.map((e) => [
      e.id,
      {
        id: e.id,
        title: eventTitle(
          e,
          teams.filter((tm) => tm.event_id === e.id),
        ),
        startsAt: e.starts_at,
      },
    ]),
  );
}

function countsOf(charges: Pick<ChargeRow, "person_id" | "status" | "due_on" | "amount_cents">[], today: string): ItemCounts {
  const c: ItemCounts = { persons: new Set(charges.map((ch) => ch.person_id)).size, paid: 0, reported: 0, open: 0, late: 0, waived: 0, collectedCents: 0, expectedCents: 0 };
  for (const ch of charges) {
    if (ch.status === "paid") c.paid++;
    else if (ch.status === "reported") c.reported++;
    else if (ch.status === "waived") c.waived++;
    else if (ch.due_on < today) c.late++;
    else c.open++;
    if (ch.status === "paid") c.collectedCents += ch.amount_cents;
    if (ch.status !== "waived") c.expectedCents += ch.amount_cents;
  }
  return c;
}

function summaryOf(item: ItemRow, charges: Pick<ChargeRow, "person_id" | "status" | "due_on" | "amount_cents">[], events: Map<number, ItemSummary["event"]>, today: string): ItemSummary {
  return {
    id: item.id,
    title: item.title,
    note: item.note,
    amountCents: item.amount_cents,
    installments: item.installments,
    firstDueOn: item.first_due_on,
    event: item.event_id ? (events.get(item.event_id) ?? null) : null,
    createdAt: item.created_at,
    counts: countsOf(charges, today),
  };
}

/** Every one-off charge, newest first, with how far it is paid. */
itemRoutes.get("/dues/admin/items", async (c) => {
  requireAdmin(requireActor(c));
  const settings = await loadSettings(c.env.DB);
  const items = await all<ItemRow>(c.env.DB, `${ITEM_SELECT} ORDER BY created_at DESC, id DESC`);
  const charges = await all<Pick<ChargeRow, "person_id" | "status" | "due_on" | "amount_cents"> & { item_id: number }>(
    c.env.DB,
    "SELECT item_id, person_id, status, due_on, amount_cents FROM dues_item_charges",
  );
  const events = await eventsOf(c.env.DB, items.flatMap((i) => (i.event_id ? [i.event_id] : [])));
  const today = todayLocal();
  return c.json({ ready: !!settings, items: items.map((i) => summaryOf(i, charges.filter((ch) => ch.item_id === i.id), events, today)) });
});

/** Everyone an admin can charge, with the teams they play in, and the teams (not groups) to pick whole. */
itemRoutes.get("/dues/admin/payers", async (c) => {
  requireAdmin(requireActor(c));
  const rows = await payerCandidates(c.env.DB);
  const people: PayerCandidate[] = rows.map((r) => ({
    person: { id: r.id, firstName: r.first_name, lastName: r.last_name },
    playerTeamIds: (JSON.parse(r.player_team_ids) as (number | null)[]).filter((id): id is number => id != null),
    teams: JSON.parse(r.teams) as string[],
  }));
  const teams = await all<TeamRef>(c.env.DB, "SELECT id, name FROM teams WHERE kind = 'team' ORDER BY name");
  const body: PayerChoice = { teams, people };
  return c.json(body);
});

/**
 * The people taking part in an event, proposed as payers of a charge made from it: who said yes, and at games the
 * players taking part who have not declined (as for "cleared to play"). The admin can change the list before charging.
 */
itemRoutes.get("/dues/admin/events/:eventId/payers", async (c) => {
  requireAdmin(requireActor(c));
  const event = await first<EventRow>(c.env.DB, `${EVENT_SELECT} WHERE e.id = ?`, intParam(c, "eventId"));
  if (!event) throw notFound();
  const ctx = await loadEventContext(c.env.DB, [event]);
  const teams = (ctx.eventTeams.get(event.id) ?? []).map((id) => ctx.teams.get(id)!).filter(Boolean);
  const taking = (ctx.participants.get(event.id) ?? []).filter((p) => p.status === "yes" || (!p.optional && p.status === "open"));
  const body: EventPayers = { title: eventTitle(event, teams), startsAt: event.starts_at, personIds: [...new Set(taking.map((p) => p.person.id))] };
  return c.json(body);
});

const itemSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    note: z.string().trim().max(500).nullable().optional(),
    amountCents: z.number().int().min(MIN_INSTALLMENT_CENTS).max(100_000_000),
    installments: z.number().int().min(1).max(MAX_INSTALLMENTS),
    firstDueOn: z.string().regex(DATE),
    eventId: z.number().int().positive().nullable().optional(),
    personIds: z.array(z.number().int().positive()).min(1).max(2000),
  })
  .refine((v) => v.amountCents >= v.installments * MIN_INSTALLMENT_CENTS, { error: () => t`Each installment must be at least R$ 1.` });

/** A new one-off charge: every installment for every person picked, who are told with the Pix code. */
itemRoutes.post("/dues/admin/items", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const input = parse(itemSchema, await readJson(c.req.raw));
  const settings = await loadSettings(c.env.DB);
  if (!settings) throw conflict(t`Set up the Pix key first, under Membership fees.`, "dues_not_set_up");
  const payers = await payerCandidates(c.env.DB, input.personIds);
  if (payers.length !== new Set(input.personIds).size) throw badRequest(t`Someone picked is no longer in the club.`, "unknown_person");
  if (input.eventId && !(await first(c.env.DB, "SELECT id FROM events WHERE id = ?", input.eventId))) throw notFound();
  const item = await first<ItemRow>(
    c.env.DB,
    `INSERT INTO dues_items (title, note, amount_cents, installments, first_due_on, event_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING id, title, note, amount_cents, installments, first_due_on, event_id, created_at`,
    input.title,
    input.note || null,
    input.amountCents,
    input.installments,
    input.firstDueOn,
    input.eventId ?? null,
    actor.personId,
  );
  const created = await chargeItem(c.env.DB, item!, input.personIds);
  await audit(c.env.DB, actor, "dues.item", { detail: { item: item!.id, title: item!.title, count: created.length } });
  await notifyItemCreated(c.env, item!, created, settings);
  return c.json({ id: item!.id, charged: created.length });
});

const loadItem = async (db: D1Database, id: number) => {
  const item = await first<ItemRow>(db, `${ITEM_SELECT} WHERE id = ?`, id);
  if (!item) throw notFound();
  return item;
};

/** A charge for admins: each person with their installments and status. */
itemRoutes.get("/dues/admin/items/:id", async (c) => {
  requireAdmin(requireActor(c));
  const item = await loadItem(c.env.DB, intParam(c, "id"));
  const settings = await loadSettings(c.env.DB);
  const charges = await all<ChargeRow>(c.env.DB, `${ITEM_CHARGE_SELECT} WHERE c.item_id = ? ORDER BY p.first_name, p.last_name, c.installment`, item.id);
  const personIds = [...new Set(charges.map((ch) => ch.person_id))];
  const teams = new Map((await payerCandidates(c.env.DB, personIds)).map((r) => [r.id, JSON.parse(r.teams) as string[]]));
  const today = todayLocal();
  const rows: ItemAdminRow[] = personIds.map((id) => {
    const own = charges.filter((ch) => ch.person_id === id);
    const person: PersonRef = { id, firstName: own[0]!.first_name, lastName: own[0]!.last_name };
    // The Pix code is the payer's business; admins see status and reference
    return { person, teams: teams.get(id) ?? [], charges: own.map((ch) => ({ ...toView(ch, settings, today), pix: null })) };
  });
  const events = await eventsOf(c.env.DB, item.event_id ? [item.event_id] : []);
  const body: ItemAdminView = { item: summaryOf(item, charges, events, today), rows };
  return c.json(body);
});

/** Title and note can change; amount, installments and due dates are fixed once people are charged. */
itemRoutes.put("/dues/admin/items/:id", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const item = await loadItem(c.env.DB, intParam(c, "id"));
  const input = parse(z.object({ title: z.string().trim().min(1).max(80), note: z.string().trim().max(500).nullable().optional() }), await readJson(c.req.raw));
  await run(c.env.DB, "UPDATE dues_items SET title = ?, note = ? WHERE id = ?", input.title, input.note || null, item.id);
  return c.json({ ok: true });
});

/** Deleting a charge removes it for everyone; not once someone has paid or reported paying (the records stay). */
itemRoutes.delete("/dues/admin/items/:id", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const item = await loadItem(c.env.DB, intParam(c, "id"));
  const paid = await first<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM dues_item_charges WHERE item_id = ? AND status IN ('paid', 'reported')", item.id);
  if (paid?.n) throw conflict(t`Someone has already paid. Waive the open installments instead.`, "item_has_payments");
  await run(c.env.DB, "DELETE FROM dues_items WHERE id = ?", item.id);
  await audit(c.env.DB, actor, "dues.item_delete", { detail: { item: item.id, title: item.title } });
  return c.json({ ok: true });
});

/** More people for a charge: they get every installment with the same due dates, and are told. */
itemRoutes.post("/dues/admin/items/:id/persons", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const item = await loadItem(c.env.DB, intParam(c, "id"));
  const { personIds } = parse(z.object({ personIds: z.array(z.number().int().positive()).min(1).max(2000) }), await readJson(c.req.raw));
  const payers = await payerCandidates(c.env.DB, personIds);
  if (payers.length !== new Set(personIds).size) throw badRequest(t`Someone picked is no longer in the club.`, "unknown_person");
  const created = await chargeItem(c.env.DB, item, personIds);
  if (created.length) {
    await audit(c.env.DB, actor, "dues.item_persons", { detail: { item: item.id, title: item.title, count: created.length } });
    await notifyItemCreated(c.env, item, created, await loadSettings(c.env.DB));
  }
  return c.json({ charged: created.length });
});

/**
 * Someone no longer pays this charge: their open installments go. What they paid, reported or had waived stays, so the
 * records match the club's account.
 */
itemRoutes.delete("/dues/admin/items/:id/persons/:personId", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const item = await loadItem(c.env.DB, intParam(c, "id"));
  const personId = intParam(c, "personId");
  const res = await run(c.env.DB, "DELETE FROM dues_item_charges WHERE item_id = ? AND person_id = ? AND status = 'open'", item.id, personId);
  if (res.meta.changes) await audit(c.env.DB, actor, "dues.item_remove", { personId, detail: { item: item.id, title: item.title } });
  return c.json({ removed: res.meta.changes });
});

/** Every membership fee and one-off charge as one CSV, for the treasurer's records (also of people who left). */
itemRoutes.get("/dues/admin/export", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const fees = await all<ChargeRow & { settled_by_name: string | null }>(
    c.env.DB,
    `${CHARGE_SELECT.replace("c.settled_at FROM", "c.settled_at, trim(s.first_name || ' ' || coalesce(s.last_name, '')) AS settled_by_name FROM")}
       LEFT JOIN persons s ON s.id = c.settled_by`,
  );
  const items = await all<ChargeRow & { settled_by_name: string | null }>(
    c.env.DB,
    `${ITEM_CHARGE_SELECT.replace("c.last_reminded_on", "c.last_reminded_on, trim(s.first_name || ' ' || coalesce(s.last_name, '')) AS settled_by_name")}
       LEFT JOIN persons s ON s.id = c.settled_by`,
  );
  const today = todayLocal();
  const status = (r: ChargeRow) =>
    r.status === "paid" ? t`paid` : r.status === "waived" ? t`waived` : r.status === "reported" ? t`reported as paid` : r.due_on < today ? t`late` : t`open`;
  const cell = (s: string) => (/[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const name = (r: ChargeRow) => [r.first_name, r.last_name].filter(Boolean).join(" ");
  const all_ = [...fees.map((r) => ({ r, kind: t`Membership fee`, what: r.period ?? "", part: "" })), ...items.map((r) => ({ r, kind: t`One-off charge`, what: r.title ?? "", part: `${r.installment}/${r.installments}` }))];
  all_.sort((a, b) => a.r.due_on.localeCompare(b.r.due_on) || name(a.r).localeCompare(name(b.r)));
  const lines = [[t`Name`, t`Kind`, t`What`, t`Installment`, t`Amount (R$)`, t`Due`, t`Reference`, t`Status`, t`Reported on`, t`Settled on`, t`Settled by`].join(",")];
  for (const { r, kind, what, part } of all_) {
    lines.push(
      [name(r), kind, what, part, (r.amount_cents / 100).toFixed(2), r.due_on, r.reference, status(r), r.reported_at?.slice(0, 10) ?? "", r.settled_at?.slice(0, 10) ?? "", r.settled_by_name ?? ""]
        .map(cell)
        .join(","),
    );
  }
  await audit(c.env.DB, actor, "dues.export_all", {});
  return new Response(`﻿${lines.join("\r\n")}\r\n`, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="pagamentos-${today}.csv"`, "Cache-Control": "no-store" },
  });
});
