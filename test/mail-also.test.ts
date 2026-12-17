// "Also by e-mail": reminders to respond and squads by e-mail even with push on a device (docs/dev/decisions.md,
// "Also by e-mail"). Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendDeadlineReminders } from "../worker/cron";
import { mailer } from "../worker/domain/email-login";
import { addDays, localToInstant, todayLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, loginAs, member, migrateRest, one, person, season, team, upgradeFrom } from "./helpers";

let squad: number;
let rui: number;
let ruiCookie: string;
let mails: { to: string; subject: string; text: string }[];

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const remind = async () => {
  const id = await eventIn(squad, 2);
  await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id);
  await sendDeadlineReminders(env, localToInstant(`${addDays(todayLocal(), 1)}T08:00`));
};

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Adultos", "Adults");
  rui = await person("Rui", { lastName: "Matos" });
  await member(rui, squad);
  ruiCookie = await loginAs(rui);
  await exec("UPDATE teams SET responses_required = 1 WHERE id = ?", squad);
  // Rui has the app with push and a confirmed address; the club sends e-mail
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example/rui', 'k', 'a')", await accountOf(rui));
  await exec("UPDATE accounts SET email = 'rui@example.org', email_verified_at = '2026-11-01T00:00:00Z', locale = 'en' WHERE person_id = ?", rui);
  await exec(`INSERT INTO app_meta (key, value) VALUES ('mail', '{"mode":"cloudflare","from":"clube@example.org","smtp":null}')`);
  mails = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockResolvedValue({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse);
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("also by e-mail", () => {
  it("off by default: with push, no e-mail, as before", async () => {
    expect((await api("/me/notifications/mail", { cookie: ruiCookie })).body).toEqual({ clubSends: true, confirmed: true, address: "rui@example.org", also: false, noPush: false });
    await remind();
    expect(mails).toEqual([]);
  });

  it("switched on, the reminder comes by e-mail too", async () => {
    expect((await api("/me/notifications/mail", { method: "PUT", cookie: ruiCookie, body: { also: true } })).status).toBe(200);
    expect((await api("/me/notifications/mail", { cookie: ruiCookie })).body.also).toBe(true);
    await remind();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["rui@example.org", "Are you coming?"]]);
  });

  it("the topic switch still decides: reminders off, no e-mail either", async () => {
    await api("/me/notifications/mail", { method: "PUT", cookie: ruiCookie, body: { also: true } });
    await exec("INSERT INTO notification_settings (account_id, person_id, topic, enabled) VALUES (?, ?, 'reminders', 0)", await accountOf(rui), rui);
    await remind();
    expect(mails).toEqual([]);
  });

  it("needs a confirmed address", async () => {
    await exec("UPDATE accounts SET email_verified_at = NULL WHERE person_id = ?", rui);
    expect((await api("/me/notifications/mail", { cookie: ruiCookie })).body.confirmed).toBe(false);
    const res = await api("/me/notifications/mail", { method: "PUT", cookie: ruiCookie, body: { also: true } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("email_unconfirmed");
    // Switching off always works
    expect((await api("/me/notifications/mail", { method: "PUT", cookie: ruiCookie, body: { also: false } })).status).toBe(200);
  });
});

describe("migration 202612031200_core_mail-also.sql", () => {
  it("existing accounts keep e-mail as a backup only", async () => {
    await upgradeFrom("202612031200_core_mail-also.sql");
    const p = (await one<{ id: number }>("INSERT INTO persons (first_name) VALUES ('Rui') RETURNING id")).id;
    const a = (await one<{ id: number }>("INSERT INTO accounts (person_id, webauthn_user_id) VALUES (?, 'u-rui') RETURNING id", p)).id;
    await migrateRest();
    expect(await one("SELECT mail_also FROM accounts WHERE id = ?", a)).toEqual({ mail_also: 0 });
  });
});
