// Readable text with any club colours: a dark accent next to a dark primary colour gets white text.
import { describe, expect, it } from "vitest";
import { accentInk, contrastRatio, DEFAULT_CLUB } from "../shared/club";

describe("club colours", () => {
  it("contrast ratio as in WCAG", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  });

  it("a bright accent keeps the design: primary on the accent, accent on the primary", () => {
    expect(accentInk(DEFAULT_CLUB.colors)).toEqual({ onAccent: DEFAULT_CLUB.colors.primary, accentOnDark: DEFAULT_CLUB.colors.accent });
  });

  it("navy with deep red: white text on the accent, white instead of the accent on navy", () => {
    const ink = accentInk({ primary: "#002c44", accent: "#790421" });
    expect(ink).toEqual({ onAccent: "#ffffff", accentOnDark: "#ffffff" });
    expect(contrastRatio("#790421", ink.onAccent)).toBeGreaterThan(4.5);
  });

  it("a light accent too close to a light primary gets dark text", () => {
    expect(accentInk({ primary: "#cfd8dc", accent: "#ffe082" }).onAccent).toBe("#121212");
  });
});
