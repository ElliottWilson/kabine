// Club setting "Everyone can be reached": whoever has no way to be reached yet (push, e-mail, a module's channel) sets
// one up before anything else. What counts as a way is decided on the server (worker/domain/reach.ts).
import { useEffect } from "preact/hooks";
import { useLocation } from "preact-iso";
import { useClub } from "./club";
import { pushSupported } from "./push";
import { useMe } from "./session";
import { useQuery } from "./store";

export const REACH_PATH = "/me/reach";
export const REACH_PAGE = "/profil/erreichbarkeit";

/** Pages that stay reachable while something must come first: forms, help, profile, legal, admin, links from e-mails. */
export const FREE_PATHS = ["/formulare", "/hilfe", "/profil", "/datenschutz", "/impressum", "/verwaltung", "/einladung", "/einrichtung", "/email"];
export const isFreePath = (path: string) => FREE_PATHS.some((p) => path.startsWith(p));

/** Is the person still missing a way to be reached, and could set one up here? undefined while loading. */
export function useReachMissing(): boolean | undefined {
  const me = useMe();
  const { notificationsRequired } = useClub();
  // Not while an admin looks at the app as someone else
  const ask = notificationsRequired && !me.viewAs;
  const { data } = useQuery<{ missing: boolean; canSetUp: boolean }>(ask ? REACH_PATH : null);
  if (!ask) return false;
  if (!data) return undefined;
  // Only push, and this device cannot: nobody is locked out over something they cannot change
  const pushPossible = !!me.vapidPublicKey && pushSupported() && Notification.permission !== "denied";
  return data.missing && (data.canSetUp || pushPossible);
}

/** In the app shell: leads to "How the club reaches you" until there is a way. */
export function ReachRedirect() {
  const missing = useReachMissing();
  const { path, route } = useLocation();
  useEffect(() => {
    if (missing && !isFreePath(path)) route(`${REACH_PAGE}?entrada=1`, true);
  }, [missing, path]);
  return null;
}
