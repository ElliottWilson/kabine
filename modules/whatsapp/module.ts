import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "whatsapp",
  kind: "provider",
  // New modules start as beta: switched off until a club turns them on, marked "Beta" in the settings
  status: "beta",
  defaultOn: false,
  // Every API route of the module must match one of these (test/modules-contract.test.ts)
  paths: [/^\/api\/whatsapp\//],
  label: () => t`WhatsApp alerts`,
  description: () =>
    t`Reminders to respond, cancellations and changes, missing documents, and payments with their Pix QR code on WhatsApp, for people who add and confirm their number. Needs the club's own WhatsApp Business number at Meta (costs per message).`,
  privacy: () => ({
    stores: t`The WhatsApp number of people who add one, when they agreed, whether it is confirmed and which alerts they want.`,
    visibleTo: t`The number: nobody in the app, not even admins. Coaches and admins see whether someone gets alerts on WhatsApp (yes or no). Meta (WhatsApp) receives the number and the text of each alert to deliver it, and for payments the picture of the Pix QR code.`,
    deleted: t`When the person removes the number in the profile or leaves the club.`,
  }),
});
