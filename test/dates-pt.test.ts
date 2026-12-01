// Brazilian Portuguese date formats: day before month with slashes, weekday names in lower case.
import { describe, expect, it } from "vitest";
import { fullDateIn, intlTag, isoWeekdayName, isoWeekdayPlural, longDateIn, shortDateIn } from "../shared/dates";
import { matchLocale } from "../shared/i18n";

describe("Datumsformate auf Portugiesisch", () => {
  it("lange, kurze und volle Daten wie in Brasilien", () => {
    // 2 October 2026 is a Friday
    expect(longDateIn("pt", "2026-10-02T19:00")).toBe("sexta-feira, 02/10");
    expect(shortDateIn("pt", "2026-10-02T19:00")).toBe("sex 02/10");
    expect(fullDateIn("pt", "2026-10-02")).toBe("02/10/2026");
  });

  it("Wochentage nach ISO (1 = Montag)", () => {
    expect(isoWeekdayName("pt", 1)).toBe("segunda-feira");
    expect(isoWeekdayName("pt", 7)).toBe("domingo");
    expect(isoWeekdayPlural("pt", 6)).toBe("aos sábados");
  });

  it("pt-BR im Browser ergibt Portugiesisch, Intl formatiert brasilianisch", () => {
    expect(matchLocale("pt-BR,pt;q=0.9,en;q=0.8")).toBe("pt");
    expect(intlTag("pt")).toBe("pt-BR");
  });
});
