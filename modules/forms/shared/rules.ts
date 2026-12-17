// Rules of a form, the same in worker and app: when a field is needed, whether it is answered and still valid, what
// is missing to save the form and to be cleared to play, and the checks of a form definition and of answers.
import { formatPhone } from "../../../shared/phone";
import { FIELD_TYPES, type Answers, type AnswerValue, type Condition, type FieldDef, type FileAnswer, type FormStatus } from "../types";
import { formatCpf, isCpf } from "./cpf";

/** Value of a choice whose "Other" option is picked; the text is under otherKey(key). */
export const OTHER = "__other";
export const otherKey = (key: string) => `${key}:other`;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A phone number: digits with spaces, dashes, dots or brackets, optionally a leading +; 8 to 15 digits. */
export function isPhone(v: unknown): v is string {
  if (typeof v !== "string" || !/^\+?[\d\s().-]+$/.test(v.trim())) return false;
  const digits = v.replace(/\D/g, "").length;
  return digits >= 8 && digits <= 15;
}
export const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v);

export function isFileAnswer(v: AnswerValue | undefined): v is FileAnswer {
  return typeof v === "object" && v != null && !Array.isArray(v) && typeof (v as FileAnswer).file === "string";
}

export function isFilled(f: FieldDef, answers: Answers): boolean {
  const v = answers[f.key];
  switch (f.type) {
    case "text":
    case "longtext":
      return typeof v === "string" && v.trim() !== "";
    case "date":
      return isDate(v);
    case "phone":
      return isPhone(v);
    case "cpf":
      return isCpf(v);
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "choice":
    case "plan": {
      if (typeof v !== "string" || !v) return false;
      if (v !== OTHER) return true;
      const other = answers[otherKey(f.key)];
      return typeof other === "string" && other.trim() !== "";
    }
    case "multi":
      return Array.isArray(v) && v.length > 0;
    case "yesno":
      return v === "yes" || v === "no";
    case "consent":
      return v === true;
    case "file":
      return isFileAnswer(v);
  }
}

/** "Other" picked without saying what (e.g. no amount): missing also where the question itself is optional. */
export const otherEmpty = (f: FieldDef, answers: Answers) => (f.type === "choice" || f.type === "plan") && answers[f.key] === OTHER && !isFilled(f, answers);

/** The date that validity looks at: the answer of a date field, or the date given with a file. */
export function dateOf(f: FieldDef, answers: Answers): string | null {
  const v = answers[f.key];
  if (f.type === "date") return isDate(v) ? v : null;
  if (f.type === "file" && isFileAnswer(v)) return isDate(v.date) ? v.date : null;
  return null;
}

/** Answered and, where the field has a validity, still valid on `today` (YYYY-MM-DD, club time zone). */
export function isValid(f: FieldDef, answers: Answers, today: string): boolean {
  if (!isFilled(f, answers)) return false;
  if (!f.validity) return true;
  const d = dateOf(f, answers);
  if (!d) return false;
  return f.validity === "currentYear" ? d.slice(0, 4) === today.slice(0, 4) : d >= today;
}

/** Full years between a date of birth and today. */
export function ageOn(birth: string, today: string): number {
  let age = Number(today.slice(0, 4)) - Number(birth.slice(0, 4));
  if (today.slice(5) < birth.slice(5)) age--;
  return age;
}

export function conditionHolds(c: Condition, fields: FieldDef[], answers: Answers, today: string): boolean {
  const v = answers[c.field];
  if ("filled" in c) {
    const f = fields.find((x) => x.key === c.field);
    return !!f && isFilled(f, answers);
  }
  if ("ageUnder" in c) return isDate(v) && ageOn(v, today) < c.ageUnder;
  if (Array.isArray(v)) return v.some((x) => c.in.includes(x));
  return typeof v === "string" && c.in.includes(v);
}

/** The field's conditions hold (a field without conditions always applies). */
export function applies(f: FieldDef, fields: FieldDef[], answers: Answers, today: string): boolean {
  return (f.when ?? []).every((c) => conditionHolds(c, fields, answers, today));
}

/** What is checked: single fields, and groups of fields where one is enough. */
function units(fields: FieldDef[]): { label: string; members: FieldDef[] }[] {
  const out: { label: string; members: FieldDef[] }[] = [];
  const groups = new Map<string, { label: string; members: FieldDef[] }>();
  for (const f of fields) {
    if (f.type === "consent" && !f.required && !f.playRequired) continue;
    if (!f.oneOf) {
      out.push({ label: f.label, members: [f] });
      continue;
    }
    let g = groups.get(f.oneOf);
    if (!g) {
      g = { label: "", members: [] };
      groups.set(f.oneOf, g);
      out.push(g);
    }
    g.members.push(f);
  }
  for (const g of groups.values()) g.label = g.members.map((m) => m.label).join(" / ");
  return out;
}

/** What is missing to save the form and to be cleared to play. answers null: not answered yet. */
export function formStatus(fields: FieldDef[], answers: Answers | null, today: string): FormStatus {
  const a = answers ?? {};
  const missing: string[] = [];
  const missingToPlay: string[] = [];
  for (const u of units(fields)) {
    const active = u.members.filter((m) => applies(m, fields, a, today));
    if ((active.some((m) => m.required) && !active.some((m) => isFilled(m, a))) || active.some((m) => otherEmpty(m, a))) missing.push(u.label);
    if (active.some((m) => m.playRequired) && !active.some((m) => isValid(m, a, today))) missingToPlay.push(u.label);
  }
  return { answered: answers != null, missing, missingToPlay };
}

const KEY = /^[a-z0-9_]{1,30}$/;

/** Checks a form definition beyond its shape; returns the first problem in English for the API, or null. */
export function definitionProblem(fields: FieldDef[]): string | null {
  if (fields.length > 60) return "A form has at most 60 fields.";
  const keys = new Set<string>();
  for (const f of fields) {
    if (!KEY.test(f.key)) return `Invalid field key "${f.key}".`;
    if (keys.has(f.key)) return `Field key "${f.key}" is used twice.`;
    keys.add(f.key);
    if (!FIELD_TYPES.includes(f.type)) return `Unknown field type "${f.type}".`;
    if (f.type === "choice" || f.type === "multi") {
      const options = f.options ?? [];
      if (!options.length) return `"${f.label}" needs at least one option.`;
      if (new Set(options).size !== options.length) return `"${f.label}" has an option twice.`;
    } else if (f.options?.length) return `Only choices have options ("${f.label}").`;
    if (f.otherOption && f.type !== "choice" && f.type !== "plan") return `Only a choice can have "Other" ("${f.label}").`;
    if (f.fileDate && f.type !== "file") return `Only a file asks for a date with it ("${f.label}").`;
    if (f.validity && f.type !== "date" && !(f.type === "file" && f.fileDate)) return `Validity needs a date ("${f.label}").`;
  }
  if (fields.filter((f) => f.type === "plan").length > 1) return "A form asks for the fee plan only once.";
  for (const f of fields) {
    for (const c of f.when ?? []) {
      const target = fields.find((x) => x.key === c.field);
      if (!target || target.key === f.key) return `"${f.label}" depends on a field that does not exist.`;
      if ("ageUnder" in c && target.type !== "date") return `An age condition needs a date field ("${f.label}").`;
      if ("in" in c && !["choice", "multi", "yesno"].includes(target.type)) return `"${f.label}" compares with a field that has no fixed answers.`;
    }
  }
  return null;
}

/** A typed CPF or phone number that cannot be right; empty is not wrong. country: the club's, for numbers without +. */
export function isWrong(f: FieldDef, v: unknown, country: string): boolean {
  if (typeof v !== "string" || !v.trim()) return false;
  if (f.type === "cpf") return !isCpf(v);
  return f.type === "phone" && !formatPhone(v, country);
}

const MAX_TEXT = 200;
const MAX_LONG = 2000;

/**
 * Keeps the answers that fit the form: known fields, right type, options of the field, trimmed texts. File answers
 * are kept as given; the worker checks that the file belongs to the person and field. CPF and phone numbers are
 * written the same way for everyone, whatever way they were typed.
 */
export function cleanAnswers(fields: FieldDef[], input: Record<string, unknown>, country = ""): Answers {
  const out: Answers = {};
  for (const f of fields) {
    const v = input[f.key];
    if (v == null || v === "") continue;
    switch (f.type) {
      case "text":
      case "longtext":
        if (typeof v === "string" && v.trim()) out[f.key] = v.trim().slice(0, f.type === "text" ? MAX_TEXT : MAX_LONG);
        break;
      case "phone":
        if (isPhone(v)) out[f.key] = formatPhone(v, country) ?? v.trim().replace(/\s+/g, " ");
        break;
      case "cpf":
        if (isCpf(v)) out[f.key] = formatCpf(v);
        break;
      case "number":
        if (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e12) out[f.key] = v;
        break;
      case "date":
        if (isDate(v)) out[f.key] = v;
        break;
      case "choice":
      case "plan":
        if (typeof v === "string" && (f.type === "plan" ? (f.plans ?? []).map((p) => p.plan) : (f.options ?? [])).includes(v)) out[f.key] = v;
        else if (v === OTHER && f.otherOption) {
          out[f.key] = OTHER;
          const other = input[otherKey(f.key)];
          if (typeof other === "string" && other.trim()) out[otherKey(f.key)] = other.trim().slice(0, MAX_TEXT);
        }
        break;
      case "multi":
        if (Array.isArray(v)) {
          const picked = (f.options ?? []).filter((o) => v.includes(o));
          if (picked.length) out[f.key] = picked;
        }
        break;
      case "yesno":
        if (v === "yes" || v === "no") out[f.key] = v;
        break;
      case "consent":
        if (v === true) out[f.key] = true;
        break;
      case "file":
        if (isFileAnswer(v as AnswerValue)) {
          const a = v as FileAnswer;
          out[f.key] = { file: a.file, date: f.fileDate && isDate(a.date) ? a.date : null };
        }
        break;
    }
  }
  return out;
}

/**
 * A field's help text in pieces: plain text, and links written as `[text](https://…)` or `[text](/path)` (e.g. the
 * club's code of conduct under /documentos/). Other link targets stay text, so no `javascript:` or the like.
 */
export function helpSegments(help: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /\[([^\]\n]{1,100})\]\(((?:https?:\/\/|\/(?!\/))[^)\s]{1,500})\)/g;
  let last = 0;
  for (const m of help.matchAll(re)) {
    if (m.index > last) out.push({ text: help.slice(last, m.index) });
    out.push({ text: m[1]!, href: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < help.length) out.push({ text: help.slice(last) });
  return out;
}
