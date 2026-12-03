// Types of the membership fees module, shared by worker and app.
import type { PersonRef } from "../../shared/types";

/** How often a member pays; exempt: no charges */
export type Plan = "monthly" | "quarterly" | "yearly" | "exempt";
export const PLANS = ["monthly", "quarterly", "yearly", "exempt"] as const;
export const PAYING_PLANS = ["monthly", "quarterly", "yearly"] as const;

/** open: to pay (late after the due date); reported: the member says it is paid, an admin confirms; paid; waived */
export type ChargeStatus = "open" | "reported" | "paid" | "waived";

export interface DuesSettings {
  /** The club's Pix key (e-mail, CNPJ, phone or random key) */
  pixKey: string;
  /** Recipient name in the Pix code, as the bank shows the account holder (at most 25 characters) */
  name: string;
  /** Recipient city (at most 15 characters) */
  city: string;
  /** Price per period in centavos */
  prices: Record<Exclude<Plan, "exempt">, number>;
  /** First month charged, "YYYY-MM" */
  startMonth: string;
}

export interface ChargeView {
  id: number;
  person: PersonRef;
  /** "2027-01", "2027-Q1" or "2027" */
  period: string;
  plan: Exclude<Plan, "exempt">;
  amountCents: number;
  dueOn: string;
  reference: string;
  status: ChargeStatus;
  /** Open after the due date */
  late: boolean;
  reportedAt: string | null;
  settledAt: string | null;
  /** Pix "copia e cola" for open charges; null when paid, waived or the club has no Pix key */
  pix: string | null;
}

export interface MyDuesPerson {
  person: PersonRef;
  plan: Plan | null;
  /** Price per period of the plan for this person (an own amount, else the club's price) */
  amountCents: number | null;
  /** Open, reported and late first, then the history */
  charges: ChargeView[];
}

export interface MyDues {
  ready: boolean;
  startMonth: string | null;
  prices: DuesSettings["prices"] | null;
  persons: MyDuesPerson[];
}

/** Start page: what waits for the person (and children in their charge) */
export interface DuesWaiting {
  /** Members without a plan yet, while the club has set fees up */
  noPlan: PersonRef[];
  /** Open charges due within 3 days or late ("I have paid" ones not) */
  due: ChargeView[];
}

export interface DuesAdminRow {
  person: PersonRef;
  teams: string[];
  plan: Plan | null;
  /** An own amount per period, null: the club's price */
  ownAmountCents: number | null;
  /** The charge due in the month shown, if any */
  charge: ChargeView | null;
}

export interface DuesAdminMonth {
  month: string;
  settings: DuesSettings | null;
  rows: DuesAdminRow[];
  /** Reports ("I have paid") waiting for an admin for more than 7 days, any month */
  staleReports: ChargeView[];
}
