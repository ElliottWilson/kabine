// Worker part of the membership fees module. Hooks: worker/module-api.ts, guide: docs/dev/modules.md.
import { stmt } from "../../../worker/lib/db";
import { defineWorkerModule } from "../../../worker/module-api";
import manifest from "../module";
import { duesDaily } from "./reminders";
import { routes } from "./routes";

export default defineWorkerModule({
  manifest,
  routes,
  // Once a day: the month's charges and the reminders until paid
  cron: duesDaily,
  // Leaving: no plan and no charges still to pay; paid and waived ones stay with the person until it is deleted
  personLeaves: (db, personId) => [
    stmt(db, "DELETE FROM dues_members WHERE person_id = ?", personId),
    stmt(db, "DELETE FROM dues_charges WHERE person_id = ? AND status IN ('open', 'reported')", personId),
  ],
  exportTables: ["dues_members", "dues_charges"],
});
