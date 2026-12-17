// Names for files people download. ASCII only: Chromium drops a download name with other characters and saves the file
// as "download".

const SPELLED: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", Ä: "Ae", Ö: "Oe", Ü: "Ue", ß: "ss" };

/** Printable ASCII only: umlauts spelled out, accents dropped, characters file systems refuse replaced. */
export function asciiName(s: string): string {
  return s
    .replace(/[äöüÄÖÜß]/g, (c) => SPELLED[c]!)
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
