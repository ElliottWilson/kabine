// The fee plans: each member's plan (dues_members), and as the worker hook feePlans what a registration form offers,
// shows and sets. The plan here is the only one; a form never keeps a second one.
import { t } from "@lingui/core/macro";
import { intlTag } from "../../../shared/dates";
import { currentLocale } from "../../../worker/i18n";
import { all, list, stmt } from "../../../worker/lib/db";
import { utcIso } from "../../../worker/lib/time";
import type { WorkerModule } from "../../../worker/module-api";
import { PAYING_PLANS, type Plan } from "../types";
import { loadSettings } from "./domain";

/** "R$ 1.000", "R$ 91,67": without centavos where there are none */
function price(cents: number): string {
  const digits = cents % 100 ? 2 : 0;
  return new Intl.NumberFormat(intlTag(currentLocale()), { style: "currency", currency: "BRL", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(cents / 100);
}

function labelOf(plan: Plan, cents: number | null): string {
  const name = { monthly: t`Monthly fee`, quarterly: t`Quarterly fee`, yearly: t`Yearly fee`, exempt: t`Exempt` }[plan];
  return cents ? `${name} (${price(cents)})` : name;
}

/** Sets a member's plan; amountCents null: the club's price. */
export function setPlanStmt(db: D1Database, personId: number, plan: Plan, amountCents: number | null, by: number): D1PreparedStatement {
  return stmt(
    db,
    `INSERT INTO dues_members (person_id, plan, amount_cents, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (person_id) DO UPDATE SET plan = excluded.plan, amount_cents = excluded.amount_cents, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    personId,
    plan,
    amountCents,
    utcIso(),
    by,
  );
}

export const feePlans: NonNullable<WorkerModule["feePlans"]> = {
  async options(db) {
    const settings = await loadSettings(db);
    return settings ? PAYING_PLANS.map((plan) => ({ plan, label: labelOf(plan, settings.prices[plan]) })) : [];
  },
  async current(db, personIds) {
    const [settings, rows] = await Promise.all([
      loadSettings(db),
      all<{ person_id: number; plan: Plan; amount_cents: number | null }>(
        db,
        "SELECT person_id, plan, amount_cents FROM dues_members WHERE ?1 IS NULL OR person_id IN (SELECT value FROM json_each(?1))",
        personIds ? list(personIds) : null,
      ),
    ]);
    return new Map(
      rows.map((r) => {
        const cents = r.plan === "exempt" ? null : (r.amount_cents ?? settings?.prices[r.plan] ?? null);
        return [r.person_id, { plan: r.plan, label: labelOf(r.plan, cents), fixed: r.plan === "exempt" }];
      }),
    );
  },
  choose(db, personId, plan, by) {
    const chosen = PAYING_PLANS.find((p) => p === plan);
    if (chosen) return [setPlanStmt(db, personId, chosen, null, by)];
    return plan === null ? [stmt(db, "DELETE FROM dues_members WHERE person_id = ? AND plan <> 'exempt'", personId)] : [];
  },
};
