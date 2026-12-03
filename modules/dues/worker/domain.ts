// Membership fees: the club's settings, who pays which plan, and the charges per period.
import { first, list, all, run } from "../../../worker/lib/db";
import { ownClubAbbr } from "../../../worker/domain/club";
import { todayLocal } from "../../../worker/lib/time";
import type { PersonRef } from "../../../shared/types";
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

export interface ChargeRow {
  id: number;
  person_id: number;
  first_name: string;
  last_name: string | null;
  period: string;
  plan: Exclude<Plan, "exempt">;
  amount_cents: number;
  due_on: string;
  reference: string;
  status: ChargeStatus;
  reported_at: string | null;
  settled_at: string | null;
}

export const CHARGE_SELECT = `SELECT c.id, c.person_id, p.first_name, p.last_name, c.period, c.plan, c.amount_cents, c.due_on, c.reference,
  c.status, c.reported_at, c.settled_at FROM dues_charges c JOIN persons p ON p.id = c.person_id`;

export function toView(r: ChargeRow, settings: DuesSettings | null, today = todayLocal()): ChargeView {
  const payable = r.status === "open" || r.status === "reported";
  return {
    id: r.id,
    person: { id: r.person_id, firstName: r.first_name, lastName: r.last_name },
    period: r.period,
    plan: r.plan,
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
