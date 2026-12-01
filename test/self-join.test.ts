// Players who add their own name through a team's player link (club setting selfJoin), and admins taking anyone in
// the club into a squad. Names invented.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveClub } from "../worker/domain/club";
import { type MailMessage, mailer } from "../worker/domain/email-login";
import { api, freshDb, loginAs, member, one, person, rows, season, team } from "./helpers";

let squad: number;
let coach: number;
let coachCookie: string;
let sent: MailMessage[];

const codeOf = (msg: MailMessage) => msg.subject.match(/\d{6}/)![0];

async function playerLink() {
  const res = await api(`/teams/${squad}/invites`, { cookie: coachCookie, body: { kind: "player" } });
  return String(res.body.url).split("#")[1]!;
}

/** Sets up the access with an e-mail code instead of a passkey (same path to the account). */
async function joinByCode(body: Record<string, unknown>) {
  sent.length = 0;
  const start = await api("/join/email", { body: { email: "novo@example.org", ...body } });
  if (start.status !== 200) return start;
  const res = await exports.default.fetch(
    new Request("http://localhost:5173/api/auth/email/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: start.body.requestId, code: codeOf(sent[0]!) }),
    }),
  );
  return { status: res.status, body: (await res.json()) as any };
}

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Masculino 7s", "Adults");
  coach = await person("Tânia", { lastName: "Lima" });
  await member(coach, squad, "coach");
  coachCookie = await loginAs(coach);
  sent = [];
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void sent.push(msg));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("players adding their own name", () => {
  it("off by default: the link offers no own name, and the server refuses one", async () => {
    const token = await playerLink();
    expect((await api("/join/info", { body: { token } })).body).toMatchObject({ kind: "player", selfJoin: false, persons: [] });
    const res = await api("/join/options", { body: { token, firstName: "Rui", lastName: "Matos" } });
    expect(res.status).toBe(400);
  });

  it("on: the player joins the team with their access; coaches are told in the protocol", async () => {
    await saveClub(env.DB, { selfJoin: true });
    const token = await playerLink();
    expect((await api("/join/info", { body: { token } })).body.selfJoin).toBe(true);
    const res = await joinByCode({ token, firstName: "Rui", lastName: "Matos" });
    expect(res.status).toBe(200);
    const rui = await one<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Rui' AND last_name = 'Matos'");
    expect(await rows("SELECT team_id, role FROM team_memberships WHERE person_id = ?", rui.id)).toEqual([{ team_id: squad, role: "player" }]);
    expect(await one("SELECT count(*) AS n FROM accounts WHERE person_id = ?", rui.id)).toEqual({ n: 1 });
    expect(await rows("SELECT action, team_id FROM audit_log WHERE person_id = ? AND action = 'self_joined'", rui.id)).toEqual([{ action: "self_joined", team_id: squad }]);
    // The same name again: taken now
    const again = await api("/join/options", { body: { token: await playerLink(), firstName: "rui", lastName: " MATOS " } });
    expect(again.body.error.code).toBe("person_taken");
  });

  it("a name already on the list is picked there, not added twice", async () => {
    await saveClub(env.DB, { selfJoin: true });
    const caio = await person("Caio", { lastName: "Reis" });
    await member(caio, squad);
    const token = await playerLink();
    const res = await api("/join/options", { body: { token, firstName: "Caio", lastName: "Reis" } });
    expect(res.body.error.code).toBe("name_listed");
    expect(await one("SELECT count(*) AS n FROM persons WHERE first_name = 'Caio'")).toEqual({ n: 1 });
  });
});

describe("taking existing people into a squad", () => {
  it("admins see everyone in the club, also without a team; coaches only players of matching teams", async () => {
    const admin = await person("Ana", { admin: true });
    const adminCookie = await loginAs(admin);
    const loose = await person("Elio", { lastName: "Sem Time" });
    const names = async (cookie: string) =>
      ((await api(`/teams/${squad}/player-candidates`, { cookie })).body.candidates as { person: { firstName: string } }[]).map((c) => c.person.firstName);
    expect(await names(adminCookie)).toEqual(expect.arrayContaining(["Ana", "Elio", "Tânia"]));
    expect(await names(coachCookie)).not.toContain("Elio");
    expect((await api(`/teams/${squad}/players/existing`, { cookie: coachCookie, body: { personId: loose } })).status).toBe(400);
    expect((await api(`/teams/${squad}/players/existing`, { cookie: adminCookie, body: { personId: loose } })).status).toBe(201);
    expect(await rows("SELECT role FROM team_memberships WHERE person_id = ? AND team_id = ?", loose, squad)).toEqual([{ role: "player" }]);
    expect(await names(adminCookie)).not.toContain("Elio");
  });
});
