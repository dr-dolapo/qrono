/**
 * Pricing & billing (PRD §11) and agent-code attribution at sign-up (PRD §12.2–12.3).
 * Flutterwave is faked at the fetch level, so the real client code runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBillingJobs } from "../src/billing/jobs";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";

const HASH = "test-webhook-hash-1234567890";
const DAY = 24 * 60 * 60 * 1000;

let t: ReturnType<typeof createTestEnv>;
let owner: Browser;
let teamId: string;
let fw: ReturnType<typeof fakeFlutterwave>;

/** A stand-in for Flutterwave's v3 API. */
function fakeFlutterwave() {
  const calls: { method: string; path: string; body?: any }[] = [];
  const transactions = new Map<string, any>();
  const subscriptions: { id: number; status: string; plan: number; customer: { customer_email: string } }[] = [];
  let seq = 1000;
  const ok = (data: unknown) => new Response(JSON.stringify({ status: "success", message: "ok", data }), { status: 200, headers: { "Content-Type": "application/json" } });
  const notFound = () => new Response(JSON.stringify({ status: "error", message: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path: url.pathname + url.search, body });
      const path = url.pathname.replace(/^\/v3/, "");
      if (method === "POST" && path === "/payment-plans") return ok({ id: ++seq, ...body });
      if (method === "POST" && path === "/payments") return ok({ link: `https://checkout.flutterwave.test/${body.tx_ref}` });
      let m = path.match(/^\/transactions\/(\d+)\/verify$/);
      if (m) return transactions.has(m[1]!) ? ok(transactions.get(m[1]!)) : notFound();
      if (path === "/transactions/verify_by_reference") {
        const tx = [...transactions.values()].find((x) => x.tx_ref === url.searchParams.get("tx_ref"));
        return tx ? ok(tx) : notFound();
      }
      if (method === "GET" && path === "/subscriptions") {
        return ok(subscriptions.filter((s) => s.customer.customer_email === url.searchParams.get("email") && String(s.plan) === url.searchParams.get("plan") && s.status === "active"));
      }
      m = path.match(/^\/subscriptions\/(\d+)\/cancel$/);
      if (m && method === "PUT") {
        const s = subscriptions.find((x) => x.id === Number(m![1]));
        if (s) s.status = "cancelled";
        return ok({});
      }
      return notFound();
    }),
  );

  return {
    calls,
    subscriptions,
    /** Records a payment on Flutterwave's side and returns its transaction ID. */
    pay(txRef: string, naira: number, options: { email?: string; status?: string; currency?: string; at?: number } = {}): string {
      const id = String(++seq);
      transactions.set(id, {
        id: Number(id),
        tx_ref: txRef,
        status: options.status ?? "successful",
        amount: naira,
        currency: options.currency ?? "NGN",
        created_at: new Date(options.at ?? Date.now()).toISOString(),
        customer: { email: options.email ?? "ada@example.com", name: "Ada Okafor" },
      });
      return id;
    },
  };
}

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
const webhook = (body: unknown, hash = HASH) =>
  new Browser(t.env).request("POST", "/api/billing/flutterwave/webhook", body, { "verif-hash": hash, Origin: "https://flutterwave.com" });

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
    flw_customer_email: "ada@example.com",
    first_paid_at: iso(Date.now() - DAY),
  });
}

async function checkoutAndPay(body: { plan: string; cycle: string; method: string }, naira: number) {
  const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, body);
  expect(res.status).toBe(201);
  const transactionId = fw.pay(res.json.txRef, naira);
  return owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId });
}

beforeEach(async () => {
  t = createTestEnv();
  t.env.FLW_SECRET_KEY = "FLWSECK_TEST-123";
  t.env.FLW_WEBHOOK_HASH = HASH;
  fw = fakeFlutterwave();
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
    t.env.FLW_SECRET_KEY = undefined;
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    expect(res.status).toBe(503);
    expect(res.json.code).toBe("payments_not_ready");
  });

  it("starts a Flutterwave checkout for a card subscription, creating the payment plan once", async () => {
    const first = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "card_auto" });
    expect(first.status).toBe(201);
    expect(first.json.link).toBe(`https://checkout.flutterwave.test/${first.json.txRef}`);
    const planCall = fw.calls.find((c) => c.path.endsWith("/payment-plans"))!;
    expect(planCall.body).toEqual({ name: "Qrono Standard (monthly)", amount: 10000, interval: "monthly", currency: "NGN" });
    const payCall = fw.calls.find((c) => c.path.endsWith("/payments"))!;
    expect(payCall.body).toMatchObject({ amount: 10000, currency: "NGN", payment_options: "card", payment_plan: planCall.body ? expect.any(String) : undefined });
    expect(payCall.body.redirect_url).toBe("http://localhost:5173/admin/billing/return");

    await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "card_auto" });
    expect(fw.calls.filter((c) => c.path.endsWith("/payment-plans"))).toHaveLength(1);
  });

  it("offers bank transfer and USSD for pay-by-link, with no payment plan", async () => {
    await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "annual", method: "pay_link" });
    const payCall = fw.calls.find((c) => c.path.endsWith("/payments"))!;
    expect(payCall.body.payment_options).toBe("card,banktransfer,ussd");
    expect(payCall.body.payment_plan).toBeUndefined();
    expect(payCall.body.amount).toBe(49850);
  });

  it("activates the plan once Flutterwave confirms the payment; paying during the trial keeps the trial days", async () => {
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

  it("ignores underpayments, failed payments and other currencies", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    const under = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId: fw.pay(res.json.txRef, 100) });
    expect(under.json.outcome).toBe("underpaid");
    const failed = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId: fw.pay(res.json.txRef, 10000, { status: "failed" }) });
    expect(failed.json.outcome).toBe("not_successful");
    const usd = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId: fw.pay(res.json.txRef, 10000, { currency: "USD" }) });
    expect(usd.json.outcome).toBe("wrong_currency");
    expect(sub().status).toBe("trialing");
  });

  it("won't apply another checkout's transaction", async () => {
    const a = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    const b = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    const res = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: b.json.txRef, transactionId: fw.pay(a.json.txRef, 10000) });
    expect(res.status).toBe(400);
  });
});

describe("Flutterwave webhook", () => {
  it("rejects calls without the secret hash", async () => {
    expect((await webhook({ event: "charge.completed", data: { id: 1 } }, "wrong")).status).toBe(401);
  });

  it("verifies and applies a payment, once, even when it arrives twice", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "annual", method: "pay_link" });
    const id = fw.pay(res.json.txRef, 110400);
    const first = await webhook({ event: "charge.completed", data: { id: Number(id), tx_ref: res.json.txRef, status: "successful" } });
    expect(first.status).toBe(200);
    expect(sub()).toMatchObject({ status: "active", plan_id: "standard", billing_cycle: "annual" });
    await webhook({ event: "charge.completed", data: { id: Number(id), tx_ref: res.json.txRef, status: "successful" } });
    // The browser coming back afterwards changes nothing either.
    const back = await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId: id });
    expect(back.json.outcome).toBe("duplicate");
    expect(t.sqlite.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });
    const outcomes = t.sqlite.prepare("SELECT outcome FROM flutterwave_events ORDER BY received_at").all().map((r: any) => r.outcome);
    expect(outcomes).toEqual(["applied", "duplicate"]);
  });

  it("asks Flutterwave to retry when the payment can't be verified yet", async () => {
    const res = await webhook({ event: "charge.completed", data: { id: 999999 } });
    expect(res.status).toBe(503);
  });

  it("applies a card renewal Flutterwave charged by itself, carrying on from the period end", async () => {
    paidPlan("standard", "monthly", 2 * 60 * 60 * 1000, "card_auto");
    const end = Date.parse(sub().current_period_end);
    const id = fw.pay("flw-recurring-ref", 10000);
    await webhook({ event: "charge.completed", data: { id: Number(id) } });
    const s = sub();
    expect(Date.parse(s.current_period_start)).toBe(end);
    expect(Date.parse(s.current_period_end)).toBeGreaterThan(end + 27 * DAY);
  });

  it("switches renewals to emailed links when a card subscription is cancelled on Flutterwave", async () => {
    paidPlan("standard", "monthly", 10 * DAY, "card_auto");
    await webhook({ event: "subscription.cancelled", data: { customer: { email: "ada@example.com" } } });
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

  it("treats a second charge on an already-paid checkout as a renewal", async () => {
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "starter", cycle: "monthly", method: "card_auto" });
    await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId: fw.pay(res.json.txRef, 4500) });
    const firstEnd = Date.parse(sub().current_period_end);
    const again = fw.pay(res.json.txRef, 4500);
    await webhook({ event: "charge.completed", data: { id: Number(again) } });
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
    t.sqlite.prepare("UPDATE plans SET flw_plan_id_monthly = '555' WHERE id = 'standard'").run();
    fw.subscriptions.push({ id: 77, status: "active", plan: 555, customer: { customer_email: "ada@example.com" } });
    await owner.post(`/api/teams/${teamId}/billing/change`, { plan: "starter", cycle: "monthly" });
    expect(fw.subscriptions[0]!.status).toBe("cancelled");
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
