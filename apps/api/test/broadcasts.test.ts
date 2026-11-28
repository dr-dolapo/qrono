import { beforeEach, describe, expect, it } from "vitest";
import { runCommand } from "../src/live/commands";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

let t: ReturnType<typeof createTestEnv>;
let ada: Browser; // Admin running the event
let chi: { browser: Browser; userId: string; participant: string }; // Member
let dayo: { browser: Browser; userId: string; participant: string }; // Member
let guest: string;
let eventId: string;

async function person(first: string, email: string): Promise<Browser> {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: first, lastName: "Test", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  return b;
}

const live = () => t.env.LIVE_EVENT as unknown as { alarms: Map<string, number | null>; deliveries: { userId: string; message: { broadcast: { body: string; realert: boolean } } }[] };

beforeEach(async () => {
  t = createTestEnv();
  ada = await person("Ada", "ada@example.com");
  const adaId = (await ada.get("/api/auth/me")).json.user.id;
  const teamId = (await ada.post("/api/teams", { name: "Events Team" })).json.team.id;
  eventId = (
    await ada.post(`/api/teams/${teamId}/events`, {
      name: "AGM",
      startAt: "2030-06-01T09:00:00.000Z",
      endAt: "2030-06-01T11:00:00.000Z",
      timezone: "Africa/Lagos",
    })
  ).json.event.id;

  async function member(first: string, email: string) {
    await ada.post(`/api/teams/${teamId}/invites`, { email, role: "member" });
    const invite = t.emails.at(-1)!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];
    const browser = await person(first, email);
    await browser.post(`/api/invites/${invite}/accept`);
    const userId = (await browser.get("/api/auth/me")).json.user.id as string;
    const participant = (await ada.post(`/api/events/${eventId}/participants`, { userId })).json.participantId as string;
    return { browser, userId, participant };
  }
  chi = await member("Chi", "chi@example.com");
  dayo = await member("Dayo", "dayo@example.com");
  guest = (await ada.post(`/api/events/${eventId}/participants`, { guestName: "Funmi", guestEmail: "funmi@example.com" })).json.participantId;
  await ada.post(`/api/events/${eventId}/tasks`, { title: "Opening", durationMinutes: 10, who: [{ userId: adaId }] });
  await ada.post(`/api/events/${eventId}/submit`, { approverIds: [adaId] });
  await ada.post(`/api/events/${eventId}/approve`);
});

const goLive = () => ada.post(`/api/events/${eventId}/live/start`);
const send = (body: object) => ada.post(`/api/events/${eventId}/broadcasts`, body);

describe("the event chat", () => {
  it("anyone on the team can post, before and during the event; it closes when the event is over", async () => {
    expect((await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Running 5 minutes late" })).status).toBe(201);
    expect((await send({ body: "No worries" })).status).toBe(201);
    const list = (await dayo.browser.get(`/api/events/${eventId}/broadcasts`)).json;
    expect(list.canSend).toBe(true);
    expect(list.messages.map((m: { body: string; sender: { name: string; role: string | null } }) => [m.sender.name, m.sender.role, m.body])).toEqual([
      ["Chi Test", null, "Running 5 minutes late"],
      ["Ada Test", "Admin", "No worries"],
    ]);
    await goLive();
    await ada.post(`/api/events/${eventId}/live/end`);
    expect((await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Thanks all" })).status).toBe(409);
  });

  it("Members not on the program can open the event and its chat; drafts stay hidden", async () => {
    const teamId = (await ada.get(`/api/events/${eventId}`)).json.event.teamId;
    await ada.post(`/api/teams/${teamId}/invites`, { email: "eze@example.com", role: "member" });
    const invite = t.emails.at(-1)!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];
    const eze = await person("Eze", "eze@example.com");
    await eze.post(`/api/invites/${invite}/accept`);
    expect((await eze.get(`/api/events/${eventId}`)).status).toBe(200);
    expect((await eze.post(`/api/events/${eventId}/broadcasts`, { body: "Can I help with chairs?" })).status).toBe(201);
    expect((await eze.get("/api/me/events")).json.events.map((e: { id: string }) => e.id)).toEqual([eventId]);
    const draft = (await ada.post(`/api/teams/${teamId}/events`, { name: "Planning", startAt: "2030-07-01T09:00:00.000Z", timezone: "UTC" })).json.event.id;
    expect((await eze.get(`/api/events/${draft}`)).status).toBe(404);
  });

  it("Admins' and Planners' messages are pushed to everyone on the program; Members' aren't pushed", async () => {
    await send({ body: "Speaker on in 5 minutes" });
    expect(live().deliveries.map((d) => d.userId).sort()).toEqual([chi.userId, dayo.userId].sort());
    const before = live().deliveries.length;
    await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "On my way" });
    expect(live().deliveries.length).toBe(before);
  });

  it("keeps messages short", async () => {
    expect((await send({ body: "x".repeat(1001) })).status).toBe(400);
    expect((await send({ body: "   " })).status).toBe(400);
  });

  it("the sender or a team Admin can remove a message; others can't", async () => {
    const id = (await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Oops, wrong event" })).json.broadcast.id;
    expect((await dayo.browser.request("DELETE", `/api/events/${eventId}/broadcasts/${id}`)).status).toBe(403);
    expect((await chi.browser.request("DELETE", `/api/events/${eventId}/broadcasts/${id}`)).status).toBe(200);
    const id2 = (await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Something rude" })).json.broadcast.id;
    expect((await ada.request("DELETE", `/api/events/${eventId}/broadcasts/${id2}`)).status).toBe(200);
    const list = (await dayo.browser.get(`/api/events/${eventId}/broadcasts`)).json.messages;
    expect(list.map((m: { removed: boolean; body: string | null }) => [m.removed, m.body])).toEqual([
      [true, null],
      [true, null],
    ]);
  });

  it("reporting tells the team's Admins and emails Qrono", async () => {
    const id = (await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Something rude" })).json.broadcast.id;
    expect((await chi.browser.post(`/api/events/${eventId}/broadcasts/${id}/report`, {})).status).toBe(400); // not your own
    t.emails.length = 0;
    expect((await dayo.browser.post(`/api/events/${eventId}/broadcasts/${id}/report`, { reason: "Offensive" })).status).toBe(201);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.emails.map((e) => e.to)).toEqual(["support@qrono.co.uk"]);
    expect(t.emails[0]!.text).toContain("Something rude");
    const note = t.sqlite.prepare("SELECT kind, title FROM inbox_notes WHERE kind = 'message_reported'").all();
    expect(note).toEqual([{ kind: "message_reported", title: "A message was reported in AGM" }]);
  });

  it("blocking hides that person's messages for me, everywhere, until I unblock them; they aren't pushed to me", async () => {
    const teamId = (await ada.get(`/api/events/${eventId}`)).json.event.teamId;
    await chi.browser.post(`/api/events/${eventId}/broadcasts`, { body: "Hello from Chi" });
    expect((await dayo.browser.post("/api/me/blocks", { userId: chi.userId })).status).toBe(201);
    expect((await dayo.browser.post("/api/me/blocks", { userId: dayo.userId })).status).toBe(400);
    expect((await dayo.browser.get(`/api/events/${eventId}/broadcasts`)).json.messages).toEqual([]);
    expect((await ada.get(`/api/events/${eventId}/broadcasts`)).json.messages).toHaveLength(1);
    expect((await dayo.browser.get("/api/me/blocks")).json.blocked).toEqual([{ userId: chi.userId, name: "Chi Test" }]);

    // Dayo blocked Ada too: Ada's messages aren't pushed to Dayo.
    const adaId = (await ada.get("/api/auth/me")).json.user.id;
    await dayo.browser.post("/api/me/blocks", { userId: adaId });
    await send({ body: "Doors open" });
    expect(live().deliveries.map((d) => d.userId)).toEqual([chi.userId]);

    await dayo.browser.request("DELETE", `/api/me/blocks/${chi.userId}`);
    expect((await dayo.browser.get(`/api/events/${eventId}/broadcasts`)).json.messages.map((m: { body: string }) => m.body)).toEqual(["Hello from Chi"]);
    void teamId;
  });
});

describe("replies (QR041, QR042)", () => {
  let broadcastId: string;
  beforeEach(async () => {
    await goLive();
    broadcastId = (await send({ body: "Speaker on in 5 minutes" })).json.broadcast.id;
  });
  const reply = (who: Browser, response: string) => who.post(`/api/events/${eventId}/broadcasts/${broadcastId}/respond`, { response });

  it("recipients can still reply (older app versions)", async () => {
    expect((await reply(chi.browser, "acknowledged")).status).toBe(200);
    expect((await reply(dayo.browser, "done")).status).toBe(200);
    const mine = await chi.browser.get(`/api/events/${eventId}/broadcasts`);
    expect(mine.json.broadcasts).toEqual([expect.objectContaining({ body: "Speaker on in 5 minutes", sentBy: "Ada Test" })]);
  });

  it("people who didn't receive it can't reply", async () => {
    expect((await reply(ada, "acknowledged")).status).toBe(404);
  });

  it("snooze comes back after 3 minutes", async () => {
    const before = Date.now();
    const res = await reply(chi.browser, "snoozed");
    const until = Date.parse(res.json.snoozeUntil);
    expect(until - before).toBeGreaterThanOrEqual(3 * 60_000 - 1000);
    expect(until - before).toBeLessThanOrEqual(3 * 60_000 + 1000);
    // The room will wake up for it.
    expect(live().alarms.get(eventId)).toBe(until);

    // 3 minutes later the room wakes, re-alerts Chi, and the reply resets.
    await runCommand(t.env.DB, eventId, { action: "tick", by: null }, until + 1);
    const row = t.sqlite.prepare("SELECT response, snooze_until, snooze_count FROM broadcast_receipts WHERE user_id = ?").get(chi.userId);
    expect(row).toEqual({ response: "none", snooze_until: null, snooze_count: 1 });
  });

  it("re-alerts carry the original message", async () => {
    await reply(chi.browser, "snoozed");
    const until = Date.parse(t.sqlite.prepare("SELECT snooze_until FROM broadcast_receipts WHERE user_id = ?").get(chi.userId)!.snooze_until as string);
    const result = await runCommand(t.env.DB, eventId, { action: "tick", by: null }, until + 1);
    expect(result.deliveries).toEqual([{ userId: chi.userId, message: expect.objectContaining({ broadcast: expect.objectContaining({ body: "Speaker on in 5 minutes", realert: true }) }) }]);
    expect(result.broadcastsChanged).toBe(true);
  });

  it("replies close when the event ends", async () => {
    await ada.post(`/api/events/${eventId}/live/end`);
    expect((await reply(chi.browser, "acknowledged")).status).toBe(409);
  });
});
