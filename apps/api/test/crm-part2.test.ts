/** The field sales CRM, part 2 (PRD §12.5–12.7, §11.6): claims, the pool, credit, trial extensions, reports, Enterprise. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runSnapshots } from "../src/crm/jobs";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";
import { fakeFlutterwave } from "./helpers/flutterwave";

const DAY = 24 * 60 * 60 * 1000;
const HASH = "test-webhook-hash-1234567890";
let t: ReturnType<typeof createTestEnv>;
let boss: Browser;
let lead: Awaited<ReturnType<typeof addPerson>>;
let fsa: Awaited<ReturnType<typeof addPerson>>;
let ibadan: string;

const lastEmailTo = (to: string) => [...t.emails].reverse().find((e) => e.to === to);

async function setPassword(email: string): Promise<Browser> {
  const b = new Browser(t.env);
  expect((await b.post("/api/crm/auth/set-password", { token: tokenFromEmail(lastEmailTo(email)), password: "correct horse battery" })).status).toBe(200);
  return b;
}

async function addPerson(role: "fsa" | "city_lead", first: string, email: string, reportsToId?: string) {
  const res = await boss.post("/api/crm/people", { firstName: first, lastName: "Okon", email, role, reportsToId });
  expect(res.status).toBe(201);
  return { id: res.json.person.id as string, code: res.json.person.agentCode as string, browser: await setPassword(email) };
}

/** A church that signs up on its own (no agent code). Returns its team ID. */
async function selfSignup(email: string, name: string, city = "Ibadan") {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: "Ade", lastName: "Bello", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  const res = await b.post("/api/teams", { name, heardAboutUs: "facebook", city, state: "Oyo" });
  return res.json.team.id as string;
}

const prospectOfTeam = (teamId: string) => t.sqlite.prepare("SELECT * FROM prospects WHERE team_id = ?").get(teamId) as Record<string, any>;
const pay = (teamId: string, kobo = 1000000, at = new Date().toISOString(), credited: string | null = null) => {
  t.sqlite
    .prepare("UPDATE subscriptions SET plan_id = 'standard', billing_cycle = 'monthly', status = 'active', current_period_start = ?, current_period_end = ?, first_paid_at = COALESCE(first_paid_at, ?) WHERE team_id = ?")
    .run(at, new Date(Date.parse(at) + 30 * DAY).toISOString(), at, teamId);
  t.sqlite
    .prepare("INSERT INTO payments (id, team_id, plan_id, billing_cycle, amount_kobo, flw_transaction_id, paid_at, credited_to) VALUES (?, ?, 'standard', 'monthly', ?, ?, ?, ?)")
    .run(`pay_${Math.random()}`, teamId, kobo, String(Math.random()), at, credited);
};

beforeEach(async () => {
  t = createTestEnv();
  await new Browser(t.env).post("/api/crm/auth/forgot-password", { email: "aniete@qrono.co.uk" });
  boss = await setPassword("aniete@qrono.co.uk");
  lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
  fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk", lead.id);
  ibadan = (await boss.post("/api/crm/cities", { name: "Ibadan", state: "Oyo", cityLeadId: lead.id })).json.city.id;
});

afterEach(() => vi.unstubAllGlobals());

describe("claims (PRD §12.5)", () => {
  it("lets an agent claim a church by its exact email, for their City Lead to approve", async () => {
    const teamId = await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    // The agent had logged the church as a lead before it signed up.
    const own = await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel Ibadan", cityId: ibadan, contactEmail: "pastor@gracechapel.ng", consent: true, note: "First visit", confirmDuplicate: true });
    expect(own.status).toBe(201);

    expect((await fsa.browser.post("/api/crm/claims", { email: "someone@else.ng" })).json.code).toBe("nothing_to_claim");
    const res = await fsa.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" });
    expect(res.status).toBe(201);
    expect(res.json.claim).toMatchObject({ status: "pending", team: { name: "Grace Chapel" }, claimant: { name: "Tunde Okon" } });
    expect(lastEmailTo("kemi@qrono.co.uk")!.subject).toBe("Tunde Okon claimed Grace Chapel");

    // Nobody else can claim it while it waits, and the agent can't decide their own claim.
    const other = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk", lead.id);
    expect((await other.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" })).json.code).toBe("already_claimed");
    expect((await fsa.browser.post(`/api/crm/claims/${res.json.claim.id}/approve`)).status).toBe(403);

    const queue = await lead.browser.get("/api/crm/claims");
    expect(queue.json.toDecide).toHaveLength(1);
    expect(queue.json.toDecide[0].evidence).toEqual([expect.objectContaining({ name: "Grace Chapel Ibadan", visitsAndCalls: 1 })]);

    pay(teamId); // A payment before the claim is approved.
    const approved = await lead.browser.post(`/api/crm/claims/${res.json.claim.id}/approve`, { note: "Saw the visit notes" });
    expect(approved.json.claim).toMatchObject({ status: "approved", decidedBy: { name: "Kemi Okon" } });

    expect({ ...(t.sqlite.prepare("SELECT sales_user_id, method FROM attributions WHERE team_id = ?").get(teamId) as object) }).toEqual({ sales_user_id: fsa.id, method: "claim" });
    expect((t.sqlite.prepare("SELECT credited_to FROM payments WHERE team_id = ?").get(teamId) as any).credited_to).toBe(fsa.id);
    // The lead they'd logged is folded into the church's prospect, visits and all.
    const p = prospectOfTeam(teamId);
    expect(p.owner_id).toBe(fsa.id);
    const detail = await fsa.browser.get(`/api/crm/prospects/${p.id}`);
    expect(detail.json.prospect.team.creditedTo.name).toBe("Tunde Okon");
    expect(detail.json.activities.map((a: any) => a.type)).toEqual(expect.arrayContaining(["visit", "system"]));
    expect((await fsa.browser.get(`/api/crm/prospects/${own.json.prospect.id}`)).status).toBe(404);
    expect((await fsa.browser.get("/api/crm/dashboard")).json.revenue.totalKobo).toBe(1000000);
  });

  it("frees the church to be claimed again when a claim is rejected", async () => {
    await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    const claim = (await fsa.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" })).json.claim;
    expect((await lead.browser.post(`/api/crm/claims/${claim.id}/reject`, {})).status).toBe(400);
    const res = await lead.browser.post(`/api/crm/claims/${claim.id}/reject`, { note: "No record of a visit" });
    expect(res.json.claim.status).toBe("rejected");
    const other = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk", lead.id);
    expect((await other.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" })).status).toBe(201);
  });

  it("only allows claims within 30 days, on churches nobody is credited for", async () => {
    const teamId = await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    t.sqlite.prepare("UPDATE teams SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 31 * DAY).toISOString(), teamId);
    expect((await fsa.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" })).json.code).toBe("nothing_to_claim");
    await new Browser(t.env).post("/api/auth/signup", { firstName: "B", lastName: "C", email: "admin@mercyland.ng", password: "correct horse battery" });
    const lp = (await fsa.browser.post("/api/crm/prospects", { name: "Mercy Land" })).json.prospect.id;
    await fsa.browser.post(`/api/crm/prospects/${lp}/start-trial`, { contactFirstName: "B", contactLastName: "C", contactEmail: "admin@mercyland.ng", consent: true });
    const other = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk", lead.id);
    expect((await other.browser.post("/api/crm/claims", { email: "admin@mercyland.ng" })).json.code).toBe("nothing_to_claim");
  });

  it("approves the Head of Sales's own claims automatically", async () => {
    const teamId = await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    const res = await boss.post("/api/crm/claims", { email: "pastor@gracechapel.ng" });
    expect(res.json.claim.status).toBe("approved");
    expect((t.sqlite.prepare("SELECT sales_user_id FROM attributions WHERE team_id = ?").get(teamId) as any).sales_user_id).toBe("su_founder");
  });
});

describe("the unassigned pool (PRD §12.6)", () => {
  it("puts sign-ups in their city's pool for its City Lead to assign", async () => {
    const teamId = await selfSignup("pastor@gracechapel.ng", "Grace Chapel", "ibadan");
    expect(prospectOfTeam(teamId).city_id).toBe(ibadan);
    const other = await addPerson("city_lead", "Femi", "femi@qrono.co.uk");
    expect((await other.browser.get("/api/crm/pool")).json.prospects).toEqual([]);
    expect((await fsa.browser.get("/api/crm/pool")).status).toBe(403);
    const pool = (await lead.browser.get("/api/crm/pool")).json.prospects;
    expect(pool.map((p: any) => p.name)).toEqual(["Grace Chapel"]);
    expect(pool[0].team.claimableUntil).toBeTruthy();

    expect((await lead.browser.post(`/api/crm/prospects/${pool[0].id}/assign`, { ownerId: other.id })).status).toBe(403);
    const res = await lead.browser.post(`/api/crm/prospects/${pool[0].id}/assign`, { ownerId: fsa.id });
    expect(res.json.prospect.owner.name).toBe("Tunde Okon");
    // Assigned for follow-up only: no credit, so it doesn't count as their trial.
    const dash = (await fsa.browser.get("/api/crm/dashboard")).json;
    expect(dash.counts.trial).toBe(1);
    expect(dash.conversion.trialsStarted).toBe(0);
    expect((await lead.browser.get("/api/crm/pool")).json.prospects).toEqual([]);
  });
});

describe("changing credit and extending trials", () => {
  it("lets the Head of Sales move credit, with the payments in the window", async () => {
    const teamId = await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    await fsa.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" });
    const claim = (await lead.browser.get("/api/crm/claims")).json.toDecide[0];
    await lead.browser.post(`/api/crm/claims/${claim.id}/approve`);
    pay(teamId, 1000000, new Date().toISOString(), fsa.id);
    const p = prospectOfTeam(teamId);
    expect((await lead.browser.post(`/api/crm/prospects/${p.id}/credit`, { salesUserId: lead.id, reason: "Mix-up" })).status).toBe(403);
    const res = await boss.post(`/api/crm/prospects/${p.id}/credit`, { salesUserId: lead.id, reason: "Kemi did the visits" });
    expect(res.json.prospect.team.creditedTo.name).toBe("Kemi Okon");
    expect((t.sqlite.prepare("SELECT credited_to FROM payments WHERE team_id = ?").get(teamId) as any).credited_to).toBe(lead.id);
    expect(t.sqlite.prepare("SELECT action FROM crm_audit_log WHERE action = 'attribution_changed'").all()).toHaveLength(1);
  });

  it("lets City Leads extend a trial by up to 7 days at a time, even after it ended", async () => {
    const lp = (await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel" })).json.prospect.id;
    const teamId = (await fsa.browser.post(`/api/crm/prospects/${lp}/start-trial`, { contactFirstName: "Ade", contactLastName: "Bello", contactEmail: "pastor@gracechapel.ng", consent: true })).json.prospect.team.id;
    expect((await fsa.browser.post(`/api/crm/prospects/${lp}/extend-trial`, { days: 3, reason: "Big event next week" })).status).toBe(403);
    expect((await lead.browser.post(`/api/crm/prospects/${lp}/extend-trial`, { days: 8, reason: "Big event next week" })).status).toBe(400);
    t.sqlite.prepare("UPDATE subscriptions SET status = 'read_only', trial_ends_at = ? WHERE team_id = ?").run(new Date(Date.now() - DAY).toISOString(), teamId);
    const res = await lead.browser.post(`/api/crm/prospects/${lp}/extend-trial`, { days: 7, reason: "Big event next week" });
    expect(res.json.prospect.stage).toBe("trial");
    const ends = Date.parse(res.json.prospect.team.trialEndsAt);
    expect(ends - Date.now()).toBeGreaterThan(7 * DAY - 60_000);
    expect(ends - Date.now()).toBeLessThan(7 * DAY + 60_000);
    pay(teamId);
    expect((await lead.browser.post(`/api/crm/prospects/${lp}/extend-trial`, { days: 3, reason: "x y z" })).status).toBe(409);
  });
});

describe("reports and exports (PRD §12.7)", () => {
  it("gives City Leads and the Head of Sales figures per person and per city", async () => {
    const lp = (await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", cityId: ibadan })).json.prospect.id;
    const teamId = (await fsa.browser.post(`/api/crm/prospects/${lp}/start-trial`, { contactFirstName: "Ade", contactLastName: "Bello", contactEmail: "pastor@gracechapel.ng", consent: true })).json.prospect.team.id;
    pay(teamId, 1000000, new Date().toISOString(), fsa.id);

    expect((await fsa.browser.get("/api/crm/report")).status).toBe(403);
    const report = (await lead.browser.get("/api/crm/report")).json;
    const tunde = report.people.find((p: any) => p.name === "Tunde Okon");
    expect(tunde).toMatchObject({ leadsAdded: 1, visitsAndCalls: 1, trialsStarted: 1, newPaying: 1, revenueKobo: 1000000, quiet: false });
    expect(tunde.counts.paid).toBe(1);
    expect(report.people.map((p: any) => p.name)).toEqual(["Kemi Okon", "Tunde Okon"]);
    expect(report.byCity).toEqual([expect.objectContaining({ name: "Ibadan", cityLead: "Kemi Okon", revenueKobo: 1000000 })]);
    expect(report.revenueByMonth).toHaveLength(6);
    expect(report.revenueByMonth.at(-1).revenueKobo).toBe(1000000);

    const all = (await boss.get("/api/crm/report")).json;
    expect(all.people).toHaveLength(3);
  });

  it("flags agents who haven't logged anything for a week, and ageing claims", async () => {
    await selfSignup("pastor@gracechapel.ng", "Grace Chapel");
    await fsa.browser.post("/api/crm/claims", { email: "pastor@gracechapel.ng" });
    t.sqlite.prepare("UPDATE claims SET created_at = ?").run(new Date(Date.now() - 8 * DAY).toISOString());
    const report = (await boss.get("/api/crm/report")).json;
    expect(report.people.find((p: any) => p.name === "Tunde Okon").quiet).toBe(true);
    expect(report.claims).toEqual([expect.objectContaining({ team: "Grace Chapel", claimant: "Tunde Okon", ageDays: 8 })]);
  });

  it("exports CSV, defusing spreadsheet formulas", async () => {
    await fsa.browser.post("/api/crm/prospects", { name: "=HYPERLINK(\"x\")", contactName: "Ade, Bello", consent: true });
    const res = await lead.browser.get("/api/crm/export/prospects.csv");
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const text = await (await Promise.resolve((await import("../src/app")).app.request("/api/crm/export/prospects.csv", { headers: { Cookie: (lead.browser as any).cookie } }, t.env))).text();
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toContain(`"Ade, Bello"`);
    expect((await fsa.browser.get("/api/crm/export/team.csv")).status).toBe(403);
    const team = await (await Promise.resolve((await import("../src/app")).app.request("/api/crm/export/team.csv", { headers: { Cookie: (boss as any).cookie } }, t.env))).text();
    expect(team.split("\r\n")[0]).toContain("Credited revenue (NGN)");
  });

  it("saves nightly snapshots once a day and compares with a week ago", async () => {
    await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel" });
    expect(await runSnapshots(t.env)).toBe(true);
    expect(await runSnapshots(t.env)).toBe(false);
    const weekAgo = new Date(Date.now() + 60 * 60 * 1000 - 7 * DAY).toISOString().slice(0, 10);
    t.sqlite.prepare("INSERT INTO metric_snapshots (date, scope, scope_id, counts_by_stage) VALUES (?, 'national', '', ?)").run(weekAgo, JSON.stringify({ lead: 0, trial: 0, paid: 0, lost: 0, cancelled: 0, churned: 0 }));
    const report = (await boss.get("/api/crm/report")).json;
    expect(report.weekAgo.lead).toBe(0);
    expect(report.totals.lead).toBe(1);
  });
});

describe("Enterprise (PRD §11.6)", () => {
  const campuses = (n: number, prefix = "Campus") =>
    Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}`, contactFirstName: "Pastor", contactLastName: `N${i + 1}`, contactEmail: `${prefix.toLowerCase()}${i + 1}@rccg.test`, cityId: ibadan }));

  it("sets up an organisation's campuses, invoices it, and switches every campus on when paid", async () => {
    t.env.FLW_SECRET_KEY = "FLWSECK_TEST-123";
    t.env.FLW_WEBHOOK_HASH = HASH;
    t.env.PRODUCT_OWNER_EMAIL = "dolapo@qrono.co.uk";
    const fw = fakeFlutterwave();
    const body = { name: "Redeemed Province 7", contactName: "Bishop Ade", contactEmail: "finance@rccg.test", creditedToId: fsa.id, campuses: campuses(20) };
    expect((await lead.browser.post("/api/crm/enterprise", body)).status).toBe(403);
    expect((await boss.post("/api/crm/enterprise", { ...body, campuses: campuses(19) })).status).toBe(400);

    const res = await boss.post("/api/crm/enterprise", body);
    expect(res.status).toBe(201);
    expect(res.json.invoiceError).toBeNull();
    expect(res.json.account).toMatchObject({ campusCount: 20, campusesSetUp: 20, amountKobo: 202800000, status: "awaiting_payment", creditedTo: "Tunde Okon" });
    const teams = t.sqlite.prepare("SELECT id FROM teams WHERE enterprise_account_id = ?").all(res.json.account.id) as { id: string }[];
    expect(teams).toHaveLength(20);
    expect(t.emails.filter((e) => e.to.endsWith("@rccg.test") && e.subject.endsWith("is ready on Qrono"))).toHaveLength(20);
    const invoice = lastEmailTo("finance@rccg.test")!;
    expect(invoice.subject).toBe("Qrono Enterprise invoice for Redeemed Province 7");
    expect(invoice.text).toContain("₦2,028,000");
    const checkout = fw.calls.find((c) => c.path.endsWith("/payments"))!;
    expect(checkout.body).toMatchObject({ amount: 2028000, payment_options: "card,banktransfer,ussd" });

    const id = fw.pay(checkout.body.tx_ref, 2028000, { email: "finance@rccg.test" });
    const hook = await new Browser(t.env).request("POST", "/api/billing/flutterwave/webhook", { event: "charge.completed", data: { id: Number(id) } }, { "verif-hash": HASH });
    expect(hook.status).toBe(200);
    const subs = t.sqlite.prepare("SELECT DISTINCT plan_id, status, billing_cycle FROM subscriptions WHERE team_id IN (SELECT id FROM teams WHERE enterprise_account_id = ?)").all(res.json.account.id);
    expect(subs.map((s) => ({ ...(s as object) }))).toEqual([{ plan_id: "enterprise", status: "active", billing_cycle: "annual" }]);
    expect((t.sqlite.prepare("SELECT credited_to, amount_kobo FROM payments WHERE enterprise_account_id = ?").get(res.json.account.id) as any)).toMatchObject({ credited_to: fsa.id, amount_kobo: 202800000 });
    expect(lastEmailTo("dolapo@qrono.co.uk")!.subject).toBe("First Enterprise customer is live: Redeemed Province 7");
    expect(lastEmailTo("finance@rccg.test")!.subject).toMatch(/^Receipt: Qrono Enterprise/);
    const list = (await boss.get("/api/crm/enterprise")).json.accounts;
    expect(list[0]).toMatchObject({ status: "active" });

    // A second organisation doesn't send the reminder again.
    const second = await boss.post("/api/crm/enterprise", { ...body, name: "Another Org", contactEmail: "pay@other.test", campuses: campuses(20, "Branch") });
    const ref = fw.calls.filter((c) => c.path.endsWith("/payments")).at(-1)!.body.tx_ref;
    const id2 = fw.pay(ref, 2028000, { email: "pay@other.test" });
    await new Browser(t.env).request("POST", "/api/billing/flutterwave/webhook", { event: "charge.completed", data: { id: Number(id2) } }, { "verif-hash": HASH });
    expect(second.status).toBe(201);
    expect(t.emails.filter((e) => e.to === "dolapo@qrono.co.uk")).toHaveLength(1);
  });

  it("still sets everything up when payments are off, saying the invoice wasn't sent", async () => {
    const res = await boss.post("/api/crm/enterprise", { name: "Org", contactName: "A B", contactEmail: "a@org.test", campuses: campuses(20) });
    expect(res.status).toBe(201);
    expect(res.json.invoiceError).toMatch(/Payments aren't switched on/);
  });
});
