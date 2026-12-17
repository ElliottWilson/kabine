// Club setting "Everyone can be reached" (docs/dev/decisions.md): messages about events, reminders and payments cannot
// be switched off, and everyone keeps at least one way to get them. Invented names only.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../shared/modules";
import { saveClub } from "../worker/domain/club";
import { mailer } from "../worker/domain/email-login";
import { notifyPersons, recipientsForPersons } from "../worker/domain/notify";
import { api, exec, freshDb, guardian, loginAs, member, one, person, rows, season, team } from "./helpers";

let squad: number;
let rui: number;
let ruiCookie: string;
let adminCookie: string;
let account: number;
let mails: { to: string; subject: string }[];

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const required = (on = true, modules: Record<string, boolean> = {}) =>
  saveClub(env.DB, { notificationsRequired: on, country: "BR", modules: { ...DEFAULT_MODULES, dues: true, whatsapp: true, ...modules } });
const push = (name: string, id = account) => exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')", id, `https://push.example/${name}`);
const email = (personId = rui) => exec("UPDATE accounts SET email = 'rui@example.org', email_verified_at = '2026-11-01T00:00:00Z', locale = 'en' WHERE person_id = ?", personId);
const whatsapp = (kinds: string[]) =>
  exec(
    "INSERT INTO whatsapp_numbers (account_id, phone, consent_at, verified_at, kinds) VALUES (?, '+5521999991234', '2026-11-01T10:00:00Z', '2026-11-01T10:05:00Z', ?)",
    account,
    JSON.stringify(kinds),
  );
const pushOff = (name: string) => api("/push/subscriptions", { method: "DELETE", cookie: ruiCookie, body: { endpoint: `https://push.example/${name}` } });
const kinds = (list: string[]) => api("/whatsapp/me/kinds", { method: "PUT", cookie: ruiCookie, body: { kinds: list } });
const reach = async () => (await api("/me/reach", { cookie: ruiCookie })).body;
const topic = (name: string, enabled: boolean, personId = rui) => api("/me/notifications", { method: "PUT", cookie: ruiCookie, body: { personId, topic: name, enabled } });

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Adultos", "Adults");
  rui = await person("Rui", { lastName: "Matos" });
  await member(rui, squad);
  ruiCookie = await loginAs(rui);
  adminCookie = await loginAs(await person("Ana", { lastName: "Souza", admin: true }));
  account = await accountOf(rui);
  await exec(`INSERT INTO app_meta (key, value) VALUES ('mail', '{"mode":"cloudflare","from":"clube@example.org","smtp":null}')`);
  await exec(`INSERT INTO app_meta (key, value) VALUES ('whatsapp', '{"phoneNumberId":"123456789012345","tokenSealed":"sealed","language":"pt_BR"}')`);
  mails = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockResolvedValue({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse);
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
  await required();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("topics that stay on", () => {
  it("events, reminders and payments cannot be switched off, the others can", async () => {
    for (const name of ["events", "reminders", "dues"]) expect((await topic(name, false)).body.error.code).toBe("topic_required");
    expect((await topic("squad", false)).status).toBe(200);
    expect(await rows("SELECT topic FROM notification_settings")).toEqual([{ topic: "squad" }]);
    expect((await api("/me/notifications", { cookie: ruiCookie })).body.required.sort()).toEqual(["dues", "events", "reminders"]);
  });

  it("parents cannot switch them off for a child either", async () => {
    const kid = await person("Téo", { lastName: "Matos" });
    await member(kid, await team("M14", "C"));
    await guardian(rui, kid);
    expect((await topic("events", false, kid)).body.error.code).toBe("topic_required");
  });

  it("a topic switched off earlier arrives again, and the choice comes back with the setting off", async () => {
    await required(false);
    expect((await topic("events", false)).status).toBe(200);
    expect(await recipientsForPersons(env.DB, [rui], "events", [squad])).toEqual([]);
    await required();
    expect(await recipientsForPersons(env.DB, [rui], "events", [squad])).toEqual([account]);
    expect((await api("/me/notifications", { cookie: ruiCookie })).body.persons[0].topics.events).toBe(true);
    await required(false);
    expect(await recipientsForPersons(env.DB, [rui], "events", [squad])).toEqual([]);
  });

  it("payments count only while the club uses the membership fees", async () => {
    await required(true, { dues: false });
    expect((await api("/me/notifications", { cookie: ruiCookie })).body.required.sort()).toEqual(["events", "reminders"]);
  });
});

describe("at least one way", () => {
  it("the last device cannot switch push off; with another device or an e-mail address it can", async () => {
    await push("phone");
    expect((await pushOff("phone")).body.error.code).toBe("last_way");
    await push("laptop");
    expect((await pushOff("laptop")).status).toBe(200);
    await email();
    expect((await pushOff("phone")).status).toBe(200);
    expect(await reach()).toEqual({ missing: false, canSetUp: true });
  });

  it("WhatsApp alone must keep trainings and payments; missing documents may go", async () => {
    await whatsapp(["reminders", "changes", "documents", "fees"]);
    expect((await kinds(["reminders", "changes", "fees"])).status).toBe(200);
    for (const list of [["reminders", "changes"], ["fees"], []]) expect((await kinds(list)).body.error.code).toBe("last_way");
    await push("phone");
    expect((await kinds([])).status).toBe(200);
    expect((await pushOff("phone")).body.error.code).toBe("last_way");
  });

  it("removing the number or address is always possible; then the app asks for another way", async () => {
    await whatsapp(["reminders", "changes", "documents", "fees"]);
    expect(await reach()).toEqual({ missing: false, canSetUp: true });
    expect((await api("/whatsapp/me", { method: "DELETE", cookie: ruiCookie })).status).toBe(200);
    expect(await reach()).toEqual({ missing: true, canSetUp: true });
  });

  it("an unconfirmed address does not count, nor e-mail while the club sends none", async () => {
    await exec("UPDATE accounts SET email = 'rui@example.org' WHERE id = ?", account);
    expect((await reach()).missing).toBe(true);
    await email();
    expect((await reach()).missing).toBe(false);
    await exec(`UPDATE app_meta SET value = '{"mode":"off","from":"","smtp":null}' WHERE key = 'mail'`);
    expect((await reach()).missing).toBe(true);
  });

  it("with nothing to set up but push, the app decides by the device", async () => {
    await exec("DELETE FROM app_meta WHERE key = 'whatsapp'");
    await exec(`UPDATE app_meta SET value = '{"mode":"off","from":"","smtp":null}' WHERE key = 'mail'`);
    expect(await reach()).toEqual({ missing: true, canSetUp: false });
  });
});

describe("e-mail as the only way", () => {
  const cancelled = () => notifyPersons(env, [rui], "events", () => ({ title: "Training cancelled", body: "Rain", url: "/termine/1" }), { teamIds: [squad] });

  it("carries changes to events too, but not to someone with push who did not ask for e-mail", async () => {
    await email();
    await cancelled();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([["rui@example.org", "Training cancelled"]]);
    await push("phone");
    await cancelled();
    expect(mails.length).toBe(1);
  });
});

describe("off, Kabine's default", () => {
  it("everything can be switched off and nobody is asked", async () => {
    await required(false);
    await push("phone");
    expect((await pushOff("phone")).status).toBe(200);
    expect((await topic("reminders", false)).status).toBe(200);
    expect(await reach()).toEqual({ missing: false, canSetUp: false });
    expect((await api("/me/notifications", { cookie: ruiCookie })).body.required).toEqual([]);
    await email();
    await notifyPersons(env, [rui], "events", () => ({ title: "Training cancelled", body: "Rain", url: "/termine/1" }), { teamIds: [squad] });
    expect(mails).toEqual([]);
  });

  it("only admins change it", async () => {
    expect((await api("/admin/club", { method: "PUT", cookie: ruiCookie, body: { notificationsRequired: false } })).status).toBe(403);
    expect((await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { notificationsRequired: false } })).body.notificationsRequired).toBe(false);
  });
});
