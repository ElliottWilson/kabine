// Links tapped in WhatsApp, Instagram and the like may open in that app's own browser. Nobody is signed in there (it
// shares nothing with Safari, Chrome or the installed app), and passkeys are refused. So the sign-in and invitation
// pages lead out of it: a button, and the way through the menu where the button does nothing.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "preact/hooks";
import { isInAppBrowser as inAppBrowser, outsideHref } from "../shared/in-app-browser";
import { Icon } from "./icons";
import { isStandalone } from "./session";

/** Is the app open inside another app's browser? (shared/in-app-browser.ts) */
export const isInAppBrowser = () => inAppBrowser(navigator.userAgent, isStandalone());

export function LeaveInAppBrowser() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const href = outsideHref(location.href, navigator.userAgent);
  // On the iPhone try it at once; where the app does not let it through, nothing happens and the button stays. Not on
  // Android: a browser that does not know the address would replace this page with an error.
  useEffect(() => {
    if (ios && href) location.href = href;
  }, []);
  return (
    <section class="card card-pad stack-sm" aria-label={t`Open in your browser`}>
      <strong>
        <Trans>Please open this page in your browser</Trans>
      </strong>
      <p class="small">
        <Trans>It opened inside another app, such as WhatsApp. You are not signed in there, and a passkey does not work there.</Trans>
      </p>
      {href ? (
        <a class="btn btn-primary btn-lg btn-block" href={href}>
          <Icon name="share" size={20} />
          {ios ? <Trans>Open in Safari</Trans> : <Trans>Open in the browser</Trans>}
        </a>
      ) : null}
      <p class="small muted">
        {href ? (
          <Trans>If nothing happens, tap the three dots at the top and choose to open it in the browser.</Trans>
        ) : (
          <Trans>Tap the three dots at the top and choose to open it in the browser.</Trans>
        )}{" "}
        {ios ? <Trans>If the app is on your Home Screen, you can also open it from there: you are signed in.</Trans> : null}
      </p>
    </section>
  );
}
