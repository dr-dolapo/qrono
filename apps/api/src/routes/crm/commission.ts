import { Hono, type Context } from "hono";
import { z } from "zod";
import { lagosMonth, recordRefund, type Basis, type Share } from "../../crm/commission";
import { me, requireSales, type CrmEnv, type SalesUser } from "../../crm/session";
import { audit } from "../../crm/tokens";
import { fail } from "../../errors";
import { json } from "../../validation";
import { csv } from "./reports";

/**
 * Commission statements (PRD §12.3, Commission; CRM021–CRM024). Everyone sees their own month;
 * City Leads also see their agents'; the Head of Sales sees everyone's, exports them, marks each
 * person's month as paid and records refunds.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthOf(c: Context<CrmEnv>): string {
  const m = c.req.query("month");
  if (m && !MONTH.test(m)) fail(400, "Choose a month like 2027-01.");
  return m ?? lagosMonth(Date.now());
}

/** The people whose statements `s` can see, as SQL on sales_users u. */
function scope(s: SalesUser): { sql: string; params: string[] } {
  if (s.role === "head_of_sales") return { sql: "1 = 1", params: [] };
  if (s.role === "city_lead") return { sql: "(u.id = ? OR u.reports_to_id = ?)", params: [s.id, s.id] };
  return { sql: "u.id = ?", params: [s.id] };
}

async function canSee(db: D1Database, s: SalesUser, personId: string) {
  const sc = scope(s);
  const row = await db
    .prepare(`SELECT u.id, u.first_name, u.last_name, u.role, u.status FROM sales_users u WHERE u.id = ? AND ${sc.sql}`)
    .bind(personId, ...sc.params)
    .first<{ id: string; first_name: string; last_name: string; role: SalesUser["role"]; status: string }>();
  if (!row) fail(404, "Statement not found.");
  return row;
}

interface LineRow {
  id: string;
  sales_user_id: string;
  share: Share;
  kind: "earned" | "clawback";
  basis: Basis;
  net_kobo: number;
  rate_bp: number;
  amount_kobo: number;
  month: string;
  payment_id: string;
  paid_at: string;
  pay_amount: number;
  fee_kobo: number;
  plan_id: string;
  billing_cycle: "monthly" | "annual";
  refunded_at: string | null;
  church: string | null;
  prospect_id: string | null;
  first_name: string;
  last_name: string;
}

const LINE_SQL = `
  SELECT cl.*, p.paid_at, p.amount_kobo AS pay_amount, p.fee_kobo, p.plan_id, p.billing_cycle, p.refunded_at,
         COALESCE(t.name, e.name) AS church, (SELECT pr.id FROM prospects pr WHERE pr.team_id = p.team_id) AS prospect_id,
         u.first_name, u.last_name
    FROM commission_lines cl
    JOIN payments p ON p.id = cl.payment_id
    JOIN sales_users u ON u.id = cl.sales_user_id
    LEFT JOIN teams t ON t.id = p.team_id
    LEFT JOIN enterprise_accounts e ON e.id = p.enterprise_account_id`;

const lineJson = (l: LineRow) => ({
  id: l.id,
  share: l.share,
  kind: l.kind,
  basis: l.basis,
  netKobo: l.net_kobo,
  rateBp: l.rate_bp,
  amountKobo: l.amount_kobo,
  church: { name: l.church ?? "A church that has left Qrono", prospectId: l.prospect_id },
  payment: { id: l.payment_id, paidAt: l.paid_at, amountKobo: l.pay_amount, feeKobo: l.fee_kobo, plan: l.plan_id, cycle: l.billing_cycle, refundedAt: l.refunded_at },
});

async function payout(db: D1Database, month: string, personId: string) {
  return db
    .prepare(
      `SELECT cp.amount_kobo, cp.marked_at, b.first_name || ' ' || b.last_name AS by_name
         FROM commission_payouts cp JOIN sales_users b ON b.id = cp.marked_by WHERE cp.month = ? AND cp.sales_user_id = ?`,
    )
    .bind(month, personId)
    .first<{ amount_kobo: number; marked_at: string; by_name: string }>();
}

const SHARE_NAMES: Record<Share, string> = { agent: "Agent", city_lead: "City Lead", head_of_sales: "Head of Sales" };
const BASIS_NAMES: Record<Basis, string> = { month_1: "Monthly, 1st month", month_2: "Monthly, 2nd month", month_3_plus: "Monthly, 3rd month on", annual: "Yearly, first year", enterprise: "Enterprise" };
const naira = (kobo: number) => (kobo / 100).toFixed(2);

export const crmCommission = new Hono<CrmEnv>()
  .use(requireSales)

  /** The month's totals for everyone `s` can see, and the months there's anything to show. */
  .get("/commission", async (c) => {
    const s = me(c);
    const db = c.env.DB;
    const month = monthOf(c);
    const sc = scope(s);
    const { results: people } = await db
      .prepare(
        `SELECT u.id, u.first_name, u.last_name, u.role, u.status,
                COALESCE(SUM(CASE WHEN cl.kind = 'earned' THEN cl.amount_kobo END), 0) AS earned,
                COALESCE(SUM(CASE WHEN cl.kind = 'clawback' THEN cl.amount_kobo END), 0) AS clawed,
                COUNT(cl.id) AS n,
                cp.amount_kobo AS paid_amount, cp.marked_at AS paid_at
           FROM sales_users u
           LEFT JOIN commission_lines cl ON cl.sales_user_id = u.id AND cl.month = ?
           LEFT JOIN commission_payouts cp ON cp.sales_user_id = u.id AND cp.month = ?
          WHERE ${sc.sql}
          GROUP BY u.id
         HAVING n > 0 OR u.id = ? OR (u.status = 'active' AND ? <> 'head_of_sales')
          ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END, earned + clawed DESC, u.first_name`,
      )
      .bind(month, month, ...sc.params, s.id, s.role, s.id)
      .all<{ id: string; first_name: string; last_name: string; role: SalesUser["role"]; status: string; earned: number; clawed: number; n: number; paid_amount: number | null; paid_at: string | null }>();
    const { results: months } = await db
      .prepare(`SELECT DISTINCT cl.month FROM commission_lines cl JOIN sales_users u ON u.id = cl.sales_user_id WHERE ${sc.sql} ORDER BY cl.month DESC`)
      .bind(...sc.params)
      .all<{ month: string }>();
    const current = lagosMonth(Date.now());
    return c.json({
      month,
      currentMonth: current,
      months: [...new Set([current, month, ...months.map((m) => m.month)])].sort().reverse(),
      people: people.map((p) => ({
        id: p.id,
        name: `${p.first_name} ${p.last_name}`.trim(),
        role: p.role,
        status: p.status,
        earnedKobo: p.earned,
        clawbackKobo: p.clawed,
        totalKobo: p.earned + p.clawed,
        lines: p.n,
        paid: p.paid_at ? { amountKobo: p.paid_amount!, at: p.paid_at } : null,
      })),
    });
  })

  /** One person's statement for a month, payment by payment. */
  .get("/commission/people/:id", async (c) => {
    const s = me(c);
    const db = c.env.DB;
    const month = monthOf(c);
    const person = await canSee(db, s, c.req.param("id"));
    const { results } = await db.prepare(`${LINE_SQL} WHERE cl.sales_user_id = ? AND cl.month = ? ORDER BY p.paid_at, cl.share`).bind(person.id, month).all<LineRow>();
    const paid = await payout(db, month, person.id);
    return c.json({
      person: { id: person.id, name: `${person.first_name} ${person.last_name}`.trim(), role: person.role, status: person.status },
      month,
      totalKobo: results.reduce((n, l) => n + l.amount_kobo, 0),
      lines: results.map(lineJson),
      paid: paid ? { amountKobo: paid.amount_kobo, at: paid.marked_at, by: paid.by_name } : null,
    });
  })

  /** Head of Sales: this person's month has been paid (outside Qrono). Only for months that have ended. */
  .post("/commission/people/:id/paid", json(z.object({ month: z.string().regex(MONTH) })), async (c) => {
    const s = me(c);
    if (s.role !== "head_of_sales") fail(403, "Only the Head of Sales marks commission as paid.");
    const { month } = c.req.valid("json");
    if (month >= lagosMonth(Date.now())) fail(409, "A month can be marked paid once it has ended.");
    const person = await canSee(c.env.DB, s, c.req.param("id"));
    const total = await c.env.DB.prepare("SELECT COALESCE(SUM(amount_kobo), 0) AS n FROM commission_lines WHERE sales_user_id = ? AND month = ?").bind(person.id, month).first<{ n: number }>();
    await c.env.DB.prepare("INSERT OR IGNORE INTO commission_payouts (month, sales_user_id, amount_kobo, marked_by) VALUES (?, ?, ?, ?)").bind(month, person.id, total!.n, s.id).run();
    await audit(c.env.DB, s.id, "commission_marked_paid", "sales_user", person.id, { month, amountKobo: total!.n });
    return c.json({ ok: true });
  })

  /** Head of Sales: undo "paid", for a month marked by mistake. */
  .post("/commission/people/:id/unpaid", json(z.object({ month: z.string().regex(MONTH) })), async (c) => {
    const s = me(c);
    if (s.role !== "head_of_sales") fail(403, "Only the Head of Sales marks commission as paid.");
    const { month } = c.req.valid("json");
    await c.env.DB.prepare("DELETE FROM commission_payouts WHERE month = ? AND sales_user_id = ?").bind(month, c.req.param("id")).run();
    await audit(c.env.DB, s.id, "commission_unmarked_paid", "sales_user", c.req.param("id"), { month });
    return c.json({ ok: true });
  })

  /** CRM024 (Head of Sales): a refund made in Paystack (or, for older payments, Flutterwave). Commission on it is taken back this month. */
  .post("/payments/:id/refund", async (c) => {
    const s = me(c);
    if (s.role !== "head_of_sales") fail(403, "Only the Head of Sales records refunds.");
    const pay = await c.env.DB.prepare("SELECT id, status FROM payments WHERE id = ?").bind(c.req.param("id")).first<{ id: string; status: string }>();
    if (!pay) fail(404, "Payment not found.");
    if (pay.status === "refunded") fail(409, "This payment is already recorded as refunded.");
    const lines = await recordRefund(c.env.DB, pay.id, s.id);
    await audit(c.env.DB, s.id, "payment_refunded", "payment", pay.id, { commissionLines: lines });
    return c.json({ ok: true, month: lagosMonth(Date.now()) });
  })

  /** A month's statements as a spreadsheet, one row per line. City Leads get their team's. */
  .get("/export/commission.csv", async (c) => {
    const s = me(c);
    if (s.role === "fsa") fail(403, "Exports are for City Leads and the Head of Sales.");
    const month = monthOf(c);
    const sc = scope(s);
    const { results } = await c.env.DB.prepare(`${LINE_SQL} WHERE cl.month = ? AND ${sc.sql} ORDER BY u.first_name, u.last_name, p.paid_at, cl.share`).bind(month, ...sc.params).all<LineRow>();
    const body = csv([
      ["Month", "Person", "Share", "Church", "Paid on", "Plan", "Amount paid (NGN)", "Payment fee (NGN)", "Net after fee and VAT (NGN)", "Basis", "Rate (%)", "Commission (NGN)", "Clawback", "Refunded on"],
      ...results.map((l) => [
        l.month,
        `${l.first_name} ${l.last_name}`.trim(),
        SHARE_NAMES[l.share],
        l.church,
        l.paid_at.slice(0, 10),
        `${l.plan_id} (${l.billing_cycle})`,
        naira(l.pay_amount),
        naira(l.fee_kobo),
        naira(l.net_kobo),
        BASIS_NAMES[l.basis],
        (l.rate_bp / 100).toFixed(2),
        naira(l.amount_kobo),
        l.kind === "clawback" ? "Yes" : "",
        l.refunded_at?.slice(0, 10),
      ]),
    ]);
    return c.body(body, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="qrono-commission-${month}.csv"` });
  });

