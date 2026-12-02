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
    t`Reminders to respond, cancellations and changes, and missing documents on WhatsApp, for people who add and confirm their number. Needs the club's own WhatsApp Business number at Meta (costs per message).`,
  privacy: () => ({
    stores: t`The WhatsApp number of people who add one, when they agreed, whether it is confirmed and which alerts they want.`,
    visibleTo: t`Nobody in the app, not even admins. Meta (WhatsApp) receives the number and the text of each alert to deliver it.`,
    deleted: t`When the person removes the number in the profile or leaves the club.`,
  }),
});
