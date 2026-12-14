// Membership fees: the club's settings, who pays which plan, and the charges per period.
import { first, list, all, run, batch } from "../../../worker/lib/db";
import { ownClubAbbr } from "../../../worker/domain/club";
import { todayLocal } from "../../../worker/lib/time";
import type { PersonRef } from "../../../shared/types";
import { installmentsOf } from "../shared/installments";
import { pixPayload } from "../shared/pix";
import { lastMonday, monthsOf, periodChargedIn } from "../shared/periods";
import { type ChargeStatus, type ChargeView, type DuesSettings, PAYING_PLANS, type Plan } from "../types";

const KEY = "dues";

export async function loadSettings(db: D1Database): Promise<DuesSettings | null> {
  const row = await first<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = ?", KEY);
  return row ? (JSON.parse(row.value) as DuesSettings) : null;
}

export async function saveSettings(db: D1Database, settings: DuesSettings): Promise<void> {
  await run(db, "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", KEY, JSON.stringify(settings));
}

/** Members who pay: players of teams (not groups), as for the registration forms. */
export async function members(db: D1Database, personIds?: number[]) {
  return all<{ id: number; first_name: string; last_name: string | null; teams: string }>(
    db,
    `SELECT p.id, p.first_name, p.last_name, json_group_array(t.name) AS teams
       FROM team_memberships tm JOIN persons p ON p.id = tm.person_id JOIN teams t ON t.id = tm.team_id
      WHERE tm.role = 'player' AND p.is_former = 0 AND t.kind = 'team'
        AND (?1 IS NULL OR p.id IN (SELECT value FROM json_each(?1)))
      GROUP BY p.id
      ORDER BY p.first_name, p.last_name`,
    personIds ? list(personIds) : null,
  );
}

export const personRef = (r: { id: number; first_name: string; last_name: string | null }): PersonRef => ({ id: r.id, firstName: r.first_name, lastName: r.last_name });

/** A fee (dues_charges) or, with item_id, an installment of a one-off charge (dues_item_charges). */
export interface ChargeRow {
  id: number;
  person_id: number;
  first_name: string;
  last_name: string | null;
  period: string | null;
  plan: Exclude<Plan, "exempt"> | null;
  amount_cents: number;
  due_on: string;
  reference: string;
  status: ChargeStatus;
  reported_at: string | null;
  settled_at: string | null;
  item_id?: number | null;
  title?: string | null;
  note?: string | null;
  installment?: number | null;
  installments?: number | null;
}

export const CHARGE_SELECT = `SELECT c.id, c.person_id, p.first_name, p.last_name, c.period, c.plan, c.amount_cents, c.due_on, c.reference,
  c.status, c.reported_at, c.settled_at FROM dues_charges c JOIN persons p ON p.id = c.person_id`;

/** Installments of one-off charges, in the shape of CHARGE_SELECT plus the item, and when last reminded. */
export const ITEM_CHARGE_SELECT = `SELECT c.id, c.person_id, p.first_name, p.last_name, NULL AS period, NULL AS plan, c.amount_cents, c.due_on,
  c.reference, c.status, c.reported_at, c.settled_at, c.item_id, i.title, i.note, c.installment, i.installments, c.last_reminded_on
  FROM dues_item_charges c JOIN persons p ON p.id = c.person_id JOIN dues_items i ON i.id = c.item_id`;

/** Where a kind of charge is stored and read */
export const SOURCES = {
  fee: { table: "dues_charges", select: CHARGE_SELECT },
  item: { table: "dues_item_charges", select: ITEM_CHARGE_SELECT },
} as const;
export type ChargeKind = keyof typeof SOURCES;

export function toView(r: ChargeRow, settings: DuesSettings | null, today = todayLocal()): ChargeView {
  const payable = r.status === "open" || r.status === "reported";
  return {
    kind: r.item_id ? "item" : "fee",
    id: r.id,
    person: { id: r.person_id, firstName: r.first_name, lastName: r.last_name },
    period: r.period,
    plan: r.plan,
    item: r.item_id ? { id: r.item_id, title: r.title ?? "", note: r.note ?? null, installment: r.installment ?? 1, installments: r.installments ?? 1 } : null,
    amountCents: r.amount_cents,
    dueOn: r.due_on,
    reference: r.reference,
    status: r.status,
    late: r.status === "open" && r.due_on < today,
    reportedAt: r.reported_at,
    settledAt: r.settled_at,
    pix:
      payable && settings?.pixKey
        ? pixPayload({ key: settings.pixKey, name: settings.name, city: settings.city, amountCents: r.amount_cents, txid: r.reference })
        : null,
  };
}

/** Reference of a charge in the Pix code: club letters, the period and the person, e.g. "CR202701P12". */
export function referenceOf(period: string, personId: number): string {
  const abbr = ownClubAbbr().replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4) || "K";
  return `${abbr}${period.replace(/[^0-9Q]/g, "")}P${personId}`.slice(0, 25);
}

/**
 * Creates the charges due in a month for every member with a paying plan: the month for monthly, the quarter in its
 * first month, the year in January; a month not covered otherwise (joined or switched mid-quarter or mid-year) monthly,
 * until the plan's next period. Nothing twice, and nothing for a month a member's earlier charge already covers (e.g.
 * after switching from yearly to monthly). Returns the persons charged.
 */
/** A charge just created, for telling the member (with its Pix code) */
export interface NewCharge {
  personId: number;
  amountCents: number;
  dueOn: string;
  reference: string;
}

export async function createCharges(db: D1Database, settings: DuesSettings, month: string): Promise<NewCharge[]> {
  const plans = await all<{ person_id: number; plan: Plan; amount_cents: number | null }>(
    db,
    `SELECT d.person_id, d.plan, d.amount_cents FROM dues_members d
      WHERE d.person_id IN (SELECT tm.person_id FROM team_memberships tm JOIN persons p ON p.id = tm.person_id JOIN teams t ON t.id = tm.team_id
                             WHERE tm.role = 'player' AND p.is_former = 0 AND t.kind = 'team')`,
  );
  const existing = await all<{ person_id: number; period: string }>(db, "SELECT person_id, period FROM dues_charges");
  const covered = new Set(existing.flatMap((e) => monthsOf(e.period).map((m) => `${e.person_id}:${m}`)));
  const dueOn = lastMonday(month);
  const created: NewCharge[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const p of plans) {
    if (p.plan === "exempt" || covered.has(`${p.person_id}:${month}`)) continue;
    let plan: Exclude<Plan, "exempt"> = p.plan;
    let period = periodChargedIn(p.plan, month);
    let amountCents = p.amount_cents ?? settings.prices[p.plan];
    if (!period) {
      // Joined or switched in the middle of a quarter or year: monthly until the plan's next period starts
      plan = "monthly";
      period = month;
      amountCents = p.amount_cents ? Math.round(p.amount_cents / (p.plan === "quarterly" ? 3 : 12)) : settings.prices.monthly;
    }
    if (!amountCents) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO dues_charges (person_id, period, plan, amount_cents, due_on, reference) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (person_id, period) DO NOTHING`,
        )
        .bind(p.person_id, period, plan, amountCents, dueOn, referenceOf(period, p.person_id)),
    );
    created.push({ personId: p.person_id, amountCents, dueOn, reference: referenceOf(period, p.person_id) });
  }
  if (statements.length) await db.batch(statements);
  return created;
}

export const isPayingPlan = (plan: Plan): plan is (typeof PAYING_PLANS)[number] => plan !== "exempt";

// One-off charges ----------------------------------------------------------------------------------------------------

/**
 * Reference of an installment of a one-off charge: club letters, X and the item, P and the person, N and the
 * installment, e.g. "CRX7P12N2". A fee's reference never ends in N and digits (referenceOf), so the two never meet.
 */
export function itemReference(itemId: number, personId: number, installment: number): string {
  const abbr = ownClubAbbr().replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4) || "K";
  return `${abbr}X${itemId}P${personId}N${installment}`.slice(0, 25);
}

export interface ItemRow {
  id: number;
  title: string;
  note: string | null;
  amount_cents: number;
  installments: number;
  first_due_on: string;
  event_id: number | null;
  created_at: string;
}

/** An installment just created, for telling the person (with its Pix code) */
export interface NewItemCharge extends NewCharge {
  installment: number;
}

/**
 * Charges each person every installment of an item; people who already have them are skipped. Returns the first
 * installment of each person charged now, to tell them.
 */
export async function chargeItem(db: D1Database, item: ItemRow, personIds: number[]): Promise<NewItemCharge[]> {
  const already = new Set(
    (await all<{ person_id: number }>(db, "SELECT DISTINCT person_id FROM dues_item_charges WHERE item_id = ?", item.id)).map((r) => r.person_id),
  );
  const plan = installmentsOf(item.amount_cents, item.installments, item.first_due_on);
  const statements: D1PreparedStatement[] = [];
  const created: NewItemCharge[] = [];
  for (const personId of [...new Set(personIds)]) {
    if (already.has(personId)) continue;
    for (const i of plan) {
      statements.push(
        db
          .prepare(
            `INSERT INTO dues_item_charges (item_id, person_id, installment, amount_cents, due_on, reference) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (item_id, person_id, installment) DO NOTHING`,
          )
          .bind(item.id, personId, i.installment, i.amountCents, i.dueOn, itemReference(item.id, personId, i.installment)),
      );
    }
    const firstOne = plan[0]!;
    created.push({ personId, installment: 1, amountCents: firstOne.amountCents, dueOn: firstOne.dueOn, reference: itemReference(item.id, personId, 1) });
  }
  // A whole club in twelve installments is thousands of rows: in chunks
  if (statements.length) await batch(db, statements);
  return created;
}

/** Persons who can be charged: active, in at least one team or group (any role). */
export async function payerCandidates(db: D1Database, personIds?: number[]) {
  return all<{ id: number; first_name: string; last_name: string | null; teams: string; player_team_ids: string }>(
    db,
    `SELECT p.id, p.first_name, p.last_name,
            json_group_array(DISTINCT t.name) AS teams,
            json_group_array(DISTINCT CASE WHEN tm.role = 'player' AND t.kind = 'team' THEN t.id END) AS player_team_ids
       FROM team_memberships tm JOIN persons p ON p.id = tm.person_id JOIN teams t ON t.id = tm.team_id
      WHERE p.is_former = 0
        AND (?1 IS NULL OR p.id IN (SELECT value FROM json_each(?1)))
      GROUP BY p.id
      ORDER BY p.first_name, p.last_name`,
    personIds ? list(personIds) : null,
  );
}
