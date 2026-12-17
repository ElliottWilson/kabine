// Worker part of the membership fees module. Hooks: worker/module-api.ts, guide: docs/dev/modules.md.
import { parentsInCharge, scopePersonIds } from "../../../worker/auth/actor";
import { all, stmt } from "../../../worker/lib/db";
import { todayLocal } from "../../../worker/lib/time";
import { defineWorkerModule } from "../../../worker/module-api";
import manifest from "../module";
import type { EventChargesSection } from "../types";
import { type ChargeRow, ITEM_CHARGE_SELECT, toView } from "./domain";
import { feePlans } from "./plans";
import { duesDaily } from "./reminders";
import { routes } from "./routes";

export default defineWorkerModule({
  manifest,
  routes,
  // A registration form can ask for the plan and sets it here
  feePlans,
  // Once a day: the month's charges and the reminders until paid (fees and one-off charges)
  cron: duesDaily,
  // Games and other events (a trip): admins can charge the people taking part; whoever was charged from the event sees
  // it there. Trainings have nothing.
  async eventDetail(db, actor, event) {
    if (event.kind === "training") return null;
    const ids = scopePersonIds(actor).filter((id) => id === actor.personId || parentsInCharge(actor, id));
    const mine = await all<ChargeRow>(
      db,
      `${ITEM_CHARGE_SELECT} WHERE i.event_id = ? AND c.person_id IN (SELECT value FROM json_each(?)) ORDER BY c.due_on, c.installment`,
      event.id,
      JSON.stringify(ids),
    );
    const items = actor.isAdmin
      ? await all<{ id: number; title: string; paid: number; total: number }>(
          db,
          `SELECT i.id, i.title, count(c.id) FILTER (WHERE c.status IN ('paid', 'waived')) AS paid, count(c.id) AS total
             FROM dues_items i LEFT JOIN dues_item_charges c ON c.item_id = i.id
            WHERE i.event_id = ? GROUP BY i.id ORDER BY i.id`,
          event.id,
        )
      : [];
    if (!actor.isAdmin && !mine.length) return null;
    const today = todayLocal();
    const section: EventChargesSection = { canCreate: actor.isAdmin && !actor.readOnly, items, mine: mine.map((r) => ({ ...toView(r, null, today), pix: null })) };
    return section;
  },
  // Leaving: no plan and nothing still to pay; paid and waived ones stay with the person until it is deleted
  personLeaves: (db, personId) => [
    stmt(db, "DELETE FROM dues_members WHERE person_id = ?", personId),
    stmt(db, "DELETE FROM dues_charges WHERE person_id = ? AND status IN ('open', 'reported')", personId),
    stmt(db, "DELETE FROM dues_item_charges WHERE person_id = ? AND status IN ('open', 'reported')", personId),
  ],
  exportTables: ["dues_members", "dues_charges", "dues_items", "dues_item_charges"],
});
