// How the club reaches each person (push, e-mail, WhatsApp): on the team page for coaches and in the registration
// form's answers and export for admins. Yes or no only, never an address or number. Invented names only.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../shared/modules";
import { saveClub } from "../worker/domain/club";
import { api, exec, freshDb, loginAs, member, one, person, season, team } from "./helpers";

let squad: number;
let adminCookie: string;
let coachCookie: string;
let rui: number;
let caio: number;
let lia: number;

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, forms: true, whatsapp: true }, country: "BR" });
  squad = await team("Adultos", "Adults");
  const admin = await person("Ana", { lastName: "Souza", admin: true });
  const coach = await person("Tânia", { lastName: "Lima" });
  rui = await person("Rui", { lastName: "Matos" });
  caio = await person("Caio", { lastName: "Reis" });
  lia = await person("Lia", { lastName: "Costa" });
  for (const p of [rui, caio, lia]) await member(p, squad);
  await member(coach, squad, "coach");
  adminCookie = await loginAs(admin);
  coachCookie = await loginAs(coach);
  for (const p of [rui, caio, lia]) await loginAs(p);
  // Rui: push. Caio: a confirmed e-mail address and WhatsApp. Lia: nothing.
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example/rui', 'k', 'a')", await accountOf(rui));
  await exec("UPDATE accounts SET email = 'caio@example.org', email_verified_at = '2026-11-01T10:00:00Z' WHERE person_id = ?", caio);
  await exec(`INSERT INTO app_meta (key, value) VALUES ('mail', '{"mode":"cloudflare","from":"clube@example.org","smtp":null}')`);
  await exec(`INSERT INTO app_meta (key, value) VALUES ('whatsapp', '{"phoneNumberId":"123456789012345","tokenSealed":"sealed","language":"pt_BR"}')`);
  await exec(
    "INSERT INTO whatsapp_numbers (account_id, phone, consent_at, verified_at) VALUES (?, '+5521999991234', '2026-11-01T10:00:00Z', '2026-11-01T10:05:00Z')",
    await accountOf(caio),
  );
});

const teamReach = async () => {
  const body = (await api(`/teams/${squad}`, { cookie: coachCookie })).body as { players: { person: { id: number }; reach: unknown }[] };
  return Object.fromEntries(body.players.map((p) => [p.person.id, p.reach]));
};

describe("how the club reaches each person", () => {
  it("coaches see push, e-mail and WhatsApp per player, never the address or number", async () => {
    const res = await api(`/teams/${squad}`, { cookie: coachCookie });
    expect(JSON.stringify(res.body)).not.toContain("caio@example.org");
    expect(JSON.stringify(res.body)).not.toContain("+5521999991234");
    expect(await teamReach()).toEqual({
      [rui]: { push: true, email: false, channels: [] },
      [caio]: { push: false, email: true, channels: ["WhatsApp"] },
      [lia]: { push: false, email: false, channels: [] },
    });
  });

  it("e-mail counts only while the club sends e-mail; WhatsApp only while it is set up and on", async () => {
    await exec(`UPDATE app_meta SET value = '{"mode":"off","from":"","smtp":null}' WHERE key = 'mail'`);
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, forms: true, whatsapp: false } });
    expect((await teamReach())[caio]).toEqual({ push: false, email: false, channels: [] });
  });

  it("an unconfirmed WhatsApp number does not count", async () => {
    await exec("UPDATE whatsapp_numbers SET verified_at = NULL");
    expect((await teamReach())[caio]).toEqual({ push: false, email: true, channels: [] });
  });

  it("the registration form's answers and export show it to admins", async () => {
    const id = (await api("/forms/admin", { cookie: adminCookie, body: { title: "Inscrição" } })).body.id as number;
    await api(`/forms/admin/${id}`, {
      method: "PUT",
      cookie: adminCookie,
      body: { title: "Inscrição", fields: [{ key: "pos", type: "text", label: "Posição" }], teamIds: null, dueOn: null, isOpen: true },
    });
    const rows = (await api(`/forms/admin/${id}`, { cookie: adminCookie })).body.rows as { person: { id: number }; reach: unknown }[];
    expect(rows.find((r) => r.person.id === caio)!.reach).toEqual({ push: false, email: true, channels: ["WhatsApp"] });

    const res = await exports.default.fetch(new Request(`http://localhost:5173/api/forms/admin/${id}/export`, { headers: { cookie: adminCookie } }));
    const lines = (await res.text()).replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toMatch(/,Push,E-[Mm]ail,WhatsApp$/);
    expect(lines.find((l) => l.startsWith("Rui Matos"))).toMatch(/,✓,,$/);
    expect(lines.find((l) => l.startsWith("Caio Reis"))).toMatch(/,,✓,✓$/);
    expect(lines.find((l) => l.startsWith("Lia Costa"))).toMatch(/,,,$/);
  });
});
