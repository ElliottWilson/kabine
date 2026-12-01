import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "forms",
  kind: "feature",
  // New modules start as beta: switched off until a club turns them on, marked "Beta" in the settings
  status: "beta",
  defaultOn: false,
  // Every API route of the module must match one of these (test/modules-contract.test.ts)
  paths: [/^\/api\/forms\//],
  label: () => t`Registration forms`,
  description: () =>
    t`Admins build forms that players fill in, for example registration details and the documents a federation asks for. Answers needed to play show whether someone is cleared to play.`,
  privacy: () => ({
    stores: t`The answers and documents people give in a form (for example ID number, date of birth, health insurance, injuries, medical certificate).`,
    visibleTo: t`The person, their parents and the admins. Coaches only see whether someone is cleared to play, not the answers.`,
    deleted: t`When the person leaves the club, when the person removes a document, or when an admin deletes the form.`,
  }),
  notificationTopics: [{ id: "forms", label: () => t`Forms (to fill in, missing documents before games)` }],
});
