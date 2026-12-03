// Club setting chat (Administration → Club): switched off, the team chat disappears for everyone, its API answers 404,
// no chat pushes or notes go out; the messages stay and show again when it is back on
// (docs/dev/decisions.md, "Team chat off"). Names invented.
import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStub, postSystemMessage } from "../worker/domain/chat";
import { notifyPersons, type PushJob } from "../worker/domain/notify";
import { api, eventIn, exec, freshDb, loginAs, member, person, season, team } from "./helpers";

let squad: number;
let coach: number;
let rui: number;
let coachCookie: string;
let ruiCookie: string;
let adminCookie: string;
let pushes: PushJob[];

const switchChat = (chat: boolean, cookie = adminCookie) => api("/admin/club", { method: "PUT", cookie, body: { chat } });
const topicsOf = async (cookie: string) => (await api("/me/notifications", { cookie })).body.persons[0].topics as Record<string, boolean>;
const tags = () => pushes.map((p) => p.payload.tag);

function connectRequest(teamId: number, cookie: string) {
  return exports.default.fetch(
    new Request(`http://localhost:5173/api/chat/${teamId}/connect`, { headers: { upgrade: "websocket", cookie, origin: "http://localhost:5173" } }),
  );
}

/** Opens a team chat as the app does: the messages that arrive, and waiting for the next one of a type. */
async function openChat(teamId: number, cookie: string) {
  const res = await connectRequest(teamId, cookie);
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const messages: any[] = [];
  const waiters: (() => void)[] = [];
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  ws.addEventListener("message", (e) => {
    messages.push(JSON.parse(e.data as string));
    waiters.splice(0).forEach((w) => w());
  });
  const next = (type: string) =>
    new Promise<any>((resolve) => {
      const check = () => {
        const found = messages.find((m) => m.type === type && !m.seen);
        if (!found) return void waiters.push(check);
        found.seen = true;
        resolve(found);
      };
      check();
    });
  return { ws, next, closed, send: (data: unknown) => ws.send(JSON.stringify(data)) };
}

beforeEach(async () => {
  await freshDb();
  await season();
  squad = await team("Masculino XV", "Adults");
  coach = await person("Tânia", { lastName: "Lima" });
  rui = await person("Rui", { lastName: "Matos" });
  const admin = await person("Bia", { lastName: "Souza", admin: true });
  await member(coach, squad, "coach");
  await member(rui, squad);
  coachCookie = await loginAs(coach);
  ruiCookie = await loginAs(rui);
  adminCookie = await loginAs(admin);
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

describe("team chat off", () => {
  it("is on by default; only admins switch it", async () => {
    expect((await api("/club")).body.chat).toBe(true);
    expect((await api("/chat/rooms", { cookie: ruiCookie })).status).toBe(200);
    expect(await topicsOf(ruiCookie)).toMatchObject({ chat: true, mentions: true });

    for (const cookie of [coachCookie, ruiCookie]) expect((await switchChat(false, cookie)).status).toBe(403);
    expect((await api("/club")).body.chat).toBe(true);

    const res = await switchChat(false);
    expect(res.status).toBe(200);
    expect(res.body.chat).toBe(false);
    expect((await api("/club")).body.chat).toBe(false);
  });

  it("off: the chat API answers 404 like a switched-off module", async () => {
    await switchChat(false);
    const refused = [
      await api("/chat/rooms", { cookie: ruiCookie }),
      await api(`/chat/${squad}/optout`, { method: "PUT", cookie: ruiCookie, body: { optedOut: true } }),
      await api(`/chat/${squad}/mutes/${rui}`, { cookie: coachCookie, body: { muted: true } }),
      await api("/admin/broadcast", { cookie: adminCookie, body: { teamIds: [], text: "Churrasco no sábado", notify: true } }),
    ];
    for (const res of refused) expect(res).toMatchObject({ status: 404, body: { error: { code: "chat_off" } } });
    const socket = await connectRequest(squad, ruiCookie);
    expect(socket.status).toBe(404);
    expect(((await socket.json()) as any).error.code).toBe("chat_off");
    expect(pushes).toEqual([]);
  });

  it("off: open chats close, and no chat or mention pushes go out, not even for a message written just before", async () => {
    // On: a message gives the coach the bundled chat push once the room's alarm runs
    const r = await openChat(squad, ruiCookie);
    await r.next("hello");
    r.send({ type: "send", text: "Treino amanhã?" });
    await r.next("message");
    expect(await runDurableObjectAlarm(chatStub(env, squad))).toBe(true);
    expect(tags()).toEqual([`chat-${squad}`]);

    // Another message, then the club switches the chat off before its push is due
    pushes.length = 0;
    r.send({ type: "send", text: "Alguém leva as bolas?" });
    await r.next("message");
    await switchChat(false);
    expect(await r.closed).toBe(4004);
    expect(await runDurableObjectAlarm(chatStub(env, squad))).toBe(true);
    // Topics chat and mentions send nothing either, whoever asks for them
    const payload = { title: "Menção", body: "Tânia L.: @Rui M. bolas", url: `/chat/${squad}` };
    expect(await notifyPersons(env, [rui], "mentions", payload, { teamIds: [squad] })).toBe(0);
    expect(await notifyPersons(env, [rui], "chat", payload, { teamIds: [squad] })).toBe(0);
    expect(pushes).toEqual([]);
  });

  it("off: chat topics are not offered under Profile → Notifications; back on, they return with their setting", async () => {
    await api("/me/notifications", { method: "PUT", cookie: ruiCookie, body: { personId: rui, topic: "chat", enabled: false } });
    await switchChat(false);
    const off = await topicsOf(ruiCookie);
    expect(off).not.toHaveProperty("chat");
    expect(off).not.toHaveProperty("mentions");
    expect(off).toHaveProperty("events", true);

    await switchChat(true);
    expect(await topicsOf(ruiCookie)).toMatchObject({ chat: false, mentions: true });
  });

  it("off: no notes in the chat and no mentions on the app icon; back on, the messages are all there again", async () => {
    const r = await openChat(squad, ruiCookie);
    await r.next("hello");
    r.send({ type: "send", text: "Bom treino, pessoal" });
    await r.next("message");
    const c = await openChat(squad, coachCookie);
    await c.next("hello");
    c.send({ type: "send", text: "@Rui M. traz o apito", mentions: [rui] });
    await r.next("message");
    expect((await api("/badge", { cookie: ruiCookie })).body.mentions).toBe(1);

    await switchChat(false);
    await Promise.all([r.closed, c.closed]);
    expect((await api("/badge", { cookie: ruiCookie })).body).toMatchObject({ count: 0, mentions: 0 });
    // Cancelling an event and a module's note leave nothing in the chat
    const training = await eventIn(squad, 3);
    expect((await api(`/events/${training}/cancel`, { cookie: coachCookie, body: { reason: "Campo fechado" } })).status).toBe(200);
    await postSystemMessage(env, [squad], "Nova enquete: churrasco");

    await switchChat(true);
    expect((await api("/chat/rooms", { cookie: ruiCookie })).body.rooms).toMatchObject([{ teamId: squad, canRead: true }]);
    expect((await api("/badge", { cookie: ruiCookie })).body.mentions).toBe(1);
    const again = await openChat(squad, ruiCookie);
    const hello = await again.next("hello");
    expect(hello.messages.map((m: { kind: string; text: string }) => [m.kind, m.text])).toEqual([
      ["user", "Bom treino, pessoal"],
      ["user", "@Rui M. traz o apito"],
    ]);
    again.ws.close();
  });
});
