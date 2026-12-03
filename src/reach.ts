// How the club reaches a person (shared/types.ts, Reach): the channel names for coaches and admins.
import { t } from "@lingui/core/macro";
import type { Reach } from "../shared/types";

/** "Push", "E-mail" and the channels of modules (e.g. "WhatsApp") that reach the person */
export function reachNames(r: Reach): string[] {
  return [...(r.push ? [t`Push`] : []), ...(r.email ? [t`E-mail`] : []), ...r.channels];
}

/** "Push · WhatsApp", or "no notifications" */
export function reachLabel(r: Reach): string {
  const names = reachNames(r);
  return names.length ? names.join(" · ") : t`no notifications`;
}

export const reachable = (r: Reach): boolean => r.push || r.email || r.channels.length > 0;
