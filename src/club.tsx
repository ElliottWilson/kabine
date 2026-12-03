// Club profile (name, colours, logo) for the whole app. Loaded once at start, cached on the
// device so the first paint and offline use show the right club.
import { Trans } from "@lingui/react/macro";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { accentInk, type ClubProfile, clubAbbr, DEFAULT_CLUB, DEFAULT_MODULES, type ModuleId, moduleOn } from "../shared/club";
import { venueOf, type VenueKind } from "../shared/sports";

const CACHE_KEY = "kabine-club";

function readCached(): ClubProfile | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<ClubProfile>;
    return { ...DEFAULT_CLUB, ...stored, modules: { ...DEFAULT_MODULES, ...stored.modules } };
  } catch {
    return null;
  }
}

const cached = typeof localStorage !== "undefined" ? readCached() : null;
let current: ClubProfile = cached ?? DEFAULT_CLUB;

/** Profile from the last visit, if any (language before the first request). */
export function cachedClub(): ClubProfile | null {
  return cached;
}
const listeners = new Set<() => void>();

/** Club colours as CSS variables and browser theme colour. */
function apply(club: ClubProfile) {
  if (typeof document === "undefined") return;
  const root = document.documentElement.style;
  root.setProperty("--black", club.colors.primary);
  root.setProperty("--yellow", club.colors.accent);
  const ink = accentInk(club.colors);
  root.setProperty("--on-yellow", ink.onAccent);
  root.setProperty("--yellow-on-dark", ink.accentOnDark);
  // Secondary text on the accent (chat times): the stylesheet's grey unless the text turned white or black
  if (ink.onAccent === "#ffffff") root.setProperty("--on-yellow-2", "rgba(255, 255, 255, 0.8)");
  else root.removeProperty("--on-yellow-2");
  // Staging and demo banner: caution tape in yellow when the accent cannot carry the primary colour's text
  if (ink.onAccent !== club.colors.primary) root.setProperty("--tape", "#ffd400");
  else root.removeProperty("--tape");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", club.colors.primary);
}

apply(current);

/** The profile came from the server in this visit (not only from the device's cache). */
let fresh = false;

/** Decisions that must not rest on an old cached profile (e.g. opening the setup wizard) wait for this. */
export function clubIsFresh(): boolean {
  return fresh;
}

export function setClub(club: ClubProfile) {
  current = club;
  fresh = true;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(club));
  } catch {
    // private mode: only for this visit
  }
  apply(club);
  for (const l of listeners) l();
}

export async function loadClub(): Promise<void> {
  try {
    const res = await fetch("/api/club", { credentials: "same-origin" });
    if (res.ok) setClub((await res.json()) as ClubProfile);
  } catch {
    // offline: keep the cached profile
  }
}

/** Current club profile, re-renders when it changes. */
export function useClub(): ClubProfile {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return current;
}

/** Club abbreviation outside components ("SVM"), e.g. for a button of a module on home. */
export function clubShort(): string {
  return clubAbbr(current);
}

/** Short club name outside components (document title, share texts). */
export function clubName(): string {
  return current.shortName;
}

/** Does the club use the team chat (Administration → Club)? Outside components (share texts). */
export function clubHasChat(): boolean {
  return current.chat;
}

export function clubLogoUrl(club: ClubProfile = current): string | null {
  return club.logoVersion ? `/api/club/logo?v=${club.logoVersion}` : null;
}

/** Club logo or, without one, the initials on the accent colour. */
export function ClubMark({ class: cls = "logo-mark" }: { class?: string }) {
  const club = useClub();
  const logo = clubLogoUrl(club);
  return (
    <div class={cls} aria-hidden="true">
      {logo ? <img src={logo} alt="" /> : clubAbbr(club)}
    </div>
  );
}

/** IANA time zone of the club, for dates and "now". */
export function clubTimeZone(): string {
  return current.timeZone;
}

/** Where the club's sport is played: hall, pitch or neutral (texts choose their wording with select). */
export function useVenue(): VenueKind {
  return venueOf(useClub().sport);
}

/** Is a module of the club on? Re-renders when the profile changes. */
export function useModule(id: ModuleId): boolean {
  return moduleOn(useClub(), id);
}

/**
 * The club's legal notice and privacy policy, under every screen (the club is the provider of its installation).
 * Nothing while an admin has not entered them; administration shows a warning then.
 */
export function LegalLinks({ class: cls = "footer-links", children }: { class?: string; children?: ComponentChildren }) {
  const club = useClub();
  if (!club.legalNoticeUrl && !club.privacyUrl && !children) return null;
  return (
    <footer class={cls}>
      {/* A new tab: the club's pages may sit on the app's own address (e.g. /legal/…), which the app's router would catch */}
      {club.legalNoticeUrl ? (
        <a href={club.legalNoticeUrl} target="_blank" rel="noopener">
          <Trans>Legal notice</Trans>
        </a>
      ) : null}
      {club.privacyUrl ? (
        <a href={club.privacyUrl} target="_blank" rel="noopener">
          <Trans>Privacy policy</Trans>
        </a>
      ) : null}
      {children}
    </footer>
  );
}
