// Periods of the membership fees and their due dates. A month "2027-01", a quarter "2027-Q1" (January to March), a
// year "2027". Everything is due on the last Monday of the month it is charged in: a month in that month, a quarter in
// its first month, a year in January.
import type { Plan } from "../types";

/** "YYYY-MM" */
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The last Monday on or before the month's last day, "YYYY-MM-DD". */
export function lastMonday(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0));
  const back = (last.getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  last.setUTCDate(last.getUTCDate() - back);
  return last.toISOString().slice(0, 10);
}

/** The period of a plan charged in this month, null when the plan charges nothing then (quarters, years). */
export function periodChargedIn(plan: Exclude<Plan, "exempt">, month: string): string | null {
  const [y, m] = month.split("-").map(Number) as [number, number];
  if (plan === "monthly") return month;
  if (plan === "quarterly") return (m - 1) % 3 === 0 ? `${y}-Q${(m - 1) / 3 + 1}` : null;
  return m === 1 ? String(y) : null;
}

/** The months a period covers. */
export function monthsOf(period: string): string[] {
  if (MONTH.test(period)) return [period];
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  const year = q ? Number(q[1]) : Number(period);
  const first = q ? (Number(q[2]) - 1) * 3 + 1 : 1;
  const count = q ? 3 : 12;
  return Array.from({ length: count }, (_, i) => `${year}-${String(first + i).padStart(2, "0")}`);
}

/** The next month, "YYYY-MM". */
export function nextMonth(month: string, by = 1): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
