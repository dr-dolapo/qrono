/**
 * Console phase 3 (PRD §13.4, §13.8): support access and view as customer, Numbers,
 * and NDPA data requests (export and deletion).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

const CONSOLE = "http://localhost:5175";
const OWNER = "dolapo@qrono.co.uk";
const HOUR = 60 * 60 * 1000;
let t: ReturnType<typeof createTestEnv>;
let teamId: string;
let ada: Browser;

class Staff extends Browser {
  call(method: string, path: string, body?: unknown) {
    return this.request(method, `/api/console${path}`, body, { Origin: CONSOLE });
  }
  get2 = (path: string) => this.call("GET", path);
  post2 = (path: string, body: unknown = {}) => this.call("POST", path, body);
}

async function signIn(email = OWNER, password = "a long staff password") {
  const b = new Staff(t.env);
  await b.post2("/auth/forgot-password", { email });
  await b.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password });
  expect((await b.post2("/auth/login", { email, password })).json.next).toBe("done");
  return b;
}

async function person(first: string, email: string) {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: first, lastName: "Okafor", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  return b;
}

const userId = (email: string) => (t.sqlite.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: string }).id;
const audit = () => t.sqlite.prepare("SELECT action, subject_id, reason FROM staff_audit_log ORDER BY rowid").all() as { action: string; subject_id: string | null; reason: string | null }[];

/** An event with one stage, two items, a person on the first, a comment and a broadcast. */
function seedEvent() {
  const by = userId("ada@example.com");
  const start = new Date(Date.now() + 3 * 24 * HOUR).toISOString();
  const end = new Date(Date.now() + 3 * 24 * HOUR + 2 * HOUR).toISOString();
  t.sqlite.prepare("INSERT INTO events (id, team_id, name, start_at, end_at, timezone, status, created_by) VALUES ('evt_1', ?, 'Carol service', ?, ?, 'Africa/Lagos', 'approved', ?)").run(teamId, start, end, by);
  t.sqlite.prepare("INSERT INTO stages (id, event_id, name, sort_order) VALUES ('stg_1', 'evt_1', 'Main hall', 0)").run();
  t.sqlite.prepare("INSERT INTO tasks (id, event_id, stage_id, title, sort_order, duration_minutes, status, planned_start_at) VALUES ('tsk_1', 'evt_1', 'stg_1', 'Opening prayer', 0, 5, 'upcoming', ?1), ('tsk_2', 'evt_1', 'stg_1', 'Choir', 1, 15, 'upcoming', ?1)").run(start);
  t.sqlite.prepare("INSERT INTO event_participants (id, event_id, user_id, response) VALUES ('par_1', 'evt_1', ?, 'acknowledged')").run(by);
  t.sqlite.prepare("INSERT INTO task_assignments (task_id, participant_id, roll_call_order) VALUES ('tsk_1', 'par_1', 0)").run();
  t.sqlite.prepare("INSERT INTO comments (id, task_id, author_id, body, event_status_at_post) VALUES ('cmt_1', 'tsk_1', ?, 'Keep it to 5 minutes please', 'approved')").run(by);
  t.sqlite.prepare("INSERT INTO broadcasts (id, event_id, sent_by, body, audience) VALUES ('brd_1', 'evt_1', ?, 'Doors open at 5', 'everyone')").run(by);
}

beforeEach(async () => {
  t = createTestEnv();
  t.env.CONSOLE_ORIGIN = CONSOLE;
  t.env.CONSOLE_KEY = "test-console-key";
  ada = await person("Ada", "ada@example.com");
  teamId = (await ada.post("/api/teams", { name: "Grace Chapel", timezone: "Africa/Lagos", heardAboutUs: "facebook", organisationType: "church", city: "Ibadan", state: "Oyo" })).json.team.id;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("support access and view as customer (PRD §13.4)", () => {
  it("is closed until support access is opened, which tells the team's Admins", async () => {
    seedEvent();
    const b = await signIn();
    expect((await b.get2(`/teams/${teamId}/customer`)).json).toMatchObject({ code: "support_access_required" });

    expect((await b.post2(`/teams/${teamId}/support-access`, { hours: 25, reason: "Program won't load" })).status).toBe(400);
    const res = await b.post2(`/teams/${teamId}/support-access`, { hours: 2, reason: "Program won't load for the Planner" });
    expect(res.status).toBe(201);
    expect((await b.post2(`/teams/${teamId}/support-access`, { hours: 2, reason: "again" })).status).toBe(409);

    // Ada (the team's Admin) is told, in her Inbox and by email.
    const inbox = (await ada.get("/api/me/inbox")).json.items;
    expect(inbox).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "support_access", title: "Qrono support is looking at your team" })]));
    expect(inbox.find((i: any) => i.kind === "support_access").body).toContain("Program won't load for the Planner");
    expect(t.emails.at(-1)).toMatchObject({ to: "ada@example.com", subject: "Qrono support is looking at your team" });

    const team = (await b.get2(`/teams/${teamId}`)).json;
    expect(team.supportAccess.mine).toMatchObject({ reason: "Program won't load for the Planner" });

    expect((await b.get2(`/teams/${teamId}/customer`)).json.events).toMatchObject([{ id: "evt_1", name: "Carol service", items: 2, people: 1 }]);
    const ev = (await b.get2(`/teams/${teamId}/customer/events/evt_1`)).json;
    expect(ev.stages).toMatchObject([
      {
        name: "Main hall",
        items: [
          { title: "Opening prayer", minutes: 5, people: [{ name: "Ada Okafor", response: "acknowledged" }], comments: [{ author: "Ada Okafor", body: "Keep it to 5 minutes please" }] },
          { title: "Choir", people: [] },
        ],
      },
    ]);
    expect(ev.broadcasts).toMatchObject([{ body: "Doors open at 5", sender: "Ada Okafor" }]);
    expect(audit().map((a) => a.action)).toEqual(expect.arrayContaining(["support_access.opened", "team.viewed_as_customer", "event.viewed_as_customer"]));

    // Another team's event isn't reachable through this access.
    expect((await b.get2(`/teams/${teamId}/customer/events/nope`)).status).toBe(404);
  });

  it("ends by itself after the time, or early", async () => {
    const b = await signIn();
    const res = await b.post2(`/teams/${teamId}/support-access`, { hours: 1, reason: "Checking a report" });
    expect((await b.get2(`/teams/${teamId}/customer`)).status).toBe(200);
    // An hour later (moved back in the database: the staff session itself ends after 30 idle minutes).
    t.sqlite.prepare("UPDATE support_access SET ends_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), res.json.access.id);
    expect((await b.get2(`/teams/${teamId}/customer`)).status).toBe(403);

    // A staff member who didn't open it can't use it, and only they (or an Owner) can end it.
    const second = await b.post2(`/teams/${teamId}/support-access`, { hours: 3, reason: "Second look" });
    expect(res.json.access.id).not.toBe(second.json.access.id);
    await b.post2("/staff", { firstName: "Tunde", lastName: "Bello", email: "tunde@qrono.co.uk", roles: ["support"] });
    const tunde = new Staff(t.env);
    await tunde.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password: "tunde's long password" });
    expect(t.emails.at(-1)!.to).toBe("tunde@qrono.co.uk");
    expect((await tunde.post2("/auth/login", { email: "tunde@qrono.co.uk", password: "tunde's long password" })).json.next).toBe("done");
    expect((await tunde.get2(`/teams/${teamId}/customer`)).status).toBe(403);
    expect((await tunde.post2(`/support-access/${second.json.access.id}/end`)).status).toBe(403);
    expect((await tunde.get2("/numbers")).status).toBe(403);
    expect((await tunde.get2("/data-requests")).status).toBe(403);

    expect((await b.post2(`/support-access/${second.json.access.id}/end`)).json).toEqual({ ended: true });
    expect((await b.get2(`/teams/${teamId}/customer`)).status).toBe(403);
  });
});

describe("Numbers", () => {
  it("counts sign-ups, first payments, recurring revenue and trial conversion", async () => {
    const now = new Date().toISOString();
    t.sqlite.prepare("UPDATE subscriptions SET plan_id = 'standard', status = 'active', first_paid_at = ?, current_period_end = ?, billing_cycle = 'monthly' WHERE team_id = ?").run(now, new Date(Date.now() + 20 * 24 * HOUR).toISOString(), teamId);
    t.sqlite.prepare("INSERT INTO payments (id, team_id, plan_id, billing_cycle, amount_kobo, currency, status, paid_at, provider_transaction_id, kind) VALUES ('pay_1', ?, 'standard', 'monthly', 1000000, 'NGN', 'succeeded', ?, 'paystack:1', 'new')").run(teamId, now);
    const b = await signIn();
    const res = await b.get2("/numbers");
    expect(res.status).toBe(200);
    expect(res.json.recurring).toMatchObject({ monthlyKobo: 1000000, payingTeams: 1, byPlan: { Standard: 1 } });
    expect(res.json.weeks).toHaveLength(12);
    expect(res.json.weeks.at(-1)).toMatchObject({ signups: 1, firstPayments: 1 });
    expect(res.json.months.at(-1)).toMatchObject({ totalKobo: 1000000, payments: 1 });
  });
});

describe("NDPA data requests", () => {
  it("exports everything held about a person, and records the request", async () => {
    seedEvent();
    const b = await signIn();
    expect((await b.post2(`/users/${userId("ada@example.com")}/export`, {})).status).toBe(400);
    const res = await b.post2(`/users/${userId("ada@example.com")}/export`, { askedVia: "Email from ada@example.com, replied from her account address" });
    expect(res.json.data).toMatchObject({
      account: { email: "ada@example.com", firstName: "Ada" },
      teams: [{ team: "Grace Chapel", role: "approver" }],
      partsInPrograms: [{ event: "Carol service", parts: "Opening prayer" }],
      comments: [{ body: "Keep it to 5 minutes please" }],
      broadcastsSent: [{ body: "Doors open at 5" }],
    });
    expect((await b.get2("/data-requests")).json.requests).toMatchObject([{ kind: "export", status: "done", user: { email: "ada@example.com" } }]);
    expect(audit().at(-1)).toMatchObject({ action: "user.data_exported" });
  });

  it("deletes an account, waiting for a handover when they're the last Admin of a team with people", async () => {
    const ben = await person("Ben", "ben@example.com");
    const invite = await ada.post(`/api/teams/${teamId}/invites`, { email: "ben@example.com", role: "member" });
    expect(invite.status).toBe(201);
    const token = t.emails.at(-1)!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];
    expect((await ben.post(`/api/invites/${token}/accept`)).status).toBeLessThan(300);

    const b = await signIn();
    const adaId = userId("ada@example.com");
    expect((await b.post2(`/users/${adaId}/delete`, { askedVia: "Asked by email", confirmEmail: "wrong@example.com" })).status).toBe(400);
    const blocked = await b.post2(`/users/${adaId}/delete`, { askedVia: "Asked by email", confirmEmail: "ADA@example.com" });
    expect(blocked.status).toBe(409);
    expect(blocked.json).toMatchObject({ code: "handover_needed", blockers: [{ teamName: "Grace Chapel" }] });
    expect((await b.get2("/data-requests")).json.requests).toMatchObject([{ kind: "deletion", status: "waiting" }]);

    // Ben's own account has no blockers: deleted at once.
    const benId = userId("ben@example.com");
    expect((await b.post2(`/users/${benId}/delete`, { askedVia: "Asked on WhatsApp, confirmed by email", confirmEmail: "ben@example.com" })).json).toMatchObject({ deleted: true });
    expect(t.sqlite.prepare("SELECT first_name, deleted_at FROM users WHERE id = ?").get(benId)).toMatchObject({ first_name: "Deleted" });
    expect((await ben.get("/api/me")).status).toBe(401);

    // Now Ada is alone on her team, so her waiting request goes through and closes.
    expect((await b.post2(`/users/${adaId}/delete`, { askedVia: "Asked by email", confirmEmail: "ada@example.com" })).json).toMatchObject({ deleted: true, teamsDeleted: 1 });
    const requests = (await b.get2("/data-requests")).json.requests;
    expect(requests.filter((r: any) => r.status === "waiting")).toEqual([]);
    expect(requests.find((r: any) => r.user.email === "ada@example.com")).toMatchObject({ status: "done", user: { deleted: true, name: null } });
    expect(audit().filter((a) => a.action === "user.deleted")).toHaveLength(2);
  });
});
