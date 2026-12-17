// WhatsApp alerts: settings, confirming a number, alerts through the notification channel. Meta is never called: the
// transport is replaced. Invented names only.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { sendDeadlineReminders } from "../../../worker/cron";
import { saveClub } from "../../../worker/domain/club";
import { addDays, localToInstant, todayLocal } from "../../../worker/lib/time";
import { api, eventIn, exec, freshDb, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { normalizeNumber } from "../../../shared/phone";
import { transport } from "../worker/settings";
import type { GraphConfig, TemplateMessage } from "../worker/graph";
import whatsapp from "../worker";

let sent: { config: GraphConfig; to: string; msg: TemplateMessage }[];
let squad: number;
let adminCookie: string;
let rui: number;
let ruiCookie: string;
let coach: number;
let coachCookie: string;

const SETTINGS = {
  phoneNumberId: "123456789012345",
  token: "EAAG-test-token-of-a-system-user-0123456789",
  language: "pt_BR",
  templates: { reminder: "lembrete_resposta", cancelled: "evento_cancelado", changed: "evento_alterado", documents: "documentos_pendentes", code: "codigo_verificacao" },
};

/** Adds and confirms a number for the signed-in person, reading the code from the sent message. */
async function confirmNumber(cookie: string, phone: string) {
  sent.length = 0;
  const start = await api("/whatsapp/me", { cookie, body: { phone, consent: true } });
  expect(start.status).toBe(200);
  const code = sent[0]!.msg.body[0]!;
  expect((await api("/whatsapp/me/confirm", { cookie, body: { code } })).status).toBe(200);
  sent.length = 0;
}

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, whatsapp: true }, country: "BR" });
  squad = await team("Adultos", "Adults");
  const admin = await person("Ana", { admin: true });
  adminCookie = await loginAs(admin);
  rui = await person("Rui", { lastName: "Matos" });
  coach = await person("Tânia", { lastName: "Lima" });
  await member(rui, squad);
  await member(coach, squad, "coach");
  ruiCookie = await loginAs(rui);
  coachCookie = await loginAs(coach);
  sent = [];
  vi.spyOn(transport, "send").mockImplementation(async (config, to, msg) => void sent.push({ config, to, msg }));
  expect((await api("/whatsapp/admin", { method: "PUT", cookie: adminCookie, body: SETTINGS })).status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WhatsApp settings and numbers", () => {
  it("only admins set it up; the token is stored encrypted and never shown", async () => {
    expect((await api("/whatsapp/admin", { cookie: ruiCookie })).status).toBe(403);
    const view = (await api("/whatsapp/admin", { cookie: adminCookie })).body;
    expect(view).toMatchObject({ phoneNumberId: SETTINGS.phoneNumberId, hasToken: true, confirmedNumbers: 0 });
    expect(JSON.stringify(view)).not.toContain(SETTINGS.token);
    const stored = await one<{ value: string }>("SELECT value FROM app_meta WHERE key = 'whatsapp'");
    expect(stored.value).not.toContain(SETTINGS.token);
  });

  it("a number gets alerts only once confirmed with the code sent to it", async () => {
    expect(normalizeNumber("(21) 99999-1234", "55")).toBe("+5521999991234");
    expect(normalizeNumber("5521999991234", "55")).toBe("+5521999991234"); // typed with the calling code, without +
    expect(normalizeNumber("12", "55")).toBeNull();
    const start = await api("/whatsapp/me", { cookie: ruiCookie, body: { phone: "(21) 99999-1234", consent: true } });
    expect(start.body.phone).toBe("+5521999991234");
    expect(sent[0]).toMatchObject({ to: "+5521999991234", msg: { name: "codigo_verificacao", language: "pt_BR" } });
    expect((await api("/whatsapp/me", { cookie: ruiCookie })).body).toMatchObject({ available: true, phone: "+5521999991234", confirmed: false });
    expect((await api("/whatsapp/me/confirm", { cookie: ruiCookie, body: { code: "000000" === sent[0]!.msg.body[0] ? "111111" : "000000" } })).body.error.code).toBe("wrong_code");
    expect((await api("/whatsapp/me/confirm", { cookie: ruiCookie, body: { code: sent[0]!.msg.body[0] } })).status).toBe(200);
    expect((await api("/whatsapp/me", { cookie: ruiCookie })).body.confirmed).toBe(true);
    // Consent is required
    expect((await api("/whatsapp/me", { cookie: coachCookie, body: { phone: "+5521988887777" } })).status).toBe(400);
  });

  it("a code that was sent can still be entered after the app was closed, until it runs out", async () => {
    const codeSent = async () => (await api("/whatsapp/me", { cookie: ruiCookie })).body.codeSent;
    expect(await codeSent()).toBe(false);
    await api("/whatsapp/me", { cookie: ruiCookie, body: { phone: "+5521999991234", consent: true } });
    const code = sent[0]!.msg.body[0]!;
    const view = await api("/whatsapp/me", { cookie: ruiCookie });
    expect(view.body).toMatchObject({ phone: "+5521999991234", confirmed: false, codeSent: true });
    expect(JSON.stringify(view.body)).not.toContain(code);
    await exec("UPDATE whatsapp_numbers SET code_attempts = 5");
    expect(await codeSent()).toBe(false);
    await exec("UPDATE whatsapp_numbers SET code_attempts = 0, code_expires_at = '2026-01-01T00:00:00.000Z'");
    expect(await codeSent()).toBe(false);
    await api("/whatsapp/me", { cookie: ruiCookie, body: { phone: "+5521999991234", consent: true } });
    expect(await codeSent()).toBe(true);
    await api("/whatsapp/me/confirm", { cookie: ruiCookie, body: { code: sent[1]!.msg.body[0] } });
    expect(await codeSent()).toBe(false);
  });

  it("the test message is the club's own code template, to the admin's confirmed number only", async () => {
    const test = (cookie: string) => api("/whatsapp/admin/test", { method: "POST", cookie });
    expect((await test(ruiCookie)).status).toBe(403);
    expect((await test(adminCookie)).body.error.code).toBe("no_own_number");
    expect(sent).toEqual([]);

    await confirmNumber(adminCookie, "+5521977776666");
    const templates = { ...SETTINGS.templates, code: "codigo_do_clube" };
    await api("/whatsapp/admin", { method: "PUT", cookie: adminCookie, body: { ...SETTINGS, templates } });
    expect((await test(adminCookie)).status).toBe(200);
    // Not Meta's "hello_world": it only goes out from Meta's own test numbers
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "+5521977776666", msg: { name: "codigo_do_clube", language: "pt_BR", body: ["000000"], button: "000000" } });
    // The sample code confirms nothing and leaves the number as it is
    expect((await api("/whatsapp/me/confirm", { cookie: adminCookie, body: { code: "000000" } })).body.error.code).toBe("no_code");
    expect((await api("/whatsapp/me", { cookie: adminCookie })).body.confirmed).toBe(true);
  });
});

describe("alerts on WhatsApp", () => {
  it("deadline reminder: the reminder template with the player's name and a link to the event", async () => {
    await confirmNumber(ruiCookie, "+5521999991234");
    await exec("UPDATE teams SET responses_required = 1 WHERE id = ?", squad);
    const id = await eventIn(squad, 2);
    await exec("UPDATE events SET decline_hours = 30 WHERE id = ?", id);
    await sendDeadlineReminders(env, localToInstant(`${addDays(todayLocal(), 1)}T08:00`));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("+5521999991234");
    expect(sent[0]!.msg).toMatchObject({ name: "lembrete_resposta", language: "pt_BR", button: `termine/${id}` });
    expect(sent[0]!.msg.body[0]).toBe("Rui");
    expect(sent[0]!.msg.body[1]).toBe("Treino");
  });

  it("cancellation goes to players who chose it; switched off, nothing comes", async () => {
    await confirmNumber(ruiCookie, "+5521999991234");
    const id = await eventIn(squad, 3);
    expect((await api(`/events/${id}/cancel`, { cookie: coachCookie, body: { reason: "Chuva forte" } })).status).toBe(200);
    expect(sent.map((s) => [s.msg.name, s.msg.body[2]])).toEqual([["evento_cancelado", "Chuva forte"]]);

    sent.length = 0;
    await api("/whatsapp/me/kinds", { method: "PUT", cookie: ruiCookie, body: { kinds: ["reminders"] } });
    const other = await eventIn(squad, 4);
    await api(`/events/${other}/cancel`, { cookie: coachCookie, body: { reason: "Campo fechado" } });
    expect(sent).toEqual([]);
  });

  it("nothing goes out while the module is off or the number is not confirmed", async () => {
    await api("/whatsapp/me", { cookie: ruiCookie, body: { phone: "+5521999991234", consent: true } });
    sent.length = 0;
    const id = await eventIn(squad, 3);
    await api(`/events/${id}/cancel`, { cookie: coachCookie, body: { reason: "Chuva" } });
    expect(sent).toEqual([]);

    await confirmNumber(ruiCookie, "+5521999991234");
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, whatsapp: false } });
    const other = await eventIn(squad, 4);
    await api(`/events/${other}/cancel`, { cookie: coachCookie, body: { reason: "Chuva" } });
    expect(sent).toEqual([]);
  });

  it("leaving the club removes the number", async () => {
    await confirmNumber(ruiCookie, "+5521999991234");
    await env.DB.batch(whatsapp.personLeaves!(env.DB, rui, `${todayLocal()}T00:00`));
    expect(await rows("SELECT * FROM whatsapp_numbers")).toEqual([]);
  });
});

describe("migration 202612012109_whatsapp_numbers.sql", () => {
  it("adds the empty table to an existing club", async () => {
    await upgradeFrom("202612012109_whatsapp_numbers.sql");
    await migrateRest();
    expect(await rows("SELECT * FROM whatsapp_numbers")).toEqual([]);
  });
});
