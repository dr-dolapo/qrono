/** Inbox notes go out of date: once their moment passes they move to Archived as "expired". */
import { beforeEach, describe, expect, it } from "vitest";
import { noteUntil } from "../src/inbox";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

let t: ReturnType<typeof createTestEnv>;
let ada: Browser;
let adaId: string;
let teamId: string;
const H = 60 * 60 * 1000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

beforeEach(async () => {
  t = createTestEnv();
  ada = new Browser(t.env);
  await ada.post("/api/auth/signup", { firstName: "Ada", lastName: "Test", email: "ada@example.com", password: "correct horse battery" });
  await ada.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  adaId = (await ada.get("/api/auth/me")).json.user.id;
  teamId = (await ada.post("/api/teams", { name: "Events Team", timezone: "Africa/Lagos" })).json.team.id;
});

function event(id: string, startIn: number, endIn: number, status: string) {
  t.sqlite.prepare("INSERT INTO events (id, team_id, name, start_at, end_at, timezone, status, created_by) VALUES (?, ?, ?, ?, ?, 'Africa/Lagos', ?, ?)").run(id, teamId, `Event ${id}`, iso(startIn), iso(endIn), status, adaId);
}
function note(id: string, kind: string, eventId: string | null) {
  t.sqlite.prepare("INSERT INTO inbox_notes (id, user_id, team_id, event_id, kind, title, body) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, adaId, teamId, eventId, kind, `Note ${id}`, "body");
}

describe("notes that go out of date", () => {
  it("keeps notes whose moment is still ahead, with when they stop mattering", async () => {
    event("e_soon", 2 * H, 4 * H, "approved");
    event("e_draft", 48 * H, 50 * H, "draft");
    note("n_part", "part_added", "e_soon");
    note("n_back", "program_returned", "e_draft");
    note("n_report", "message_reported", null);
    const { items, unread } = (await ada.get("/api/me/inbox")).json;
    const byKey = Object.fromEntries(items.map((i: any) => [i.key, i]));
    expect(byKey["note:n_part"].until).toMatchObject({ reason: "start" });
    expect(byKey["note:n_back"].until).toMatchObject({ reason: "resend" });
    expect(byKey["note:n_report"].until).toBeNull();
    expect(unread).toBe(3);
  });

  it("moves passed ones to Archived as expired, and stops counting them", async () => {
    event("e_past", -8 * H, -6 * H, "past");
    event("e_started", -1 * H, 1 * H, "live");
    event("e_sent", 24 * H, 26 * H, "review");
    note("n_due", "start_due", "e_past"); // "due to start" for an event that's over
    note("n_eve", "eve_ready", "e_started"); // "tomorrow is ready" once it's started
    note("n_back", "program_returned", "e_sent"); // sent back, then sent again
    note("n_keep", "message_reported", null);
    const res = (await ada.get("/api/me/inbox")).json;
    expect(res.items.map((i: any) => i.key)).toEqual(["note:n_keep"]);
    expect(res.unread).toBe(1);
    // Older apps get "dismissed"; the new one asks for "expired".
    expect((await ada.get("/api/me/inbox/archive")).json.items.every((a: any) => a.outcome === "dismissed")).toBe(true);
    const archived = (await ada.get("/api/me/inbox/archive?expired=1")).json.items;
    expect(archived.map((a: any) => [a.key, a.outcome]).sort()).toEqual([
      ["note:n_back", "expired"],
      ["note:n_due", "expired"],
      ["note:n_eve", "expired"],
    ]);
    // Done once: the next look doesn't archive them again.
    expect((await ada.get("/api/me/inbox")).json.items).toHaveLength(1);
  });

  it("works out each kind's cut-off", () => {
    const now = new Date().toISOString();
    const ev = { start_at: iso(H), end_at: iso(3 * H), status: "approved" };
    expect(noteUntil("start_due", ev, now)).toMatchObject({ at: ev.end_at, reason: "end", expired: false });
    expect(noteUntil("start_due", { ...ev, status: "live" }, now)?.expired).toBe(true);
    expect(noteUntil("part_changed", ev, now)).toMatchObject({ at: ev.start_at, reason: "start", expired: false });
    expect(noteUntil("program_returned", ev, now)?.expired).toBe(true); // not a draft any more
    expect(noteUntil("support_access", ev, now)).toBeNull();
  });
});
