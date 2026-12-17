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

/** What a one-off charge is for, and which of its installments this is */
export interface ItemInfo {
  id: number;
  title: string;
  note: string | null;
  installment: number;
  installments: number;
}

export interface ChargeView {
  /** fee: a membership fee (dues_charges); item: a one-off charge (dues_item_charges). Ids are per kind. */
  kind: "fee" | "item";
  id: number;
  person: PersonRef;
  /** Fees: "2027-01", "2027-Q1" or "2027"; null for one-off charges */
  period: string | null;
  /** Fees: the plan charged; null for one-off charges */
  plan: Exclude<Plan, "exempt"> | null;
  /** One-off charges: what it is for; null for fees */
  item: ItemInfo | null;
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
  /** A player of a team, who pays membership fees; others only have one-off charges */
  member: boolean;
  plan: Plan | null;
  /** Price per period of the plan for this person (an own amount, else the club's price) */
  amountCents: number | null;
  /** The amount they suggested in a registration form instead of a plan; an admin decides */
  suggestion: string | null;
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
  /** Members without a plan yet, while the club has set fees up; not those who suggested an amount, an admin decides */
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
  /** The amount they suggested in a registration form instead of a plan, while they have none */
  suggestion: string | null;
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

// One-off charges ----------------------------------------------------------------------------------------------------

/** Counts of an item's charges (each installment of each person counts once) */
export interface ItemCounts {
  persons: number;
  paid: number;
  reported: number;
  open: number;
  late: number;
  waived: number;
  /** Confirmed as paid, in centavos */
  collectedCents: number;
  /** Everything not waived, in centavos */
  expectedCents: number;
}

export interface ItemSummary {
  id: number;
  title: string;
  note: string | null;
  amountCents: number;
  installments: number;
  firstDueOn: string;
  event: { id: number; title: string; startsAt: string } | null;
  createdAt: string;
  counts: ItemCounts;
}

export interface ItemAdminRow {
  person: PersonRef;
  teams: string[];
  /** One per installment, in order */
  charges: ChargeView[];
}

export interface ItemAdminView {
  item: ItemSummary;
  rows: ItemAdminRow[];
}

/** Someone an admin can charge: anyone active in a team or group */
export interface PayerCandidate {
  person: PersonRef;
  /** Teams (not groups) the person plays in, for picking whole teams */
  playerTeamIds: number[];
  teams: string[];
}

export interface PayerChoice {
  /** Teams (not groups), to pick their players at once */
  teams: { id: number; name: string }[];
  people: PayerCandidate[];
}

/** An event's people taking part, offered as the payers of a new charge */
export interface EventPayers {
  title: string;
  startsAt: string;
  personIds: number[];
}

/** On the event page: for admins the charges made from it; for everyone their own (and children's) charges from it */
export interface EventChargesSection {
  /** Admins: can make a charge from this event */
  canCreate: boolean;
  items: { id: number; title: string; paid: number; total: number }[];
  mine: ChargeView[];
}
