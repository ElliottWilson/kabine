// Worker part of the WhatsApp module: routes, the channel for alerts (worker hook notify), cleanup when someone leaves.
import { withLocale } from "../../../worker/i18n";
import { all, first, list, stmt } from "../../../worker/lib/db";
import { type ChannelAlert, defineWorkerModule } from "../../../worker/module-api";
import manifest from "../module";
import { carriesAll, type Kind } from "../types";
import { routes } from "./routes";
import { loadSettings, send, type TemplateNames, whatsappReady } from "./settings";

const KIND_OF: Record<ChannelAlert["kind"], Kind> = {
  response_reminder: "reminders",
  event_cancelled: "changes",
  event_changed: "changes",
  documents_missing: "documents",
  // One switch for everything a person pays: whoever kept fees on also gets the charges, nobody has to opt in again
  fee_due: "fees",
  charge_due: "fees",
};

/** The template and its blanks for an alert; firstName for the greeting. */
function template(names: TemplateNames, a: ChannelAlert, firstName: string): { name: string; body: string[]; headerImage?: string } {
  switch (a.kind) {
    case "response_reminder":
      return { name: names.reminder, body: [firstName, a.label, a.when, a.until] };
    case "event_cancelled":
      return { name: names.cancelled, body: [a.label, a.when, a.reason] };
    case "event_changed":
      return { name: names.changed, body: [a.label, a.when, a.venue] };
    case "documents_missing":
      return { name: names.documents, body: [firstName, a.label, a.when, a.missing] };
    case "fee_due":
      return { name: names.fee, body: [firstName, a.amount, a.due, a.reference], headerImage: a.image };
    case "charge_due":
      return { name: names.charge, body: [firstName, a.what, a.amount, a.due, a.reference], headerImage: a.image };
  }
}

/** Language of the club's templates (e.g. pt_BR) as an app language for the blanks (pt). */
const appLocale = (language: string) => language.slice(0, 2);

export default defineWorkerModule({
  manifest,
  routes,
  async notify(env, message) {
    if (!(await whatsappReady(env.DB))) return 0;
    const settings = await loadSettings(env.DB);
    const rows = await all<{ account_id: number; phone: string; kinds: string; first_name: string }>(
      env.DB,
      `SELECT w.account_id, w.phone, w.kinds, p.first_name
         FROM whatsapp_numbers w JOIN accounts a ON a.id = w.account_id JOIN persons p ON p.id = a.person_id
        WHERE w.account_id IN (SELECT value FROM json_each(?)) AND w.verified_at IS NOT NULL AND a.disabled_at IS NULL`,
      list(message.accountIds),
    );
    if (!rows.length) return 0;
    const alert = withLocale(appLocale(settings.language), message.alert);
    const kind = KIND_OF[alert.kind];
    let sent = 0;
    for (const r of rows) {
      if (!(JSON.parse(r.kinds) as Kind[]).includes(kind)) continue;
      try {
        await send(env, r.phone, { ...template(settings.templates, alert, r.first_name), button: alert.url.replace(/^\//, "") });
        sent++;
      } catch (err) {
        console.warn("WhatsApp alert failed", err instanceof Error ? err.message : err);
      }
    }
    return sent;
  },
  // Coaches and admins see whether someone gets alerts on WhatsApp (yes or no), never the number
  reaches: {
    label: () => "WhatsApp",
    async persons(env, personIds) {
      if (!(await whatsappReady(env.DB))) return [];
      const rows = await all<{ person_id: number }>(
        env.DB,
        `SELECT DISTINCT a.person_id FROM whatsapp_numbers w JOIN accounts a ON a.id = w.account_id
          WHERE w.verified_at IS NOT NULL AND w.kinds <> '[]' AND a.disabled_at IS NULL AND a.person_id IN (SELECT value FROM json_each(?))`,
        list(personIds),
      );
      return rows.map((r) => r.person_id);
    },
    async carries(env, accountId, topics) {
      if (!(await whatsappReady(env.DB))) return null;
      const row = await first<{ kinds: string }>(env.DB, "SELECT kinds FROM whatsapp_numbers WHERE account_id = ? AND verified_at IS NOT NULL", accountId);
      return !!row && carriesAll(JSON.parse(row.kinds) as Kind[], topics);
    },
  },
  personLeaves: (db, personId) => [stmt(db, "DELETE FROM whatsapp_numbers WHERE account_id IN (SELECT id FROM accounts WHERE person_id = ?)", personId)],
  // Numbers and codes are not taken along: whoever wants alerts on a new installation confirms the number again
  exportExcluded: ["whatsapp_numbers"],
});
