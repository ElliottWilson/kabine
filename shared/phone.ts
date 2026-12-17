// Phone numbers as people type them, in one form: for sending (E.164) and for lists people read. Worker and app.

/** Calling codes of the countries clubs run in, for numbers typed without one. */
const CALLING_CODES: Record<string, string> = { BR: "55", PT: "351", DE: "49", AT: "43", CH: "41", GB: "44", IE: "353", US: "1", ES: "34", FR: "33", IT: "39", NL: "31" };
export const callingCode = (country: string): string | null => CALLING_CODES[country] ?? null;

/** +55 21 99999-9999 or (21) 99999-9999 → +5521999999999; null if it cannot be a number. */
export function normalizeNumber(input: string, countryCode: string | null): string | null {
  let s = input.replace(/[\s()/.-]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (!s.startsWith("+")) {
    if (!countryCode) return null;
    const digits = s.replace(/^0+/, "");
    // Brazil: 12 or 13 digits starting with 55 already carry the calling code (a number with area code has 10 or 11)
    s = countryCode === "55" && /^55\d{10,11}$/.test(digits) ? `+${digits}` : `+${countryCode}${digits}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

/**
 * The number the way lists show it: "+55 21 99999-9999" for Brazil, "+4915112345678" elsewhere. null if it is none:
 * in Brazil an area code and a mobile number with its 9 in front, or a landline, are needed.
 */
export function formatPhone(input: string, country: string): string | null {
  const number = normalizeNumber(input, callingCode(country));
  if (!number?.startsWith("+55")) return number;
  const m = /^\+55([1-9]{2})(9\d{4}|[2-5]\d{3})(\d{4})$/.exec(number);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : null;
}
