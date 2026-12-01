// Fills translations into locales/<lang>.po from locales/<lang>/*.json ({ "English msgid": "translation" })
// for every language except English (German, Brazilian Portuguese, …),
// and checks each catalog: every message translated, same placeholders and tags as the source.
// Files named *.ai.json hold machine translations: their entries get the translator comment "ai"
// until a person has checked them (see docs/dev/translation.md).
// Usage: npx lingui extract && node tools/i18n-fill.mjs [--check]
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import PO from "pofile";

const check = process.argv.includes("--check");
const localesDir = new URL("../locales/", import.meta.url);
const languages = readdirSync(localesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}.po`, localesDir)))
  .map((d) => d.name)
  .sort();

const tokens = (s) => [...s.matchAll(/\{[^{}]+\}|<\/?\d+\/?>/g)].map((m) => m[0].replace(/^\{(\w+)[^}]*\}$/, "{$1}")).sort().join(" ");
// The case names of a select at the top level ("{form, select, you {…} other {…}}"), not words between nested
// placeholders such as "{title} am {when}"
const cases = (s) => {
  const found = [];
  const body = s.replace(/^\{\w+, select,/, "");
  let depth = 0;
  for (const m of body.matchAll(/(\w+)\s*\{|\{|\}/g)) {
    if (m[1] && depth === 0) found.push(m[1]);
    if (m[0].endsWith("{")) depth++;
    else depth--;
  }
  return found.sort().join(" ");
};
function fill(lang) {
  const dir = new URL(`${lang}/`, localesDir);
  const mapping = new Map();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    for (const [id, text] of Object.entries(JSON.parse(readFileSync(new URL(f, dir), "utf8")))) {
      if (mapping.has(id) && mapping.get(id).text !== text) console.warn(`${lang}: different translations for "${id}" in ${mapping.get(id).file} and ${f}`);
      mapping.set(id, { text, file: f, ai: f.endsWith(".ai.json") });
    }
  }

  const file = new URL(`${lang}.po`, localesDir);
  const po = PO.parse(readFileSync(file, "utf8"));
  let filled = 0;
  const problems = [];
  for (const item of po.items) {
    const key = item.msgctxt ? `${item.msgid}  [context: ${item.msgctxt}]` : item.msgid;
    if (!item.msgstr[0] && mapping.has(key)) {
      item.msgstr = [mapping.get(key).text];
      // Machine translations are marked until a person has checked them
      if (mapping.get(key).ai && !item.comments.includes("ai")) item.comments.push("ai");
      filled++;
    }
    if (!item.msgstr[0]) problems.push(`missing: ${JSON.stringify(key)}`);
    else if (item.msgid.includes(", select,")) {
      // ICU select (e.g. hall/pitch/other by sport): the same cases in both languages
      if (cases(item.msgid) !== cases(item.msgstr[0])) problems.push(`select cases differ: ${JSON.stringify(item.msgid)} -> ${JSON.stringify(item.msgstr[0])}`);
    } else if (!item.msgid.includes("{0, plural") && !item.msgid.includes(", plural,") && tokens(item.msgid) !== tokens(item.msgstr[0])) {
      problems.push(`placeholders differ: ${JSON.stringify(item.msgid)} -> ${JSON.stringify(item.msgstr[0])}`);
    }
  }
  // Exactly one newline at the end, as lingui writes it, so a run without changes leaves the file as it was
  if (!check) writeFileSync(file, po.toString().replace(/\n*$/, "\n"));
  console.log(`${lang}: ${filled} filled, ${po.items.length} messages, ${problems.length} problems`);
  for (const p of problems.slice(0, 50)) console.log(`  ${p}`);
  if (problems.length) process.exitCode = 1;
}

for (const lang of languages) fill(lang);
