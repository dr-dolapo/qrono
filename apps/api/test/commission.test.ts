/** Sales commission, January to December 2027 (PRD §12.3, Commission; CRM021–CRM025). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basisFor, netOf, recordCommission, whoEarns } from "../src/crm/commission";
import { Browser, createTestEnv, tokenFromEmail } from "./helpers/client";
import { fakeFlutterwave } from "./helpers/flutterwave";

let t: ReturnType<typeof createTestEnv>;
let boss: Browser;
let bossId: string;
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

/** A church that signs up on its own, optionally with an agent code. */
async function signup(email: string, name: string, agentCode?: string) {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: "Ade", lastName: "Bello", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  const res = await b.post("/api/teams", { name, heardAboutUs: agentCode ? "field_agent" : "facebook", agentCode, city: "Ibadan", state: "Oyo", organisationType: "church" });
  expect(res.status).toBe(201);
  return { teamId: res.json.team.id as string, owner: b };
}

async function login(email: string) {
  const b = new Browser(t.env);
  expect((await b.post("/api/crm/auth/login", { email, password: "correct horse battery" })).status).toBe(200);
  return b;
}

let seq = 0;
/** Records a payment straight into the database and works out its commission. */
async function pay(teamId: string, at: string, o: { cycle?: "monthly" | "annual"; kind?: "new" | "renewal" | "upgrade"; kobo?: number; fee?: number } = {}) {
  const id = `pay_${++seq}`;
  t.sqlite
    .prepare("INSERT INTO payments (id, team_id, plan_id, billing_cycle, amount_kobo, fee_kobo, kind, flw_transaction_id, paid_at) VALUES (?, ?, 'standard', ?, ?, ?, ?, ?, ?)")
    .run(id, teamId, o.cycle ?? "monthly", o.kobo ?? 1_000_000, o.fee ?? 0, o.kind ?? "renewal", `tx_${seq}`, at);
  await recordCommission(t.env.DB, id);
  return id;
}

const lines = (paymentId?: string) =>
  (paymentId
    ? t.sqlite.prepare("SELECT sales_user_id, share, kind, basis, rate_bp, amount_kobo, month FROM commission_lines WHERE payment_id = ? ORDER BY share").all(paymentId)
    : t.sqlite.prepare("SELECT sales_user_id, share, kind, basis, rate_bp, amount_kobo, month FROM commission_lines ORDER BY month, share").all()) as any[];

beforeEach(async () => {
  t = createTestEnv();
  await new Browser(t.env).post("/api/crm/auth/forgot-password", { email: "aniete@qrono.co.uk" });
  boss = await setPassword("aniete@qrono.co.uk");
  bossId = "su_founder";
  lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
  fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk", lead.id);
  ibadan = (await boss.post("/api/crm/cities", { name: "Ibadan", state: "Oyo", cityLeadId: lead.id })).json.city.id;
});

afterEach(() => vi.unstubAllGlobals());

describe("the rules", () => {
  it("works commission out on the amount after Flutterwave's fee and VAT", () => {
    expect(netOf(1_000_000, 0)).toBe(930_233);
    expect(netOf(1_000_000, 14_000)).toBe(917_209);
    expect(netOf(100, 500)).toBe(0);
  });

  it("counts monthly payments from the first one in 2027, and pays yearly plans in their first year only", () => {
    const m = (kind: "new" | "renewal" | "upgrade" = "renewal") => ({ cycle: "monthly" as const, kind });
    const y = (kind: "new" | "renewal" | "upgrade" = "renewal") => ({ cycle: "annual" as const, kind });
    expect(basisFor(m("new"), [])!.basis).toBe("month_1");
    expect(basisFor(m(), [m("new")])!.basis).toBe("month_2");
    expect(basisFor(m(), [m("new"), m()])!.basis).toBe("month_3_plus");
    expect(basisFor(m(), [m(), m(), m(), m()])!.split).toEqual({ agent: 1000, city_lead: 500, head_of_sales: 1000 });
    // An upgrade is paid at the split of the month it falls in, and doesn't move the count on.
    expect(basisFor(m("upgrade"), [m("new")])!.basis).toBe("month_1");
    expect(basisFor(m(), [m("new"), m("upgrade")])!.basis).toBe("month_2");
    // Yearly: the first year earns, a renewal doesn't; monthly → yearly gets the yearly split.
    expect(basisFor(y("new"), [])!.split).toEqual({ agent: 3000, city_lead: 1000, head_of_sales: 1500 });
    expect(basisFor(y(), [y("new")])).toBeNull();
    expect(basisFor(y("upgrade"), [m("new"), m()])!.basis).toBe("annual");
    // Yearly → monthly: no fresh first month.
    expect(basisFor(m(), [y("new")])!.basis).toBe("month_3_plus");
  });

  it("gives leaders their own share on top of the agent share when they sell", () => {
    const fsaP = { id: "f", role: "fsa" as const, reports_to_id: "l" };
    const leadP = { id: "l", role: "city_lead" as const, reports_to_id: "h" };
    const headP = { id: "h", role: "head_of_sales" as const, reports_to_id: null };
    expect(whoEarns(fsaP, leadP, null, "h")).toEqual({ agent: "f", city_lead: "l", head_of_sales: "h" });
    expect(whoEarns(leadP, headP, null, "h")).toEqual({ agent: "l", city_lead: "l", head_of_sales: "h" });
    expect(whoEarns(headP, null, null, "h")).toEqual({ agent: "h", head_of_sales: "h" });
    expect(whoEarns({ ...fsaP, reports_to_id: null }, null, null, "h")).toEqual({ agent: "f", head_of_sales: "h" });
    // No agent: the City Lead covering the church's city and the Head of Sales.
    expect(whoEarns(null, null, "l", "h")).toEqual({ city_lead: "l", head_of_sales: "h" });
  });
});

describe("commission on payments", () => {
  it("pays the agent 85%, 50%, then 10%, with 5% to their City Lead and 10% to the Head of Sales", async () => {
    const { teamId } = await signup("pastor@grace.ng", "Grace Chapel", fsa.code);
    const before = await pay(teamId, "2026-12-20T10:00:00.000Z", { kind: "new" });
    const jan = await pay(teamId, "2027-01-20T10:00:00.000Z", { fee: 14_000 });
    const feb = await pay(teamId, "2027-02-20T10:00:00.000Z");
    const mar = await pay(teamId, "2027-03-20T10:00:00.000Z");
    const dec = await pay(teamId, "2027-12-31T22:30:00.000Z");
    const after = await pay(teamId, "2027-12-31T23:30:00.000Z"); // 00:30 on 1 January 2028 in Lagos

    expect(lines(before)).toEqual([]); // December 2026 is before the structure starts
    expect(lines(jan)).toEqual([
      { sales_user_id: fsa.id, share: "agent", kind: "earned", basis: "month_1", rate_bp: 8500, amount_kobo: 779_628, month: "2027-01" },
      { sales_user_id: lead.id, share: "city_lead", kind: "earned", basis: "month_1", rate_bp: 500, amount_kobo: 45_860, month: "2027-01" },
      { sales_user_id: bossId, share: "head_of_sales", kind: "earned", basis: "month_1", rate_bp: 1000, amount_kobo: 91_721, month: "2027-01" },
    ]);
    expect(lines(feb).map((l) => [l.share, l.rate_bp])).toEqual([["agent", 5000], ["city_lead", 500], ["head_of_sales", 1000]]);
    expect(lines(mar).map((l) => [l.share, l.rate_bp])).toEqual([["agent", 1000], ["city_lead", 500], ["head_of_sales", 1000]]);
    expect(lines(dec)[0]).toMatchObject({ basis: "month_3_plus", month: "2027-12" });
    expect(lines(after)).toEqual([]);

    // Working it out again changes nothing.
    await recordCommission(t.env.DB, jan);
    expect(lines(jan)).toHaveLength(3);
  });

  it("pays a yearly plan once, and a City Lead's own sale both shares", async () => {
    const { teamId } = await signup("pastor@grace.ng", "Grace Chapel", lead.code);
    const first = await pay(teamId, "2027-01-05T10:00:00.000Z", { cycle: "annual", kind: "new", kobo: 11_040_000 });
    const renewal = await pay(teamId, "2027-11-05T10:00:00.000Z", { cycle: "annual" });
    expect(lines(first).map((l) => [l.sales_user_id, l.share, l.rate_bp])).toEqual([
      [lead.id, "agent", 3000],
      [lead.id, "city_lead", 1000],
      [bossId, "head_of_sales", 1500],
    ]);
    expect(lines(renewal)).toEqual([]);
  });

  it("pays the city's City Lead and the Head of Sales on churches with no agent, and none to an agent", async () => {
    const { teamId } = await signup("pastor@grace.ng", "Grace Chapel");
    const p = await pay(teamId, "2027-01-20T10:00:00.000Z", { kind: "new" });
    expect(lines(p).map((l) => [l.sales_user_id, l.share])).toEqual([
      [lead.id, "city_lead"],
      [bossId, "head_of_sales"],
    ]);
  });

  it("works it out end to end from a Flutterwave payment, fee included", async () => {
    t.env.FLW_SECRET_KEY = "FLWSECK_TEST-123";
    t.env.FLW_WEBHOOK_HASH = "test-webhook-hash-1234567890";
    const fw = fakeFlutterwave();
    const { teamId, owner } = await signup("pastor@grace.ng", "Grace Chapel", fsa.code);
    const res = await owner.post(`/api/teams/${teamId}/billing/checkout`, { plan: "standard", cycle: "monthly", method: "pay_link" });
    expect(res.json).toMatchObject({ txRef: expect.any(String) });
    const transactionId = fw.pay(res.json.txRef, 10_000, { at: Date.parse("2027-01-03T09:00:00.000Z"), fee: 140, email: "pastor@grace.ng" });
    expect((await owner.post(`/api/teams/${teamId}/billing/confirm`, { txRef: res.json.txRef, transactionId })).status).toBe(200);
    expect(t.sqlite.prepare("SELECT kind, fee_kobo FROM payments WHERE team_id = ?").get(teamId)).toEqual({ kind: "new", fee_kobo: 14_000 });
    expect(lines().find((l) => l.share === "agent")).toMatchObject({ sales_user_id: fsa.id, basis: "month_1", amount_kobo: 779_628 });
  });
});

describe("statements (CRM021–CRM024)", () => {
  it("shows each person their month, City Leads their agents', and takes refunds back the next month", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2027-02-10T09:00:00.000Z"));
    try {
      const { teamId } = await signup("pastor@grace.ng", "Grace Chapel", fsa.code);
      const jan = await pay(teamId, "2027-01-20T10:00:00.000Z", { kind: "new" });

      // Log in again in February 2027.
      for (const who of [fsa, lead]) who.browser = await login(who === fsa ? "tunde@qrono.co.uk" : "kemi@qrono.co.uk");
      boss = await login("aniete@qrono.co.uk");
      const mine = await fsa.browser.get("/api/crm/commission?month=2027-01");
      expect(mine.json.people).toEqual([expect.objectContaining({ id: fsa.id, totalKobo: 790_698, paid: null })]);
      expect(mine.json.months).toEqual(["2027-02", "2027-01"]);
      const statement = await fsa.browser.get(`/api/crm/commission/people/${fsa.id}?month=2027-01`);
      expect(statement.json.lines).toEqual([expect.objectContaining({ share: "agent", basis: "month_1", church: expect.objectContaining({ name: "Grace Chapel" }) })]);
      // Agents can't see anyone else's; City Leads see their agents'.
      expect((await fsa.browser.get(`/api/crm/commission/people/${lead.id}?month=2027-01`)).status).toBe(404);
      expect((await lead.browser.get(`/api/crm/commission/people/${fsa.id}?month=2027-01`)).json.totalKobo).toBe(790_698);
      expect((await lead.browser.get("/api/crm/commission?month=2027-01")).json.people.map((p: any) => p.id).sort()).toEqual([lead.id, fsa.id].sort());

      // Only the Head of Sales records refunds and marks months paid; a month must have ended.
      expect((await fsa.browser.post(`/api/crm/payments/${jan}/refund`)).status).toBe(403);
      expect((await boss.post(`/api/crm/commission/people/${fsa.id}/paid`, { month: "2027-02" })).status).toBe(409);
      expect((await boss.post(`/api/crm/commission/people/${fsa.id}/paid`, { month: "2027-01" })).status).toBe(200);
      expect((await fsa.browser.get("/api/crm/commission?month=2027-01")).json.people[0].paid).toMatchObject({ amountKobo: 790_698 });

      expect((await boss.post(`/api/crm/payments/${jan}/refund`)).json.month).toBe("2027-02");
      expect((await boss.post(`/api/crm/payments/${jan}/refund`)).status).toBe(409);
      const feb = await fsa.browser.get("/api/crm/commission?month=2027-02");
      expect(feb.json.people[0]).toMatchObject({ totalKobo: -790_698, clawbackKobo: -790_698 });
      expect((await fsa.browser.get("/api/crm/dashboard")).json.commission).toEqual({ monthKobo: -790_698, month: "2027-02" });
      // January stays as it was paid.
      expect((await fsa.browser.get("/api/crm/commission?month=2027-01")).json.people[0].totalKobo).toBe(790_698);

      const csv = await boss.get("/api/crm/export/commission.csv?month=2027-02");
      expect(csv.text).toContain("Tunde Okon,Agent,Grace Chapel,2027-01-20");
      expect(csv.text).toContain("'-7906.98,Yes,");
      expect((await fsa.browser.get("/api/crm/export/commission.csv?month=2027-02")).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves commission when a claim is approved, but never in a month already paid", async () => {
    const { teamId } = await signup("pastor@grace.ng", "Grace Chapel");
    const jan = await pay(teamId, "2027-01-20T10:00:00.000Z", { kind: "new" });
    const feb = await pay(teamId, "2027-02-20T10:00:00.000Z");
    // The Head of Sales has already paid January out.
    t.sqlite.prepare("INSERT INTO commission_payouts (month, sales_user_id, amount_kobo, marked_by) VALUES ('2027-01', ?, 1, ?)").run(bossId, bossId);

    const claim = (await fsa.browser.post("/api/crm/claims", { email: "pastor@grace.ng" })).json.claim;
    expect((await lead.browser.post(`/api/crm/claims/${claim.id}/approve`, {})).status).toBe(200);

    expect(lines(jan).map((l) => l.share)).toEqual(["city_lead", "head_of_sales"]); // untouched
    expect(lines(feb).map((l) => [l.sales_user_id, l.share, l.basis])).toEqual([
      [fsa.id, "agent", "month_2"],
      [lead.id, "city_lead", "month_2"],
      [bossId, "head_of_sales", "month_2"],
    ]);
  });

  it("moves a leaver's churches to whoever takes over, for payments after they leave", async () => {
    const { teamId } = await signup("pastor@grace.ng", "Grace Chapel", fsa.code);
    const jan = await pay(teamId, "2027-01-20T10:00:00.000Z", { kind: "new" });
    const other = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk", lead.id);
    expect((await boss.post(`/api/crm/people/${fsa.id}/deactivate`, { reassignToId: other.id })).status).toBe(200);
    const feb = await pay(teamId, "2027-02-20T10:00:00.000Z");
    expect(lines(jan).find((l) => l.share === "agent").sales_user_id).toBe(fsa.id);
    expect(lines(feb).find((l) => l.share === "agent").sales_user_id).toBe(other.id);
    expect((t.sqlite.prepare("SELECT owner_id FROM prospects WHERE team_id = ?").get(teamId) as any).owner_id).toBe(other.id);
  });

  it("lets the Head of Sales set an Enterprise deal's commission", async () => {
    t.sqlite
      .prepare("INSERT INTO enterprise_accounts (id, name, contact_name, contact_email, campus_count, annual_amount_kobo, credited_to) VALUES ('ent_1', 'Gospel Assembly', 'Ada', 'ada@ga.ng', 20, 202800000, ?)")
      .run(fsa.id);
    expect((await boss.patch("/api/crm/enterprise/ent_1/commission", { commission: { agentPct: 60, cityLeadPct: 30, headPct: 20 } })).status).toBe(400);
    expect((await fsa.browser.patch("/api/crm/enterprise/ent_1/commission", { commission: null })).status).toBe(403);
    const res = await boss.patch("/api/crm/enterprise/ent_1/commission", { commission: { agentPct: 7.5, cityLeadPct: 2.5, headPct: 5 } });
    expect(res.json.account.commission).toEqual({ agentPct: 7.5, cityLeadPct: 2.5, headPct: 5 });

    t.sqlite
      .prepare("INSERT INTO payments (id, enterprise_account_id, plan_id, billing_cycle, amount_kobo, kind, flw_transaction_id, paid_at) VALUES ('pay_ent', 'ent_1', 'enterprise', 'annual', 215000000, 'new', 'tx_ent', '2027-03-01T10:00:00.000Z')")
      .run();
    await recordCommission(t.env.DB, "pay_ent");
    expect(lines("pay_ent").map((l) => [l.sales_user_id, l.share, l.basis, l.rate_bp, l.amount_kobo])).toEqual([
      [fsa.id, "agent", "enterprise", 750, 15_000_000],
      [lead.id, "city_lead", "enterprise", 250, 5_000_000],
      [bossId, "head_of_sales", "enterprise", 500, 10_000_000],
    ]);
  });
});
