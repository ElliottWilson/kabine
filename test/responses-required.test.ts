// Responses required: players of a team count as attending only once they accept (docs/dev/decisions.md,
// "Responses required"). Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendDeadlineReminders } from "../worker/cron";
import { mailer } from "../worker/domain/email-login";
import type { PushJob } from "../worker/domain/notify";
import { addDays, localToInstant, todayLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, loginAs, member, migrateRest, one, person, season, team, upgradeFrom } from "./helpers";

let squad: number;
let coach: number;
let coachCookie: string;
let rui: number;
let ruiCookie: string;
let caio: number;
let pushes: PushJob[];

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const pushesFor = async (personId: number) => {
  const id = await accountOf(personId);
  return pushes.filter((p) => p.accountIds.includes(id)).map((p) => p.payload);
};
const setRequired = (on: boolean) => api(`/teams/${squad}`, { method: "PATCH", cookie: coachCookie, body: { responsesRequired: on } });
const mine = async (eventId: number, cookie = ruiCookie) =>
  (await api(`/events/${eventId}`, { cookie })).body as { responsesRequired: boolean; mine: { status: string; responseRequired: boolean }[] };

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Adultos", "Adults");
  coach = await person("Tânia", { lastName: "Lima" });
  rui = await person("Rui", { lastName: "Matos" });
  caio = await person("Caio", { lastName: "Reis" });
  await member(coach, squad, "coach");
  await member(rui, squad);
  await member(caio, squad);
  coachCookie = await loginAs(coach);
  ruiCookie = await loginAs(rui);
  await loginAs(caio);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("responses required", () => {
  it("off by default: no response counts as attending, as before", async () => {
    const id = await eventIn(squad, 2);
    expect((await api(`/teams/${squad}`, { cookie: coachCookie })).body.responsesRequired).toBe(false);
    expect(await mine(id)).toMatchObject({ responsesRequired: false, mine: [{ status: "yes", responseRequired: false }] });
    expect((await api(`/events/${id}`, { cookie: coachCookie })).body.counts).toMatchObject({ yes: 2, open: 0 });
  });

  it("on: players are open until they accept; counts follow", async () => {
    expect((await setRequired(true)).status).toBe(200);
    const id = await eventIn(squad, 2);
    expect(await mine(id)).toMatchObject({ responsesRequired: true, mine: [{ status: "open", responseRequired: true }] });
    expect((await api(`/events/${id}`, { cookie: coachCookie })).body.counts).toMatchObject({ yes: 0, open: 2 });

    expect((await api(`/events/${id}/responses`, { cookie: ruiCookie, body: { personId: rui, status: "yes" } })).status).toBe(200);
    expect(await mine(id)).toMatchObject({ mine: [{ status: "yes" }] });
    expect((await api(`/events/${id}`, { cookie: coachCookie })).body.counts).toMatchObject({ yes: 1, open: 1 });

    // Switched off again: whoever has not answered counts as attending again
    expect((await setRequired(false)).status).toBe(200);
    expect((await api(`/events/${id}`, { cookie: coachCookie })).body.counts).toMatchObject({ yes: 2, open: 0 });
  });

  it("only coaches of the team and admins switch it", async () => {
    expect((await api(`/teams/${squad}`, { method: "PATCH", cookie: ruiCookie, body: { responsesRequired: true } })).status).toBe(403);
    expect((await setRequired(true)).status).toBe(200);
    expect((await api(`/teams/${squad}`, { cookie: coachCookie })).body.responsesRequired).toBe(true);
  });

  it("a decline after the deadline is late only after an acceptance", async () => {
    await setRequired(true);
    const id = await eventIn(squad, 2);
    await exec("UPDATE events SET decline_hours = 168 WHERE id = ?", id); // deadline passed already
    // Never answered: a "no" now is just an answer
    expect((await api(`/events/${id}/responses`, { cookie: ruiCookie, body: { personId: rui, status: "no", reason: "Viagem" } })).status).toBe(200);
    expect(await one("SELECT is_late FROM responses WHERE event_id = ? AND person_id = ?", id, rui)).toEqual({ is_late: 0 });
    // Accepted, then declined after the deadline: short notice
    const caioCookie = await loginAs(caio);
    await api(`/events/${id}/responses`, { cookie: caioCookie, body: { personId: caio, status: "yes" } });
    expect((await api(`/events/${id}/responses`, { cookie: caioCookie, body: { personId: caio, status: "no", reason: "Lesão" } })).status).toBe(200);
    expect(await one("SELECT is_late FROM responses WHERE event_id = ? AND person_id = ?", id, caio)).toEqual({ is_late: 1 });
  });

  it("reminds everyone without an answer before the deadline, asking for a response", async () => {
    await setRequired(true);
    const id = await eventIn(squad, 2);
    await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id); // deadline: tomorrow 12:00
    await api(`/events/${id}/responses`, { cookie: ruiCookie, body: { personId: rui, status: "yes" } });
    await exec("UPDATE accounts SET locale = 'en' WHERE person_id = ?", caio); // pushes go out in the recipient's language
    await sendDeadlineReminders(env, localToInstant(`${addDays(todayLocal(), 1)}T08:00`));
    expect(await pushesFor(rui)).toEqual([]);
    const [push] = await pushesFor(caio);
    expect(push?.url).toBe(`/termine/${id}`);
    expect(push?.body).toContain("Please respond by");
  });

  it("games with the whole team: players are reminded before the squad is published", async () => {
    await exec("UPDATE teams SET game_all_players = 1 WHERE id = ?", squad);
    const id = await eventIn(squad, 2, { kind: "game", title: "Carioca – Niterói" });
    await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id);
    const tomorrow = localToInstant(`${addDays(todayLocal(), 1)}T08:00`);

    // Without responses required the game waits for the published squad, as before
    await sendDeadlineReminders(env, tomorrow);
    expect(await pushesFor(caio)).toEqual([]);

    await setRequired(true);
    await exec("UPDATE events SET reminder_sent_at = NULL WHERE id = ?", id);
    await sendDeadlineReminders(env, tomorrow);
    expect((await pushesFor(caio)).map((p) => p.url)).toEqual([`/termine/${id}`]);
  });
});

describe("reminders by e-mail without a push device", () => {
  let mails: { to: string; subject: string; text: string }[];

  beforeEach(async () => {
    mails = [];
    vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
    // Caio never installed the app: no push device, but a verified e-mail address
    await exec("DELETE FROM push_subscriptions WHERE account_id = ?", await accountOf(caio));
    await exec("UPDATE accounts SET email = 'caio@example.org', email_verified_at = '2026-11-01T00:00:00Z', locale = 'en' WHERE person_id = ?", caio);
    await exec("UPDATE accounts SET email = 'rui@example.org', email_verified_at = '2026-11-01T00:00:00Z' WHERE person_id = ?", rui);
    await setRequired(true);
  });

  it("the deadline reminder goes by e-mail to whoever has no push device", async () => {
    const id = await eventIn(squad, 2);
    await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id);
    await sendDeadlineReminders(env, localToInstant(`${addDays(todayLocal(), 1)}T08:00`));
    expect(mails.map((m) => m.to)).toEqual(["caio@example.org"]); // Rui has a push device
    expect(mails[0]!.subject).toBe("Are you coming?");
    expect(mails[0]!.text).toContain("Please respond by");
    expect(mails[0]!.text).toContain(`/termine/${id}`);
    expect(await pushesFor(caio)).toEqual([]);
  });

  it("turning reminders off in the notification settings stops the e-mail too", async () => {
    await exec("INSERT INTO notification_settings (account_id, person_id, topic, enabled) VALUES (?, ?, 'reminders', 0)", await accountOf(caio), caio);
    const id = await eventIn(squad, 2);
    await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id);
    await sendDeadlineReminders(env, localToInstant(`${addDays(todayLocal(), 1)}T08:00`));
    expect(mails).toEqual([]);
  });

  it("the coach's reminder too, but no e-mail for other topics", async () => {
    const id = await eventIn(squad, 2);
    expect((await api(`/events/${id}/remind`, { cookie: coachCookie, body: {} })).body).toMatchObject({ persons: 2 });
    expect(mails.map((m) => m.to)).toEqual(["caio@example.org"]);
    mails.length = 0;
    expect((await api(`/events/${id}/cancel`, { cookie: coachCookie, body: { reason: "Chuva" } })).status).toBe(200);
    expect(mails).toEqual([]);
  });
});

describe("migration 202612011401_core_responses-required.sql", () => {
  it("existing teams keep 'no response = attending'; the cache trigger includes the column", async () => {
    await upgradeFrom("202612011401_core_responses-required.sql");
    const id = (await one<{ id: number }>("INSERT INTO teams (name, age_class_code) VALUES ('Adultos', 'Adults') RETURNING id")).id;
    await migrateRest();
    expect(await one("SELECT responses_required FROM teams WHERE id = ?", id)).toEqual({ responses_required: 0 });
    const version = async () => (await one<{ version: number }>("SELECT version FROM cache_versions WHERE name = 'ref'")).version;
    const before = await version();
    await exec("UPDATE teams SET responses_required = 1 WHERE id = ?", id);
    expect(await version()).toBe(before + 1);
  });
});
