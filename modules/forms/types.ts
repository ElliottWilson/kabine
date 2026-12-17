// Types of the registration forms module, shared by worker and app.
import type { PersonRef, Reach } from "../../shared/types";

export const FIELD_TYPES = ["text", "longtext", "phone", "cpf", "number", "date", "choice", "multi", "yesno", "consent", "file", "plan"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/**
 * When a field becomes needed. All conditions of a field must hold.
 * - in: the answer of another field is one of these values (choice), contains one of them (multiple choice) or is "yes"/"no"
 * - filled: another field has an answer
 * - ageUnder: the date of birth in another (date) field is less than this many years ago
 */
export type Condition = { field: string; in: string[] } | { field: string; filled: true } | { field: string; ageUnder: number };

export interface FieldDef {
  /** Stable key within the form; answers are stored under it. */
  key: string;
  type: FieldType;
  label: string;
  help?: string;
  /** Must be answered to save the form (when its conditions hold). */
  required?: boolean;
  /** Needed to be cleared to play (when its conditions hold), even if the form can be saved without it. */
  playRequired?: boolean;
  /** Choice and multiple choice. */
  options?: string[];
  /** Choice and fee plan: an "Other" option with a text. */
  otherOption?: boolean;
  /**
   * Fee plan: what the person can choose, from the membership fees module. Added by the server for the person filling
   * in the form, never stored with it.
   */
  plans?: { plan: string; label: string }[];
  /** Fee plan: the person cannot change it (exempt). Added by the server like `plans`. */
  planFixed?: boolean;
  /** File: a date asked with the upload. */
  fileDate?: "issued" | "validUntil";
  /** Date fields and files with a date: issued this calendar year, or not expired. */
  validity?: "currentYear" | "notExpired";
  /** Fields with the same group: one of them is enough (e.g. CPF or passport). */
  oneOf?: string;
  /** Needed only when these conditions hold. */
  when?: Condition[];
}

export interface FileAnswer {
  file: string;
  date: string | null;
}

export type AnswerValue = string | number | boolean | string[] | FileAnswer;
export type Answers = Record<string, AnswerValue>;

export interface FileMeta {
  id: string;
  fieldKey: string;
  mime: string;
  size: number;
}

/** A form as admins edit it. */
export interface FormDef {
  id: number;
  title: string;
  intro: string | null;
  fields: FieldDef[];
  /** null: the players of every team */
  teamIds: number[] | null;
  dueOn: string | null;
  isOpen: boolean;
  /** Asked when a player joins: the app opens it first until the answers required to save are given. */
  onJoin: boolean;
}

/** What is missing for a person: labels of fields or groups. */
export interface FormStatus {
  answered: boolean;
  /** Needed to save the form and not answered (e.g. a condition began to hold later). */
  missing: string[];
  /** Needed to be cleared to play and missing or out of date; empty: cleared (as far as this form goes). */
  missingToPlay: string[];
}

/** A form waiting for a person (home card, My forms). */
export interface MyForm {
  form: { id: number; title: string; dueOn: string | null; onJoin: boolean };
  person: PersonRef;
  status: FormStatus;
}

/** Admin overview of one form. */
export interface FormAnswerRow {
  person: PersonRef;
  teams: string[];
  status: FormStatus;
  updatedAt: string | null;
  /** How the club reaches the person: push, e-mail, WhatsApp (yes or no only) */
  reach: Reach;
}

export interface FormAdminSummary {
  id: number;
  title: string;
  isOpen: boolean;
  dueOn: string | null;
  teamIds: number[] | null;
  targets: number;
  answered: number;
  notCleared: number;
}

/** A person's answers with the form (form page). */
export interface FormAnswersPage {
  form: FormDef;
  person: PersonRef;
  answers: Answers;
  files: FileMeta[];
  status: FormStatus;
  /** The viewer is an admin looking at someone else's answers. */
  asAdmin: boolean;
}

/** Event page, for coaches and admins: participants who are not cleared to play. */
export interface NotClearedSection {
  persons: { person: PersonRef; missing: number }[];
}

/** Largest file the app uploads; photos are shrunk before. */
export const MAX_FILE_BYTES = 1_800_000;
export const FILE_MIMES = ["image/jpeg", "image/webp", "image/png", "application/pdf"] as const;
