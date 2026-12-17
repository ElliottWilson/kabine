// "How the club reaches you": the same as Profile → Notifications (push, e-mail, WhatsApp, then the topics) with an
// introduction. Shown after the registration form when joining (`?entrada=1`, then on into the app) and under First steps.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "preact/hooks";
import { useLocation } from "preact-iso";
import { useClub } from "../club";
import { markPushAsked } from "../howto";
import { useReachMissing } from "../reach-redirect";
import { Button, Notice, TopBar, useDocumentTitle } from "../ui";
import { NotificationSettingsBody } from "./profile";

export function ReachPage() {
  useDocumentTitle(t`How the club reaches you`);
  const { route } = useLocation();
  const joining = new URLSearchParams(location.search).has("entrada");
  const { notificationsRequired } = useClub();
  const missing = useReachMissing();
  // This page asks for push itself: no prompt on top of it
  useEffect(() => markPushAsked(), []);
  return (
    <main class="page">
      <TopBar title={t`How the club reaches you`} back={joining ? undefined : "/profil"} />
      <div class="content stack">
        <p>
          <Trans>Choose at least one way, so you hear in time about changes, reminders to respond and squads. You can change it later in your profile.</Trans>
        </p>
        {missing ? (
          <Notice kind="warn" icon="bell">
            <Trans>The club cannot reach you yet. Please switch on at least one of these, then you can go on.</Trans>
          </Notice>
        ) : null}
        <NotificationSettingsBody />
        {joining ? (
          <Button variant="primary" size="lg" block disabled={notificationsRequired && missing !== false} onClick={() => route("/", true)}>
            <Trans>Continue</Trans>
          </Button>
        ) : null}
      </div>
    </main>
  );
}
