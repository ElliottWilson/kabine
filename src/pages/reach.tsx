// "How the club reaches you": push on this device, an e-mail address and the channels of modules (WhatsApp), in one
// place. Shown after the registration form when joining (`?entrada=1`, then on into the app) and under First steps.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "preact/hooks";
import { useLocation } from "preact-iso";
import { markPushAsked } from "../howto";
import { useActiveModules } from "../modules";
import { invalidate, useQuery } from "../store";
import { Button, ErrorBox, Spinner, TopBar, useDocumentTitle } from "../ui";
import { EmailSection, MailAlsoSwitch, PushCard, type Security } from "./profile";

export function ReachPage() {
  useDocumentTitle(t`How the club reaches you`);
  const { route } = useLocation();
  const joining = new URLSearchParams(location.search).has("entrada");
  const security = useQuery<Security>("/me/security");
  const channels = useActiveModules().flatMap((m) => (m.channel ? [m.channel] : []));
  // This page asks for push itself: no prompt on top of it
  useEffect(() => markPushAsked(), []);
  return (
    <main class="page">
      <TopBar title={t`How the club reaches you`} back={joining ? undefined : "/profil"} />
      <div class="content stack">
        <p>
          <Trans>Choose at least one way, so you hear in time about changes, reminders to respond and squads. You can change it later in your profile.</Trans>
        </p>
        <PushCard />
        {security.error ? <ErrorBox error={security.error} onRetry={security.reload} /> : null}
        {!security.data && !security.error ? <Spinner /> : null}
        {security.data ? (
          <>
            <EmailSection
              data={security.data}
              reload={async () => {
                await security.reload();
                // A newly confirmed address unlocks "Also by e-mail"
                invalidate("/me/notifications/mail");
              }}
              title={t`E-mail`}
              hint={t`Without notifications on a device, reminders to respond and squads come by e-mail. You can sign in with it too.`}
            />
            <MailAlsoSwitch confirmHere />
          </>
        ) : null}
        {channels.map((c) => (
          <c.setup key={c.name()} />
        ))}
        {joining ? (
          <Button variant="primary" size="lg" block onClick={() => route("/", true)}>
            <Trans>Continue</Trans>
          </Button>
        ) : null}
      </div>
    </main>
  );
}
