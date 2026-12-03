// Coming but can't play: a yes that says the person comes to a training or game without training or playing
// (docs/dev/decisions.md, "Coming but can't play"). Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushJob } from "../worker/domain/notify";
import { api, eventIn, exec, freshDb, loginAs, member, migrateRest, one, person, season, team, upgradeFrom } from "./helpers";

let squad: number;
let coach: number;
let coachCookie: string;
let rui: number;
let ruiCookie: string;
let pushes: PushJob[];

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const tagsFor = async (personId: number) => {
  const id = await accountOf(personId);
  return pushes.filter((p) => p.accountIds.includes(id)).map((p) => p.payload.tag);
};
const answer = (eventId: number, body: Record<string, unknown>, cookie = ruiCookie) =>
  api(`/events/${eventId}/responses`, { cookie, body: { personId: rui, ...body } });
const ruiAsCoachSees = async (eventId: number) =>
  ((await api(`/events/${eventId}`, { cookie: coachCookie })).body.participants as { person: { id: number }; status: string; cantPlay: boolean; reason: string | null }[]).find(
    (p) => p.person.id === rui,
  )!;

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Adultos", "Adults");
  coach = await person("Tânia", { lastName: "Lima" });
  rui = await person("Rui", { lastName: "Matos" });
  await member(coach, squad, "coach");
  await member(rui, squad);
  coachCookie = await loginAs(coach);
  ruiCookie = await loginAs(rui);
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

describe("coming but can't play", () => {
  it("is a yes with an optional reason: a count of its own, coaches see it apart", async () => {
    const id = await eventIn(squad, 5);
    const res = await answer(id, { status: "yes", cantPlay: true, reason: "Joelho" });
    expect(res.status).toBe(200);
    expect(res.body.mine[0]).toMatchObject({ status: "yes", cantPlay: true, canSayCantPlay: true, reason: "Joelho" });
    expect(await ruiAsCoachSees(id)).toMatchObject({ status: "yes", cantPlay: true, reason: "Joelho" });
    // Not among those available to train or play
    expect((await api(`/events/${id}`, { cookie: coachCookie })).body.counts).toMatchObject({ yes: 0, cantPlay: 1, no: 0, open: 0 });

    // Without a reason too
    await answer(id, { status: "yes", cantPlay: true });
    expect(await ruiAsCoachSees(id)).toMatchObject({ cantPlay: true, reason: null });
  });

  it("a plain yes or a decline ends it", async () => {
    const id = await eventIn(squad, 5);
    await answer(id, { status: "yes", cantPlay: true, reason: "Joelho" });
    await answer(id, { status: "yes" });
    expect(await ruiAsCoachSees(id)).toMatchObject({ status: "yes", cantPlay: false, reason: null });

    await answer(id, { status: "yes", cantPlay: true });
    await answer(id, { status: "no", reason: "Viagem" });
    expect(await ruiAsCoachSees(id)).toMatchObject({ status: "no", cantPlay: false, reason: "Viagem" });
    expect(await one("SELECT cant_play FROM responses WHERE event_id = ? AND person_id = ?", id, rui)).toEqual({ cant_play: 0 });
  });

  it("only with a yes, and only for trainings and games", async () => {
    const id = await eventIn(squad, 5);
    expect((await answer(id, { status: "no", reason: "Joelho", cantPlay: true })).body.error.code).toBe("cant_play_needs_yes");
    const party = await eventIn(squad, 6, { kind: "special", title: "Churrasco" });
    expect((await api(`/events/${party}`, { cookie: ruiCookie })).body.mine[0].canSayCantPlay).toBe(false);
    const res = await answer(party, { status: "yes", cantPlay: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("cant_play_not_here");
  });

  it("the coach can enter it for a player", async () => {
    const id = await eventIn(squad, 5);
    expect((await answer(id, { status: "yes", cantPlay: true }, coachCookie)).status).toBe(200);
    expect(await ruiAsCoachSees(id)).toMatchObject({ status: "yes", cantPlay: true });
  });

  it("after the deadline the coaches are told, before it nobody", async () => {
    const soon = await eventIn(squad, 1);
    await exec("UPDATE events SET decline_hours = 72 WHERE id = ?", soon);
    await answer(soon, { status: "yes", cantPlay: true, reason: "Joelho" });
    expect(await tagsFor(coach)).toEqual([`cant-play-${soon}`]);
    // Changing only the reason tells nobody again
    await answer(soon, { status: "yes", cantPlay: true, reason: "Joelho, melhorando" });
    expect(await tagsFor(coach)).toEqual([`cant-play-${soon}`]);

    pushes = [];
    const later = await eventIn(squad, 10);
    await answer(later, { status: "yes", cantPlay: true });
    expect(await tagsFor(coach)).toEqual([]);
  });

  it("games: nominated players say it, the squad page shows it", async () => {
    const game = await eventIn(squad, 5, { kind: "game", title: "Carioca – Niterói" });
    await exec("INSERT INTO nominations (event_id, person_id, is_helper) VALUES (?, ?, 0)", game, rui);
    await exec("UPDATE events SET squad_published_at = '2026-12-01T10:00:00Z' WHERE id = ?", game);
    expect((await answer(game, { status: "yes", cantPlay: true, reason: "Ombro" })).status).toBe(200);
    const squadPage = (await api(`/events/${game}/squad`, { cookie: coachCookie })).body as { candidates: { person: { id: number }; cantPlay: boolean; reason: string | null }[] };
    expect(squadPage.candidates.find((c) => c.person.id === rui)).toMatchObject({ cantPlay: true, reason: "Ombro" });
  });
});

describe("migration 202612021600_core_cant-play.sql", () => {
  it("existing answers stay plain", async () => {
    await upgradeFrom("202612021600_core_cant-play.sql");
    const p = await person("Rui");
    const t = await team("Adultos", "Adults");
    const e = await eventIn(t, 3);
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'yes', '2026-12-01T10:00:00Z')", e, p);
    await migrateRest();
    expect(await one("SELECT status, cant_play FROM responses WHERE event_id = ? AND person_id = ?", e, p)).toEqual({ status: "yes", cant_play: 0 });
  });
});
