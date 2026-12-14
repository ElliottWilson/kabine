// Short news item on the event overview (MotdBanner in src/howto.tsx) ("message of the day"). It appears until the
// expiry date, and only until it is dismissed on the device. New news item: new id here, its texts in `currentMotd`
// (src/howto.tsx), where they go through Lingui.

export interface Motd {
  id: string;
  /** Last day of display (local date) */
  until: string;
  title: string;
  /** One paragraph, or several */
  text: string | string[];
  /**
   * Button to the matching page of the app, e.g. { href: "/profil", label: "Open profile" }; external opens it in a new
   * tab, for pages outside the app on its own address (e.g. /legal/…), which the app's router would catch.
   */
  link?: { href: string; label: string; external?: boolean };
}

/** Id and last day of the current news item; null: none. Privacy policy update of December 14, 2026. */
export const MOTD: Pick<Motd, "id" | "until"> | null = { id: "privacy-2026-12-14", until: "2027-01-15" };

/** The news item, if it applies today and was not dismissed on this device. */
export function activeMotd<M extends Pick<Motd, "id" | "until">>(motd: M | null, today: string, dismissed: (id: string) => boolean): M | null {
  return motd && today <= motd.until && !dismissed(motd.id) ? motd : null;
}

export const motdStorageKey = (id: string) => `kabine-motd-${id}`;
