import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "dues",
  kind: "feature",
  // New modules start as beta: switched off until a club turns them on, marked "Beta" in the settings
  status: "beta",
  defaultOn: false,
  // Every API route of the module must match one of these (test/modules-contract.test.ts)
  paths: [/^\/api\/dues\//],
  label: () => t`Membership fees`,
  description: () =>
    t`Monthly, quarterly or yearly fees paid by Pix: each member gets a Pix code per charge, reports "I have paid", and an admin confirms. No bank connection: the app does not see payments.`,
  // Like reminders to respond: also by e-mail to whoever has no push
  notificationTopics: [{ id: "dues", label: () => t`Membership fees (new charges, reminders, payments)`, mail: true }],
  privacy: () => ({
    stores: t`Each member's plan (monthly, quarterly, yearly or exempt, an own amount if set) and their charges: period, amount, due date, reference, whether reported or confirmed as paid, and by which admin.`,
    visibleTo: t`The member (parents for their children) and the admins. Coaches and teammates see nothing.`,
    deleted: t`Plan and unpaid charges when the person leaves the club; paid charges with the person.`,
  }),
});
