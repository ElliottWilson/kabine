// Pix "copia e cola" and QR code (BR Code, EMV MPM) without a bank integration: a static code with the club's Pix key,
// the amount and a reference (txid). Every Brazilian bank app reads it; the app cannot see whether it was paid.
// Format: Banco Central do Brasil, "Manual de Padrões para Iniciação do Pix" (BR Code).

/** One EMV field: id, two-digit length, value. */
function field(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

/** CRC16-CCITT (polynomial 0x1021, start 0xFFFF) over the whole code including "6304", four hex digits. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Letters without accents, as banks print names and cities ("São Paulo" → "Sao Paulo"). */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .trim();
}

export interface PixInput {
  /** The Pix key: e-mail, CPF/CNPJ, phone (+55…) or random key */
  key: string;
  /** Recipient name, at most 25 characters */
  name: string;
  /** Recipient city, at most 15 characters */
  city: string;
  /** Amount in centavos; without one the payer types it in */
  amountCents?: number;
  /** Reference shown to the club in the bank statement: letters and digits, at most 25; "***" for none */
  txid?: string;
}

/** The "copia e cola" text, also the content of the QR code. */
export function pixPayload(input: PixInput): string {
  const account = field("00", "br.gov.bcb.pix") + field("01", input.key.trim());
  const txid = (input.txid ?? "***").replace(/[^A-Za-z0-9*]/g, "").slice(0, 25) || "***";
  const body =
    field("00", "01") +
    field("26", account) +
    field("52", "0000") +
    field("53", "986") +
    (input.amountCents ? field("54", (input.amountCents / 100).toFixed(2)) : "") +
    field("58", "BR") +
    field("59", plain(input.name).slice(0, 25)) +
    field("60", plain(input.city).slice(0, 15)) +
    field("62", field("05", txid)) +
    "6304";
  return body + crc16(body);
}

/** A Pix key as a bank accepts it: e-mail, CPF (11 digits), CNPJ (14), phone (+55 and 10 or 11 digits) or random key. */
export function isPixKey(key: string): boolean {
  const k = key.trim();
  return (
    // Only what an address can contain: a stray ";" or "," makes the bank say the key does not exist
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(k) ||
    /^\d{11}$|^\d{14}$/.test(k) ||
    /^\+55\d{10,11}$/.test(k) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k)
  );
}
