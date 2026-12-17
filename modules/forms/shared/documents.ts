// All documents of a person's form in one ZIP file, e.g. to send them to the federation. Built on the device from the
// files the person may open one by one (app/fill.tsx); the server has no route for several documents.
import { asciiName } from "../../../shared/filename";
import type { Answers, FieldDef, FileMeta } from "../types";
import { applies, isFileAnswer } from "./rules";

const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };

/** The documents the form shows, in its order, each with a name that says whose and what: "Rui Matos - Atestado medico.pdf". */
export function documentsOf(person: string, fields: FieldDef[], answers: Answers, files: FileMeta[], today: string): { id: string; name: string }[] {
  const used = new Set<string>();
  const out: { id: string; name: string }[] = [];
  for (const f of fields) {
    const v = answers[f.key];
    if (f.type !== "file" || !isFileAnswer(v) || !applies(f, fields, answers, today)) continue;
    const meta = files.find((x) => x.id === v.file);
    if (!meta) continue;
    const base = [asciiName(person), asciiName(f.label).slice(0, 80).trim() || asciiName(f.key)].filter(Boolean).join(" - ");
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    out.push({ id: meta.id, name: `${name}.${EXTENSIONS[meta.mime] ?? "bin"}` });
  }
  return out;
}

/** "Inscricao 2027 - Rui Matos.zip" */
export function documentsFilename(form: string, person: string): string {
  return `${[asciiName(form).slice(0, 60).trim(), asciiName(person)].filter(Boolean).join(" - ") || "documents"}.zip`;
}
