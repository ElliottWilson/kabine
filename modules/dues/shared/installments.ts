// Installments of a one-off charge (kit, a game, transport): the amount split evenly, a month apart.

/** "YYYY-MM-DD" */
export const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Each installment is at least this much (R$ 1), so a split never gives an installment of nothing. */
export const MIN_INSTALLMENT_CENTS = 100;
export const MAX_INSTALLMENTS = 12;

export interface Installment {
  installment: number;
  amountCents: number;
  dueOn: string;
}

/** The same day `months` later; a day the month does not have becomes its last day (31 January + 1 → 28 February). */
export function addMonthsClamped(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  const day = Math.min(d, lastDay.getUTCDate());
  return `${lastDay.getUTCFullYear()}-${String(lastDay.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** The amount split into `count` installments, the remainder on the first, due a month apart from `firstDueOn`. */
export function installmentsOf(amountCents: number, count: number, firstDueOn: string): Installment[] {
  const base = Math.floor(amountCents / count);
  return Array.from({ length: count }, (_, i) => ({
    installment: i + 1,
    amountCents: i === 0 ? amountCents - base * (count - 1) : base,
    dueOn: addMonthsClamped(firstDueOn, i),
  }));
}
