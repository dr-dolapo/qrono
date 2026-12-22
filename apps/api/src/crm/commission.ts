import { newId, nowIso } from "../ids";

/**
 * Sales commission, January to December 2027 (PRD §12.3, Commission).
 *
 * Commission is worked out when a payment arrives and stored as one line per person and share,
 * so later changes in the team (someone leaving, a new City Lead) don't rewrite what was earned.
 * A refund adds negative lines in the month it's recorded. When a church's credit changes (an
 * approved claim, or the Head of Sales moving it), its lines are worked out again, except in
 * months already marked paid.
 */

const LAGOS = 60 * 60 * 1000;

export type Share = "agent" | "city_lead" | "head_of_sales";
export type Basis = "month_1" | "month_2" | "month_3_plus" | "annual" | "enterprise";
type Split = Record<Share, number>; // basis points: 10% = 1000

export const SCHEME_2027 = {
  /** Midnight 1 January 2027 to midnight 1 January 2028, Lagos time. */
  from: "2026-12-31T23:00:00.000Z",
  to: "2027-12-31T23:00:00.000Z",
  /** VAT is treated as included in Qrono's prices. */
  vatRate: 0.075,
  monthly: [
    { basis: "month_1", split: { agent: 8500, city_lead: 500, head_of_sales: 1000 } },
    { basis: "month_2", split: { agent: 5000, city_lead: 500, head_of_sales: 1000 } },
    { basis: "month_3_plus", split: { agent: 1000, city_lead: 500, head_of_sales: 1000 } },
  ] as { basis: Basis; split: Split }[],
  annual: { agent: 3000, city_lead: 1000, head_of_sales: 1500 } as Split,
};

/** The statement month a moment falls in, YYYY-MM, Lagos time. */
export const lagosMonth = (ms: number) => new Date(ms + LAGOS).toISOString().slice(0, 7);

export const inScheme = (paidAtIso: string) => paidAtIso >= SCHEME_2027.from && paidAtIso < SCHEME_2027.to;

/** What the commission is a percentage of: the payment less the payment provider's fee, less VAT. */
export const netOf = (amountKobo: number, feeKobo: number) => Math.max(0, Math.round((amountKobo - feeKobo) / (1 + SCHEME_2027.vatRate)));

export interface PaymentFacts {
  cycle: "monthly" | "annual";
  kind: "new" | "renewal" | "upgrade" | null;
}

/**
 * Which row of the table a team payment is paid at, given the team's earlier payments in 2027
 * (succeeded, oldest first). Null: no commission (a yearly renewal).
 */
export function basisFor(payment: PaymentFacts, earlier: PaymentFacts[]): { basis: Basis; split: Split } | null {
  const full = earlier.filter((p) => p.kind !== "upgrade");
  if (payment.cycle === "annual") {
    // First year only: a yearly renewal earns nothing. An upgrade is paid like the payment it tops up.
    if (payment.kind !== "upgrade" && full.some((p) => p.cycle === "annual")) return null;
    return { basis: "annual", split: SCHEME_2027.annual };
  }
  // Switching from yearly to monthly carries on at the 3rd-month rates, with no fresh first month.
  if (full.some((p) => p.cycle === "annual")) return SCHEME_2027.monthly[2]!;
  const before = full.filter((p) => p.cycle === "monthly").length;
  // An upgrade during a month is paid at that month's split.
  const month = payment.kind === "upgrade" ? Math.max(before, 1) : before + 1;
  return SCHEME_2027.monthly[Math.min(month, 3) - 1]!;
}

interface Person {
  id: string;
  role: "fsa" | "city_lead" | "head_of_sales";
  reports_to_id: string | null;
  status?: string;
}

/** Who holds each share. A leader who made the sale holds their own share too. */
export function whoEarns(agent: Person | null, agentsCityLead: Person | null, cityLeadForCity: string | null, headOfSales: string | null): Partial<Record<Share, string>> {
  const out: Partial<Record<Share, string>> = {};
  if (headOfSales) out.head_of_sales = headOfSales;
  if (!agent) {
    // No agent: Qrono keeps the agent share; the City Lead covering the church's city still earns.
    if (cityLeadForCity) out.city_lead = cityLeadForCity;
    return out;
  }
  out.agent = agent.id;
  if (agent.role === "city_lead") out.city_lead = agent.id;
  else if (agent.role === "fsa" && agentsCityLead?.role === "city_lead") out.city_lead = agentsCityLead.id;
  // The Head of Sales selling: no City Lead is involved, so that share stays with Qrono.
  if (agent.role === "head_of_sales") out.head_of_sales = agent.id;
  return out;
}

interface PaymentRow {
  id: string;
  team_id: string | null;
  enterprise_account_id: string | null;
  billing_cycle: "monthly" | "annual";
  kind: "new" | "renewal" | "upgrade" | null;
  amount_kobo: number;
  fee_kobo: number;
  status: string;
  paid_at: string;
}

async function person(db: D1Database, id: string | null | undefined): Promise<Person | null> {
  if (!id) return null;
  return db.prepare("SELECT id, role, reports_to_id, status FROM sales_users WHERE id = ?").bind(id).first<Person>();
}

async function headOfSales(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT id FROM sales_users WHERE role = 'head_of_sales' AND status = 'active' ORDER BY created_at LIMIT 1").first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * Works out and stores the commission on one payment. Safe to call again: a share already
 * recorded for the payment is left as it is.
 */
export async function recordCommission(db: D1Database, paymentId: string): Promise<number> {
  const p = await db.prepare("SELECT * FROM payments WHERE id = ?").bind(paymentId).first<PaymentRow>();
  if (!p || p.status !== "succeeded" || !inScheme(p.paid_at)) return 0;

  let basis: Basis;
  let split: Split;
  let earners: Partial<Record<Share, string>>;
  const head = await headOfSales(db);

  if (p.enterprise_account_id) {
    const acc = await db
      .prepare("SELECT credited_to, commission_agent_bp, commission_city_lead_bp, commission_head_bp FROM enterprise_accounts WHERE id = ?")
      .bind(p.enterprise_account_id)
      .first<{ credited_to: string | null; commission_agent_bp: number | null; commission_city_lead_bp: number | null; commission_head_bp: number | null }>();
    if (!acc) return 0;
    basis = "enterprise";
    split = { agent: acc.commission_agent_bp ?? 0, city_lead: acc.commission_city_lead_bp ?? 0, head_of_sales: acc.commission_head_bp ?? 0 };
    const agent = await person(db, acc.credited_to);
    earners = whoEarns(agent, await person(db, agent?.reports_to_id), null, head);
  } else if (p.team_id) {
    const { results: earlier } = await db
      .prepare(
        `SELECT billing_cycle AS cycle, kind FROM payments
          WHERE team_id = ? AND status = 'succeeded' AND paid_at >= ? AND (paid_at < ? OR (paid_at = ? AND created_at < (SELECT created_at FROM payments WHERE id = ?)))
          ORDER BY paid_at`,
      )
      .bind(p.team_id, SCHEME_2027.from, p.paid_at, p.paid_at, p.id)
      .all<PaymentFacts>();
    const row = basisFor({ cycle: p.billing_cycle, kind: p.kind }, earlier);
    if (!row) return 0;
    ({ basis, split } = row);
    const attribution = await db.prepare("SELECT sales_user_id FROM attributions WHERE team_id = ?").bind(p.team_id).first<{ sales_user_id: string }>();
    // Someone who left with nobody taking over their churches: treated as no agent.
    const credited = await person(db, attribution?.sales_user_id);
    const agent = credited?.status === "active" ? credited : null;
    const cityLead = agent
      ? null
      : (
          await db
            .prepare(
              `SELECT c.city_lead_id FROM prospects pr JOIN cities c ON c.id = pr.city_id JOIN sales_users u ON u.id = c.city_lead_id
                WHERE pr.team_id = ? AND u.status = 'active'`,
            )
            .bind(p.team_id)
            .first<{ city_lead_id: string }>()
        )?.city_lead_id ?? null;
    earners = whoEarns(agent, await person(db, agent?.reports_to_id), cityLead, head);
  } else {
    return 0;
  }

  const net = netOf(p.amount_kobo, p.fee_kobo);
  const month = lagosMonth(Date.parse(p.paid_at));
  const lines = (Object.keys(earners) as Share[])
    .filter((share) => split[share] > 0)
    .map((share) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO commission_lines (id, payment_id, sales_user_id, share, kind, basis, net_kobo, rate_bp, amount_kobo, month)
           VALUES (?, ?, ?, ?, 'earned', ?, ?, ?, ?, ?)`,
        )
        .bind(newId(), p.id, earners[share]!, share, basis, net, split[share], Math.round((net * split[share]) / 10_000), month),
    );
  if (lines.length) await db.batch(lines);
  return lines.length;
}

/** Months a person has been marked paid for. Lines in them are never rewritten. */
const PAID = "EXISTS (SELECT 1 FROM commission_payouts cp WHERE cp.month = cl.month AND cp.sales_user_id = cl.sales_user_id)";

/**
 * A church's credit changed: work its commission out again, except lines in months already paid.
 * (A payment with any paid line keeps all its lines, so nobody is paid twice for one share.)
 */
export async function recomputeTeam(db: D1Database, teamId: string) {
  const { results } = await db
    .prepare(
      `SELECT p.id FROM payments p WHERE p.team_id = ? AND p.status = 'succeeded' AND p.paid_at >= ? AND p.paid_at < ?
          AND NOT EXISTS (SELECT 1 FROM commission_lines cl WHERE cl.payment_id = p.id AND ${PAID})
        ORDER BY p.paid_at`,
    )
    .bind(teamId, SCHEME_2027.from, SCHEME_2027.to)
    .all<{ id: string }>();
  if (!results.length) return;
  await db.batch(results.map((r) => db.prepare("DELETE FROM commission_lines WHERE payment_id = ? AND kind = 'earned'").bind(r.id)));
  for (const r of results) await recordCommission(db, r.id);
}

/**
 * A refund made in Paystack (or Flutterwave, for older payments), recorded by the Head of Sales. The payment stops counting, and
 * each share earned on it is taken back on this month's statement.
 */
export async function recordRefund(db: D1Database, paymentId: string, byId: string, now = Date.now()) {
  const month = lagosMonth(now);
  const { results: earned } = await db
    .prepare("SELECT * FROM commission_lines WHERE payment_id = ? AND kind = 'earned'")
    .bind(paymentId)
    .all<{ sales_user_id: string; share: Share; basis: Basis; net_kobo: number; rate_bp: number; amount_kobo: number }>();
  await db.batch([
    db.prepare("UPDATE payments SET status = 'refunded', refunded_at = ?, refunded_by = ? WHERE id = ?").bind(nowIso(), byId, paymentId),
    ...earned.map((l) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO commission_lines (id, payment_id, sales_user_id, share, kind, basis, net_kobo, rate_bp, amount_kobo, month)
           VALUES (?, ?, ?, ?, 'clawback', ?, ?, ?, ?, ?)`,
        )
        .bind(newId(), paymentId, l.sales_user_id, l.share, l.basis, l.net_kobo, l.rate_bp, -l.amount_kobo, month),
    ),
  ]);
  return earned.length;
}
