/**
 * The Console's pages and safe actions (PRD §13.5): search, Team, Person, Payments,
 * Operations and Staff. Every view and every action is in the audit log, with a reason.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tracked } from "../src/jobRuns";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";
import { PAYSTACK_SECRET, PAYSTACK_WEBHOOK_SECRET, fakePaystack } from "./helpers/paystack";

const CONSOLE = "http://localhost:5175";
const OWNER = "dolapo@qrono.co.uk";
const PASSWORD = "a long staff password";
const DAY = 24 * 60 * 60 * 1000;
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

async function signIn(email = OWNER, password = PASSWORD) {
  const b = new Staff(t.env);
  await b.post2("/auth/forgot-password", { email });
  await b.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password });
  expect((await b.post2("/auth/login", { email, password })).json.next).toBe("done");
  return b;
}

const audit = () => t.sqlite.prepare("SELECT action, subject_id, reason FROM staff_audit_log ORDER BY rowid").all() as { action: string; subject_id: string | null; reason: string | null }[];
const sub = () => t.sqlite.prepare("SELECT * FROM subscriptions WHERE team_id = ?").get(teamId) as Record<string, any>;
const adaId = () => (t.sqlite.prepare("SELECT id FROM users WHERE email = 'ada@example.com'").get() as { id: string }).id;

beforeEach(async () => {
  t = createTestEnv();
  t.env.CONSOLE_ORIGIN = CONSOLE;
  t.env.CONSOLE_KEY = "test-console-key";
  ada = new Browser(t.env);
  await ada.post("/api/auth/signup", { firstName: "Ada", lastName: "Okafor", email: "ada@example.com", password: "correct horse battery" });
  await ada.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  teamId = (await ada.post("/api/teams", { name: "Grace Chapel", timezone: "Africa/Lagos", heardAboutUs: "facebook", organisationType: "church", city: "Ibadan", state: "Oyo" })).json.team.id;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("search and pages", () => {
  it("finds teams, people and events, and records the search", async () => {
    const b = await signIn();
    expect((await b.get2("/search?q=g")).json.teams).toEqual([]);
    const res = await b.get2("/search?q=grace");
    expect(res.json.teams).toMatchObject([{ id: teamId, name: "Grace Chapel" }]);
    expect((await b.get2("/search?q=ada@ex")).json.users).toMatchObject([{ name: "Ada Okafor", email: "ada@example.com" }]);
    // LIKE wildcards are taken literally.
    expect((await b.get2("/search?q=%25%25")).json.teams).toEqual([]);
    expect(audit().filter((a) => a.action === "search")).toHaveLength(3);
  });

  it("shows a team's plan, members and history, and records that it was viewed", async () => {
    const b = await signIn();
    const res = await b.get2(`/teams/${teamId}`);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      team: { name: "Grace Chapel", city: "Ibadan", type: "church" },
      billing: { status: "trialing", plan: { id: "trial" } },
      peopleUsed: 1,
      members: [{ name: "Ada Okafor", role: "approver", status: "active" }],
      salesAgent: null,
    });
    expect(audit().at(-1)).toMatchObject({ action: "team.view", subject_id: teamId });
    expect((await b.get2("/teams/nope")).status).toBe(404);
    expect((await b.get2("/teams")).json.teams).toMatchObject([{ id: teamId, members: 1, status: "trialing" }]);
  });

  it("shows a person's teams and sign-ins", async () => {
    const b = await signIn();
    const res = await b.get2(`/users/${adaId()}`);
    expect(res.json).toMatchObject({ user: { email: "ada@example.com", verified: true }, teams: [{ name: "Grace Chapel", role: "approver" }] });
    expect(res.json.sessions.length).toBe(1);
    expect(audit().at(-1)).toMatchObject({ action: "user.view", subject_id: adaId() });
  });

  it("needs a signed-in staff member", async () => {
    const anon = new Staff(t.env);
    expect((await anon.get2(`/teams/${teamId}`)).status).toBe(401);
    expect((await anon.get2("/search?q=grace")).status).toBe(401);
  });
});

describe("safe actions (each with a reason)", () => {
  it("extends a trial, then a paid period", async () => {
    const b = await signIn();
    expect((await b.post2(`/teams/${teamId}/extend`, { days: 7 })).status).toBe(400);
    const before = Date.parse(sub().trial_ends_at);
    const res = await b.post2(`/teams/${teamId}/extend`, { days: 7, reason: "Pastor travelling, asked for more time" });
    expect(res.status).toBe(200);
    expect(Date.parse(sub().trial_ends_at) - before).toBe(7 * DAY);
    expect(audit().at(-1)).toMatchObject({ action: "team.trial_extended", subject_id: teamId, reason: "Pastor travelling, asked for more time" });

    const end = new Date(Date.now() + 3 * DAY).toISOString();
    t.sqlite.prepare("UPDATE subscriptions SET plan_id = 'starter', status = 'active', first_paid_at = ?, current_period_end = ? WHERE team_id = ?").run(new Date().toISOString(), end, teamId);
    await b.post2(`/teams/${teamId}/extend`, { days: 10, reason: "Paystack outage on renewal day" });
    expect(Date.parse(sub().current_period_end) - Date.parse(end)).toBe(10 * DAY);
    expect(audit().at(-1)).toMatchObject({ action: "team.period_extended" });
  });

  it("gives a plan free for a set time", async () => {
    const b = await signIn();
    const res = await b.post2(`/teams/${teamId}/free-plan`, { plan: "standard", days: 90, reason: "Pilot church for Abuja launch" });
    expect(res.status).toBe(200);
    expect(res.json.billing).toMatchObject({ status: "active", plan: { id: "standard" } });
    expect(sub().first_paid_at).toBeNull();
    expect(Math.round((Date.parse(sub().current_period_end) - Date.now()) / DAY)).toBe(90);
    expect(audit().at(-1)).toMatchObject({ action: "team.free_plan" });
  });

  it("sends a password reset or verification link, and signs a person out everywhere", async () => {
    const b = await signIn();
    const sent = t.emails.length;
    expect((await b.post2(`/users/${adaId()}/password-reset`, { reason: "Called support, locked out" })).json).toEqual({ sent: true });
    expect(t.emails.length).toBe(sent + 1);
    expect(t.emails.at(-1)!.to).toBe("ada@example.com");
    expect(t.emails.at(-1)!.text).toContain("/reset-password?token=");
    expect((await b.post2(`/users/${adaId()}/resend-verification`, { reason: "Lost the email" })).status).toBe(409);

    expect(ada.hasSession).toBe(true);
    const res = await b.post2(`/users/${adaId()}/revoke-sessions`, { reason: "Phone stolen" });
    expect(res.json).toEqual({ sessionsEnded: 1 });
    expect((await ada.get("/api/me")).status).toBe(401);
    expect(audit().slice(-2).map((a) => a.action)).toEqual(["user.password_reset_sent", "user.sessions_revoked"]);
  });

  it("resends a team invite with a fresh link", async () => {
    const inviteToken = (e?: { text: string }) => e!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1]!;
    await ada.post(`/api/teams/${teamId}/invites`, { email: "tobi@example.com", role: "member" });
    const oldToken = inviteToken(t.emails.at(-1));
    const b = await signIn();
    const team = (await b.get2(`/teams/${teamId}`)).json;
    expect(team.invites).toMatchObject([{ email: "tobi@example.com", role: "member" }]);
    const res = await b.post2(`/teams/${teamId}/invites/${team.invites[0].id}/resend`, { reason: "Invite went to spam" });
    expect(res.status).toBe(200);
    expect(t.emails.at(-1)!.to).toBe("tobi@example.com");
    const newToken = inviteToken(t.emails.at(-1));
    expect(newToken).not.toBe(oldToken);
    expect((await new Browser(t.env).get(`/api/invites/${oldToken}`)).status).toBe(404);
    expect((await new Browser(t.env).get(`/api/invites/${newToken}`)).status).toBe(200);
  });

  it("re-checks a payment with Paystack and gives the team what it paid for", async () => {
    t.env.PAYSTACK_SECRET_KEY = PAYSTACK_SECRET;
    t.env.PAYSTACK_WEBHOOK_SECRET = PAYSTACK_WEBHOOK_SECRET;
    const fw = fakePaystack();
    const checkout = await ada.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "monthly", method: "pay_link" });
    fw.pay(checkout.json.txRef, 7500);
    const b = await signIn();
    // Paid, but the redirect back and the webhook never arrived: it shows as pending.
    vi.useFakeTimers({ now: Date.now() + 20 * 60 * 1000, toFake: ["Date"] });
    expect((await b.get2("/payments")).json.attention).toMatchObject([{ kind: "pending", reference: checkout.json.txRef }]);
    const res = await b.post2("/payments/recheck", { reference: checkout.json.txRef, reason: "Customer sent a receipt" });
    expect(res.json).toEqual({ outcome: "applied", teamId });
    expect(sub()).toMatchObject({ plan_id: "starter", status: "active" });
    expect((await b.get2("/payments")).json).toMatchObject({ attention: [], payments: [{ amountKobo: 750000, team: { id: teamId } }], summary: { payingTeams: 1 } });
    expect(audit().find((a) => a.action === "payment.rechecked")).toMatchObject({ subject_id: checkout.json.txRef });
  });

  it("ends an event left live long after its end", async () => {
    const b = await signIn();
    const userId = adaId();
    const start = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    t.sqlite
      .prepare("INSERT INTO events (id, team_id, name, start_at, end_at, timezone, status, created_by) VALUES ('evt_1', ?, 'Sunday service', ?, ?, 'Africa/Lagos', 'live', ?)")
      .run(teamId, start, end, userId);
    const ops = await b.get2("/operations");
    expect(ops.json.stuckEvents).toMatchObject([{ id: "evt_1", name: "Sunday service", team: { name: "Grace Chapel" } }]);
    const res = await b.post2("/events/evt_1/end", { reason: "Controller forgot to end it" });
    expect(res.json).toEqual({ ended: true });
    expect(t.sqlite.prepare("SELECT status FROM events WHERE id = 'evt_1'").get()).toMatchObject({ status: "past" });
    expect((await b.post2("/events/evt_1/end", { reason: "again" })).status).toBe(409);
    expect((await b.get2("/operations")).json.stuckEvents).toEqual([]);
  });

  it("shows when each background job last ran", async () => {
    await tracked(t.env, "Billing emails", async () => 3);
    await tracked(t.env, "CRM reminders", async () => {
      throw new Error("Email service down");
    });
    const b = await signIn();
    expect((await b.get2("/operations")).json.jobs).toMatchObject([
      { name: "Billing emails", ok: true, result: 3 },
      { name: "CRM reminders", ok: false, error: "Email service down" },
    ]);
  });
});

describe("staff (Owners)", () => {
  it("adds a staff member, who chooses a password from the email and sees only their pages", async () => {
    const owner = await signIn();
    const res = await owner.post2("/staff", { firstName: "Tunde", lastName: "Bello", email: "tunde@qrono.co.uk", roles: ["support"] });
    expect(res.status).toBe(201);
    expect(t.emails.at(-1)).toMatchObject({ to: "tunde@qrono.co.uk", subject: "You've been added to the Qrono Console" });
    expect((await owner.post2("/staff", { firstName: "Tunde", lastName: "Bello", email: "tunde@qrono.co.uk", roles: ["support"] })).status).toBe(409);

    const tunde = new Staff(t.env);
    expect((await tunde.post2("/auth/set-password", { token: tokenFromEmail(t.emails.at(-1)), password: "tunde's long password" })).status).toBe(200);
    expect((await tunde.post2("/auth/login", { email: "tunde@qrono.co.uk", password: "tunde's long password" })).json.next).toBe("done");
    expect((await tunde.get2(`/teams/${teamId}`)).status).toBe(200);
    expect((await tunde.post2(`/users/${adaId()}/password-reset`, { reason: "Asked on WhatsApp" })).status).toBe(200);
    // Support can't change billing or see payments, operations or staff.
    expect((await tunde.post2(`/teams/${teamId}/extend`, { days: 3, reason: "Asked nicely" })).status).toBe(403);
    expect((await tunde.get2("/payments")).status).toBe(403);
    expect((await tunde.get2("/operations")).status).toBe(403);
    expect((await tunde.get2("/staff")).status).toBe(403);

    // Removing them signs them out at once.
    expect((await owner.post2(`/staff/${res.json.id}`, { status: "removed" })).status).toBe(200);
    expect((await tunde.get2(`/teams/${teamId}`)).status).toBe(401);
    expect((await owner.get2("/staff")).json.staff.map((s: any) => [s.email, s.status])).toEqual([
      [OWNER, "active"],
      ["tunde@qrono.co.uk", "removed"],
    ]);
  });

  it("always keeps an Owner, and an Owner can't demote themselves", async () => {
    const owner = await signIn();
    const me = (await owner.get2("/staff")).json.staff[0];
    expect((await owner.post2(`/staff/${me.id}`, { roles: ["support"] })).status).toBe(409);
    expect((await owner.post2(`/staff/${me.id}`, { status: "removed" })).status).toBe(409);
  });
});
