/**
 * Pricing & billing (PRD §11) and agent-code attribution at sign-up (PRD §12.2–12.3).
 * Paystack is faked at the fetch level, so the real client code runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBillingJobs } from "../src/billing/jobs";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";
import { PAYSTACK_SECRET, PAYSTACK_WEBHOOK_SECRET, fakePaystack, paystackHeaders } from "./helpers/paystack";

const DAY = 24 * 60 * 60 * 1000;

let t: ReturnType<typeof createTestEnv>;
let owner: Browser;
let teamId: string;
let fw: ReturnType<typeof fakePaystack>;

async function person(first: string, email: string): Promise<Browser> {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: first, lastName: "Okafor", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  return b;
}

const sub = () => t.sqlite.prepare("SELECT * FROM subscriptions WHERE team_id = ?").get(teamId) as Record<string, any>;
const setSub = (fields: Record<string, string | number | null>) => {
  const keys = Object.keys(fields);
  t.sqlite.prepare(`UPDATE subscriptions SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE team_id = ?`).run(...(Object.values(fields) as any[]), teamId);
};
const iso = (ms: number) => new Date(ms).toISOString();
/** An event start `days` from now, on a quarter hour (events start on :00, :15, :30 or :45). */
const startIn = (days: number) => iso(Math.ceil((Date.now() + days * DAY) / (15 * 60_000)) * 15 * 60_000);
const webhook = async (body: unknown, headers?: Record<string, string>) =>
  new Browser(t.env).request("POST", "/api/billing/paystack/webhook", body, { Origin: "https://paystack.com", ...(headers ?? (await paystackHeaders(JSON.stringify(body)))) });

/** Puts the team on a paid plan, with the period ending `endsIn` ms from now. */
function paidPlan(plan: "starter" | "standard", cycle: "monthly" | "annual", endsIn = 15 * DAY, method: "card_auto" | "pay_link" = "pay_link") {
  const length = cycle === "monthly" ? 30 * DAY : 365 * DAY;
  setSub({
    plan_id: plan,
    billing_cycle: cycle,
    status: "active",
    current_period_start: iso(Date.now() + endsIn - length),
    current_period_end: iso(Date.now() + endsIn),
    payment_method: method,
    payer_email: "ada@example.com",
    first_paid_at: iso(Date.now() - DAY),
  });
}

async function checkoutAndPay(body: { plan: string; cycle: string; method: string }, naira: number) {
  const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, body);
  expect(res.status).toBe(201);
  fw.pay(res.json.txRef, naira);
  return owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef });
}

beforeEach(async () => {
  t = createTestEnv();
  t.env.PAYSTACK_SECRET_KEY = PAYSTACK_SECRET;
  t.env.PAYSTACK_WEBHOOK_SECRET = PAYSTACK_WEBHOOK_SECRET;
  fw = fakePaystack();
  owner = await person("Ada", "ada@example.com");
  const res = await owner.post("/api/teams", { name: "Grace Chapel", timezone: "Africa/Lagos", heardAboutUs: "facebook", organisationType: "church", city: "Ibadan", state: "Oyo" });
  teamId = res.json.team.id;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trial (QR048, PRD §11.2)", () => {
  it("starts every new team on a 7-day trial with Standard limits", async () => {
    const s = sub();
    expect(s.status).toBe("trialing");
    expect(Date.parse(s.trial_ends_at) - Date.now()).toBeGreaterThan(7 * DAY - 60_000);
    const res = await owner.get(`/api/teams/${teamId}/billing`);
    expect(res.status).toBe(200);
    expect(res.json.subscription).toMatchObject({ state: "trialing", plan: { id: "trial" } });
    expect(res.json.usage).toEqual({ used: 1, limit: 12 });
    expect(res.json.plans.map((p: any) => [p.id, p.userLimit, p.monthlyKobo, p.annualKobo])).toEqual([
      ["starter", 4, 450000, 4985000],
      ["standard", 12, 1000000, 11040000],
    ]);
    expect(res.json.canManageBilling).toBe(true);
  });

  it("saves the sign-up answers", () => {
    const team = t.sqlite.prepare("SELECT organisation_type, city, state, heard_about_us, created_via FROM teams WHERE id = ?").get(teamId);
    expect({ ...team }).toEqual({ organisation_type: "church", city: "Ibadan", state: "Oyo", heard_about_us: "facebook", created_via: "self_signup" });
  });

  it("makes the team read-only when the trial ends, keeping everything viewable", async () => {
    const created = await owner.post(`/api/teams/${teamId}/events`, { name: "Carol service", startAt: startIn(10) });
    expect(created.status).toBe(201);
    setSub({ trial_ends_at: iso(Date.now() - 1000) });

    const blocked = await owner.post(`/api/teams/${teamId}/events`, { name: "Watch night", startAt: startIn(20) });
    expect(blocked.status).toBe(402);
    expect(blocked.json.code).toBe("read_only");
    expect(blocked.json.error).toMatch(/free trial has ended/);

    const edit = await owner.request("PATCH", `/api/events/${created.json.event.id}`, { name: "Carols by candlelight" });
    expect(edit.status).toBe(402);
    expect((await owner.get(`/api/events/${created.json.event.id}`)).status).toBe(200);
    expect((await owner.post(`/api/teams/${teamId}/invites`, { email: "bola@example.com", role: "member" })).status).toBe(402);

    const billing = await owner.get(`/api/teams/${teamId}/billing`);
    expect(billing.json.subscription).toMatchObject({ state: "read_only", reason: "trial_ended" });
  });

  it("tells the phone apps who to ask, never where to pay (App Store rules)", async () => {
    const created = await owner.post(`/api/teams/${teamId}/events`, { name: "Carol service", startAt: startIn(10) });
    setSub({ trial_ends_at: iso(Date.now() - 1000) });
    for (const client of ["ios 1.1.0 (45)", "android 1.1.0 (12)", "mobile"]) {
      const res = await owner.request("PATCH", `/api/events/${created.json.event.id}`, { name: "Carols" }, { "X-Qrono-Client": client });
      expect(res.status).toBe(402);
      expect(res.json.code).toBe("read_only");
      expect(res.json.error).toBe("This team is view-only for now, so changes can't be made. Ask your team's Admin about it. Everything you've made is safe.");
      expect(res.json.error).not.toMatch(/billing|plan|pay|upgrade|trial/i);
    }
  });

  it("still lets an event that's already live be run", async () => {
    const created = await owner.post(`/api/teams/${teamId}/events`, { name: "Sunday service", startAt: startIn(1) });
    const eventId = created.json.event.id;
    t.sqlite.prepare("UPDATE events SET status = 'live' WHERE id = ?").run(eventId);
    setSub({ trial_ends_at: iso(Date.now() - 1000) });
    // An edit that's still allowed on a live event (its details are locked once approved).
    const res = await owner.request("PATCH", `/api/events/${eventId}`, { progressionMode: "manual" });
    expect(res.status).toBe(200);
  });

  it("gives teams without a subscription a trial when first looked at", async () => {
    t.sqlite.prepare("DELETE FROM subscriptions WHERE team_id = ?").run(teamId);
    const res = await owner.get(`/api/teams/${teamId}/billing`);
    expect(res.json.subscription.state).toBe("trialing");
  });
});

describe("user limits (QR056, PRD §11.4)", () => {
  it("counts active members and pending email invites, and blocks going over", async () => {
    paidPlan("starter", "monthly");
    for (const email of ["b@example.com", "c@example.com", "d@example.com"]) {
      expect((await owner.post(`/api/teams/${teamId}/invites`, { email, role: "member" })).status).toBe(201);
    }
    const fifth = await owner.post(`/api/teams/${teamId}/invites`, { email: "e@example.com", role: "member" });
    expect(fifth.status).toBe(409);
    expect(fifth.json.code).toBe("user_limit");
    expect(fifth.json.error).toBe("The Starter plan allows up to 4 people, and this team has 4. An Admin can upgrade on the Billing page.");
    const fromPhone = await owner.request("POST", `/api/teams/${teamId}/invites`, { email: "e@example.com", role: "member" }, { "X-Qrono-Client": "ios 1.1.0 (45)" });
    expect(fromPhone.json.code).toBe("user_limit");
    expect(fromPhone.json.error).toBe("This team has room for 4 people and they're all taken. Ask your team's Admin about it.");
    // Re-inviting someone already invited doesn't take another place.
    expect((await owner.post(`/api/teams/${teamId}/invites`, { email: "d@example.com", role: "member" })).status).toBe(201);
  });

  it("checks the limit when letting in someone who used the invite link", async () => {
    paidPlan("starter", "monthly");
    for (const email of ["b@example.com", "c@example.com", "d@example.com"]) await owner.post(`/api/teams/${teamId}/invites`, { email, role: "member" });
    const link = await owner.post(`/api/teams/${teamId}/invite-link`);
    const token = link.json.url.split("/invite/")[1];
    const joiner = await person("Femi", "femi@example.com");
    expect((await joiner.post(`/api/invites/${token}/accept`)).json.team.status).toBe("pending_vetting");
    const members = await owner.get(`/api/teams/${teamId}/members`);
    const waiting = members.json.members.find((m: any) => m.status === "pending_vetting");
    const res = await owner.post(`/api/teams/${teamId}/members/${waiting.id}/approve`);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("user_limit");
  });
});

describe("paying (QR050, QR051)", () => {
  it("only lets Admins pay", async () => {
    await owner.post(`/api/teams/${teamId}/invites`, { email: "planner@example.com", role: "admin" });
    const token = t.emails.at(-1)!.text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];
    const planner = await person("Pat", "planner@example.com");
    await planner.post(`/api/invites/${token}/accept`);
    const res = await planner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    expect(res.status).toBe(403);
    const view = await planner.get(`/api/teams/${teamId}/billing`);
    expect(view.status).toBe(200);
    expect(view.json.canManageBilling).toBe(false);
  });

  it("says when payments aren't switched on", async () => {
    t.env.PAYSTACK_SECRET_KEY = undefined;
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    expect(res.status).toBe(503);
    expect(res.json.code).toBe("payments_not_ready");
  });

  it("starts a Paystack checkout for a card subscription, creating the plan once", async () => {
    const first = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "card_auto" });
    expect(first.status).toBe(201);
    expect(first.json.link).toBe(`https://checkout.paystack.test/${first.json.txRef}`);
    const planCall = fw.calls.find((c) => c.path === "/plan")!;
    // Paystack works in kobo.
    expect(planCall.body).toEqual({ name: "Qrono Standard (monthly)", amount: 1000000, interval: "monthly", currency: "NGN" });
    const pay = fw.lastCheckout();
    expect(pay).toMatchObject({ reference: first.json.txRef, amount: 1000000, currency: "NGN", email: "ada@example.com", channels: ["card"], plan: expect.stringMatching(/^PLN_/) });
    expect(pay.callback_url).toBe("http://localhost:5173/admin/billing/return");
    expect(pay.metadata.cancel_action).toBe(`http://localhost:5173/admin/billing/return?status=cancelled&reference=${first.json.txRef}`);

    await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "card_auto" });
    expect(fw.calls.filter((c) => c.path === "/plan")).toHaveLength(1);
    expect(t.sqlite.prepare("SELECT provider_plan_monthly FROM plans WHERE id = 'standard'").get()).toEqual({ provider_plan_monthly: pay.plan });
  });

  it("offers bank transfer and USSD for pay-by-link, with no plan", async () => {
    await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "annual", method: "pay_link" });
    const pay = fw.lastCheckout();
    expect(pay.channels).toEqual(["card", "bank_transfer", "ussd", "bank"]);
    expect(pay.plan).toBeUndefined();
    expect(pay.amount).toBe(4985000);
  });

  it("activates the plan once Paystack confirms the payment; paying during the trial keeps the trial days", async () => {
    const trialEnd = Date.parse(sub().trial_ends_at);
    const res = await checkoutAndPay({ plan: "standard", cycle: "monthly", method: "pay_link" }, 10000);
    expect(res.status).toBe(200);
    expect(res.json.outcome).toBe("applied");
    expect(res.json.subscription).toMatchObject({ state: "active", plan: { id: "standard" }, cycle: "monthly", paymentMethod: "pay_link" });
    const s = sub();
    expect(Date.parse(s.current_period_start)).toBe(trialEnd);
    expect(new Date(s.current_period_end).getUTCMonth()).toBe((new Date(trialEnd).getUTCMonth() + 1) % 12);
    expect(res.json.payments).toHaveLength(1);
    expect(res.json.payments[0]).toMatchObject({ amountKobo: 1000000, plan: { id: "standard" } });
    expect(t.emails.at(-1)).toMatchObject({ to: "ada@example.com", subject: "Receipt: Qrono Standard for Grace Chapel" });
  });

  it("gives access back straight away to a read-only team that pays (QR055)", async () => {
    setSub({ trial_ends_at: iso(Date.now() - DAY) });
    const res = await checkoutAndPay({ plan: "starter", cycle: "monthly", method: "pay_link" }, 4500);
    expect(res.json.subscription.state).toBe("active");
    expect(Date.parse(sub().current_period_start)).toBeGreaterThan(Date.now() - 60_000);
    expect((await owner.post(`/api/teams/${teamId}/events`, { name: "Choir practice", startAt: startIn(1) })).status).toBe(201);
  });

  it("waits on unfinished payments, and ignores underpayments, failed payments and other currencies", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    const confirm = () => owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef });
    expect((await confirm()).json.outcome).toBe("pending");
    fw.pay(res.json.txRef, 10000, { status: "ongoing" });
    expect((await confirm()).json.outcome).toBe("pending");
    fw.pay(res.json.txRef, 100);
    expect((await confirm()).json.outcome).toBe("underpaid");
    fw.pay(res.json.txRef, 10000, { status: "failed" });
    expect((await confirm()).json.outcome).toBe("not_successful");
    fw.pay(res.json.txRef, 10000, { currency: "USD" });
    expect((await confirm()).json.outcome).toBe("wrong_currency");
    expect(sub().status).toBe("trialing");
  });

  it("only confirms this team's own checkouts", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: fw.pay("someone-elses-ref", 10000) });
    expect(res.status).toBe(404);
  });
});

describe("Paystack webhook", () => {
  it("rejects calls without a good signature, old or new", async () => {
    const body = { event: "charge.success", data: { reference: "x" } };
    expect((await webhook(body, {})).status).toBe(401);
    expect((await webhook(body, { "x-paystack-signature": "0".repeat(128) })).status).toBe(401);
    const stale = await paystackHeaders(JSON.stringify(body), "current", Date.now() - 10 * 60_000);
    expect((await webhook(body, stale)).status).toBe(401);
    // Signed for a different body.
    expect((await webhook(body, await paystackHeaders(JSON.stringify({ event: "charge.success" })))).status).toBe(401);
  });

  it("accepts the older X-Paystack-Signature too", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    fw.pay(res.json.txRef, 10000);
    const body = { event: "charge.success", data: { reference: res.json.txRef } };
    expect((await webhook(body, await paystackHeaders(JSON.stringify(body), "legacy"))).status).toBe(200);
    expect(sub().status).toBe("active");
  });

  it("verifies and applies a payment, once, even when it arrives twice", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "annual", method: "pay_link" });
    fw.pay(res.json.txRef, 110400);
    // Paystack's body says success, but Qrono still asks Paystack itself.
    const first = await webhook({ event: "charge.success", data: { reference: res.json.txRef, status: "success" } });
    expect(first.status).toBe(200);
    expect(sub()).toMatchObject({ status: "active", plan_id: "standard", billing_cycle: "annual" });
    await webhook({ event: "charge.success", data: { reference: res.json.txRef, status: "success" } });
    // The browser coming back afterwards changes nothing either.
    const back = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef });
    expect(back.json.outcome).toBe("duplicate");
    expect(t.sqlite.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });
    const outcomes = t.sqlite.prepare("SELECT outcome FROM payment_events ORDER BY received_at").all().map((r: any) => r.outcome);
    expect(outcomes).toEqual(["applied", "duplicate"]);
  });

  it("asks Paystack to retry when the payment can't be verified yet", async () => {
    const res = await webhook({ event: "charge.success", data: { reference: "not-there-yet" } });
    expect(res.status).toBe(503);
  });

  it("applies a card renewal Paystack charged by itself, carrying on from the period end", async () => {
    paidPlan("standard", "monthly", 2 * 60 * 60 * 1000, "card_auto");
    const end = Date.parse(sub().current_period_end);
    // Renewals carry Paystack's own reference: the team is found by the payer's email and the amount.
    fw.pay("T8823409921", 10000);
    await webhook({ event: "charge.success", data: { reference: "T8823409921" } });
    const s = sub();
    expect(Date.parse(s.current_period_start)).toBe(end);
    expect(Date.parse(s.current_period_end)).toBeGreaterThan(end + 27 * DAY);
  });

  it("switches renewals to emailed links when the card subscription stops on Paystack", async () => {
    paidPlan("standard", "monthly", 10 * DAY, "card_auto");
    t.sqlite.prepare("UPDATE plans SET provider_plan_monthly = 'PLN_std' WHERE id = 'standard'").run();
    // Another plan's subscription stopping (e.g. the old one after an upgrade) changes nothing.
    await webhook({ event: "subscription.disable", data: { customer: { email: "ada@example.com" }, plan: { plan_code: "PLN_old" } } });
    expect(sub().payment_method).toBe("card_auto");
    await webhook({ event: "subscription.disable", data: { customer: { email: "ada@example.com" }, plan: { plan_code: "PLN_std" } } });
    expect(sub().payment_method).toBe("pay_link");
  });
});

describe("changing and cancelling (QR053, QR054)", () => {
  it("upgrades straight away, crediting unused time", async () => {
    paidPlan("starter", "monthly", 15 * DAY);
    const res = await checkoutAndPay({ plan: "standard", cycle: "monthly", method: "pay_link" }, 10000);
    expect(res.json.outcome).toBe("applied");
    const s = sub();
    expect(s.plan_id).toBe("standard");
    const start = Date.parse(s.current_period_start);
    expect(start).toBeGreaterThan(Date.now() - 60_000);
    // Half a ₦4,500 month left is worth about 6.75 days of a ₦10,000 month.
    const extraDays = (Date.parse(s.current_period_end) - start) / DAY - 31;
    expect(extraDays).toBeGreaterThan(5);
    expect(extraDays).toBeLessThan(9);
  });

  it("keeps the trial days when upgrading a plan paid for during the trial", async () => {
    const trialEnd = Date.parse(sub().trial_ends_at);
    await checkoutAndPay({ plan: "starter", cycle: "monthly", method: "pay_link" }, 4500);
    await checkoutAndPay({ plan: "standard", cycle: "monthly", method: "pay_link" }, 10000);
    const s = sub();
    expect(s.plan_id).toBe("standard");
    expect(Date.parse(s.current_period_start)).toBe(trialEnd);
    // The whole unused Starter month (₦4,500) is worth about 14 days of Standard, never more.
    const extraDays = (Date.parse(s.current_period_end) - trialEnd) / DAY - 31;
    expect(extraDays).toBeGreaterThan(12);
    expect(extraDays).toBeLessThan(15);
  });

  it("treats the card's next charge as a renewal", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "monthly", method: "card_auto" });
    fw.pay(res.json.txRef, 4500);
    await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef });
    const firstEnd = Date.parse(sub().current_period_end);
    // The next month's charge, with Paystack's own reference.
    fw.pay("T_next_month", 4500);
    await webhook({ event: "charge.success", data: { reference: "T_next_month" } });
    expect(Date.parse(sub().current_period_start)).toBe(firstEnd);
  });

  it("sends downgrades to Change plan, which waits for the renewal", async () => {
    paidPlan("standard", "monthly", 10 * DAY);
    const checkout = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "monthly", method: "pay_link" });
    expect(checkout.status).toBe(409);
    expect(checkout.json.code).toBe("downgrade");
    const res = await owner.post(`/api/teams/${teamId}/billing/change`, { plan: "starter", cycle: "monthly" });
    expect(res.status).toBe(200);
    expect(res.json.subscription.pending).toEqual({ plan: { id: "starter", name: "Starter" }, cycle: "monthly" });
    expect(res.json.subscription.plan.id).toBe("standard");
    const undo = await owner.request("DELETE", `/api/teams/${teamId}/billing/change`);
    expect(undo.json.subscription.pending).toBeNull();
  });

  it("stops the card when changing plan, so the old price isn't charged again", async () => {
    paidPlan("standard", "monthly", 10 * DAY, "card_auto");
    t.sqlite.prepare("UPDATE plans SET provider_plan_monthly = 'PLN_555' WHERE id = 'standard'").run();
    const card = fw.subscribe("ada@example.com", "PLN_555");
    const other = fw.subscribe("ada@example.com", "PLN_999");
    await owner.post(`/api/teams/${teamId}/billing/change`, { plan: "starter", cycle: "monthly" });
    expect(fw.calls.find((c) => c.path === "/subscription/disable")?.body).toEqual({ code: card.subscription_code, token: card.email_token });
    expect(card.status).toBe("complete");
    expect(other.status).toBe("active");
    expect(sub().payment_method).toBe("pay_link");
  });

  it("keeps access until the end of the paid period after cancelling, then goes read-only", async () => {
    paidPlan("standard", "monthly", 10 * DAY);
    const res = await owner.post(`/api/teams/${teamId}/billing/cancel`);
    expect(res.json.subscription).toMatchObject({ state: "active", cancelAtPeriodEnd: true });
    expect((await owner.post(`/api/teams/${teamId}/events`, { name: "Harvest", startAt: startIn(1) })).status).toBe(201);
    setSub({ current_period_end: iso(Date.now() - 1000) });
    const after = await owner.get(`/api/teams/${teamId}/billing`);
    expect(after.json.subscription).toMatchObject({ state: "read_only", reason: "cancelled" });
  });

  it("can undo a cancellation before the period ends", async () => {
    paidPlan("standard", "monthly", 10 * DAY);
    await owner.post(`/api/teams/${teamId}/billing/cancel`);
    const res = await owner.post(`/api/teams/${teamId}/billing/resume`);
    expect(res.json.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it("gives 3 days' grace after a missed renewal, then goes read-only (QR057)", async () => {
    paidPlan("standard", "monthly", -DAY);
    expect((await owner.get(`/api/teams/${teamId}/billing`)).json.subscription.state).toBe("past_due");
    expect((await owner.post(`/api/teams/${teamId}/events`, { name: "Vigil", startAt: startIn(1) })).status).toBe(201);
    setSub({ current_period_end: iso(Date.now() - 4 * DAY) });
    expect((await owner.get(`/api/teams/${teamId}/billing`)).json.subscription).toMatchObject({ state: "read_only", reason: "unpaid" });
  });

  it("won't take money for a plan smaller than the team", async () => {
    for (const email of ["b@example.com", "c@example.com", "d@example.com", "e@example.com"]) await owner.post(`/api/teams/${teamId}/invites`, { email, role: "member" });
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "monthly", method: "pay_link" });
    expect(res.status).toBe(409);
    expect(res.json.code).toBe("user_limit");
  });
});

describe("billing emails (cron)", () => {
  it("sends each trial reminder once, then marks the team read-only", async () => {
    const end = Date.parse(sub().trial_ends_at);
    const subjects = () => t.emails.map((e) => e.subject);

    await runBillingJobs(t.env, end - 2 * DAY + 60_000);
    await runBillingJobs(t.env, end - 2 * DAY + 120_000);
    expect(subjects().filter((s) => s.startsWith("Your Qrono trial ends on"))).toHaveLength(1);
    expect(t.emails.at(-1)!.text).toContain("Starter: up to 4 people, ₦4,500 a month or ₦49,850 a year");

    await runBillingJobs(t.env, end - DAY + 60_000);
    expect(subjects()).toContain("Last day of your Qrono trial");

    await runBillingJobs(t.env, end + 60_000);
    expect(subjects()).toContain("Your Qrono trial has ended");
    expect(sub().status).toBe("read_only");
  });

  it("emails pay-by-link teams a week before renewal, and everyone when a renewal is missed", async () => {
    paidPlan("starter", "annual", 6 * DAY);
    await runBillingJobs(t.env);
    expect(t.emails.at(-1)!.subject).toMatch(/^Qrono renewal due on/);
    expect(t.emails.at(-1)!.text).toContain("₦49,850");
    setSub({ current_period_end: iso(Date.now() - 60_000) });
    await runBillingJobs(t.env);
    expect(t.emails.at(-1)!.subject).toBe("Action needed: Grace Chapel's Qrono payment");
  });
});

describe("agent codes at sign-up (QR047, PRD §12.2–12.3)", () => {
  beforeEach(() => {
    t.sqlite
      .prepare("INSERT INTO sales_users (id, first_name, last_name, email, role, agent_code) VALUES ('fsa1', 'Tunde', 'Adeyemi', 'tunde@qrono.co.uk', 'fsa', 'K7M9TX')")
      .run();
  });

  it("shows whose code it is, ignoring case, spaces and dashes", async () => {
    const res = await new Browser(t.env).get("/api/agent-codes/k7m-9tx");
    expect(res.status).toBe(200);
    expect(res.json.agent).toEqual({ code: "K7M9TX", name: "Tunde A." });
    expect((await new Browser(t.env).get("/api/agent-codes/K7M2QX")).json.code).toBe("agent_code_invalid");
    expect((await new Browser(t.env).get("/api/agent-codes/AAAAAA")).json.code).toBe("agent_code_unknown");
  });

  it("limits how many codes one network address can try", async () => {
    const b = new Browser(t.env);
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await b.get("/api/agent-codes/AAAAAA")).status;
    expect(last).toBe(429);
  });

  it("credits the agent for the team, and for payments in its first 12 months", async () => {
    const res = await owner.post("/api/teams", { name: "Living Faith Ibadan", heardAboutUs: "field_agent", agentCode: " k7m9tx " });
    expect(res.status).toBe(201);
    const newTeam = res.json.team.id;
    expect({ ...(t.sqlite.prepare("SELECT sales_user_id, method, agent_code_used FROM attributions WHERE team_id = ?").get(newTeam) as object) }).toEqual({
      sales_user_id: "fsa1",
      method: "code",
      agent_code_used: "K7M9TX",
    });

    teamId = newTeam;
    await checkoutAndPay({ plan: "standard", cycle: "monthly", method: "pay_link" }, 10000);
    const payment = t.sqlite.prepare("SELECT credited_to FROM payments WHERE team_id = ?").get(newTeam) as any;
    expect(payment.credited_to).toBe("fsa1");
    const window = t.sqlite.prepare("SELECT window_ends_at FROM attributions WHERE team_id = ?").get(newTeam) as any;
    expect(Date.parse(window.window_ends_at)).toBeGreaterThan(Date.now() + 364 * DAY);
  });

  it("doesn't credit payments after the 12-month window", async () => {
    const res = await owner.post("/api/teams", { name: "Living Faith Ibadan", heardAboutUs: "field_agent", agentCode: "K7M9TX" });
    teamId = res.json.team.id;
    t.sqlite.prepare("UPDATE attributions SET window_ends_at = ? WHERE team_id = ?").run(iso(Date.now() - DAY), teamId);
    await checkoutAndPay({ plan: "starter", cycle: "monthly", method: "pay_link" }, 4500);
    expect((t.sqlite.prepare("SELECT credited_to FROM payments WHERE team_id = ?").get(teamId) as any).credited_to).toBeNull();
  });

  it("explains a mistyped or unknown code next to the field", async () => {
    const bad = await owner.post("/api/teams", { name: "Mercy Land", heardAboutUs: "field_agent", agentCode: "K7M2QX" });
    expect(bad.status).toBe(400);
    expect(bad.json.fields.agentCode).toBe("Agent codes are 6 letters and numbers, like K7M9TX.");
    const unknown = await owner.post("/api/teams", { name: "Mercy Land", heardAboutUs: "field_agent", agentCode: "AAAAAA" });
    expect(unknown.json.fields.agentCode).toMatch(/couldn't find that code/);
  });
});
