import { Hono, type Context } from "hono";
import { fail } from "../../errors";
import { PROSPECT_COLUMNS, PROSPECT_JOINS, STAGES, prospectJson, stageOf, visibleTo, type ProspectRow, type Stage } from "../../crm/pipeline";
import { me, requireSales, type CrmEnv, type SalesUser } from "../../crm/session";
import { ROLE_NAMES } from "../../crm/emails";

const DAY = 24 * 60 * 60 * 1000;
const LAGOS = 60 * 60 * 1000;

/** The date range asked for (?from=2026-12-01&to=2026-12-31, Lagos days, inclusive). Defaults to this month so far. */
function range(c: Context<CrmEnv>): { from: string; to: string; fromDay: string; toDay: string } {
  const valid = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const today = new Date(Date.now() + LAGOS).toISOString().slice(0, 10);
  const toDay = valid(c.req.query("to")) ?? today;
  const fromDay = valid(c.req.query("from")) ?? `${today.slice(0, 8)}01`;
  if (fromDay > toDay) fail(400, "The start date must be before the end date.");
  const lagos = (day: string) => Date.parse(`${day}T00:00:00.000Z`) - LAGOS;
  return { from: new Date(lagos(fromDay)).toISOString(), to: new Date(lagos(toDay) + DAY).toISOString(), fromDay, toDay };
}

/** The people a leader reports on: the Head of Sales everyone, a City Lead themselves and their agents. */
async function peopleInScope(db: D1Database, s: SalesUser) {
  const { results } = await db
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.role, u.status, u.reports_to_id, u.agent_code,
              (SELECT group_concat(ci.name, ', ') FROM cities ci WHERE ci.city_lead_id = u.id) AS cities
         FROM sales_users u WHERE ${s.role === "head_of_sales" ? "1 = 1" : "(u.id = ? OR u.reports_to_id = ?)"}
        ORDER BY u.status, CASE u.role WHEN 'head_of_sales' THEN 0 WHEN 'city_lead' THEN 1 ELSE 2 END, u.first_name`,
    )
    .bind(...(s.role === "head_of_sales" ? [] : [s.id, s.id]))
    .all<{ id: string; first_name: string; last_name: string; role: keyof typeof ROLE_NAMES; status: string; reports_to_id: string | null; agent_code: string; cities: string | null }>();
  return results;
}

const emptyCounts = () => Object.fromEntries(STAGES.map((st) => [st, 0])) as Record<Stage, number>;

/** PRD §12.7: the City Lead and Head of Sales view, worked out live from the CRM. */
async function buildReport(c: Context<CrmEnv>, s: SalesUser) {
  const db = c.env.DB;
  const r = range(c);
  const now = Date.now();
  const people = await peopleInScope(db, s);
  const ids = new Set(people.map((p) => p.id));
  const scope = visibleTo(s);
  const { results: prospects } = await db.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS} WHERE ${scope.sql}`).bind(...scope.params).all<ProspectRow>();

  // Per-person activity in the range, in one pass each.
  const perPerson = async (sql: string) => {
    const { results } = await db.prepare(sql).bind(r.from, r.to).all<{ id: string; n: number }>();
    return new Map(results.map((x) => [x.id, x.n]));
  };
  const [leadsAdded, visits, trialsStarted, conversions, revenue, lastActive] = await Promise.all([
    perPerson("SELECT created_by AS id, COUNT(*) AS n FROM prospects WHERE source = 'fsa' AND created_at >= ? AND created_at < ? GROUP BY created_by"),
    perPerson("SELECT author_id AS id, COUNT(*) AS n FROM activities WHERE type IN ('visit', 'call') AND occurred_at >= ? AND occurred_at < ? GROUP BY author_id"),
    perPerson("SELECT sales_user_id AS id, COUNT(*) AS n FROM attributions WHERE attributed_at >= ? AND attributed_at < ? GROUP BY sales_user_id"),
    perPerson(
      "SELECT a.sales_user_id AS id, COUNT(*) AS n FROM attributions a JOIN subscriptions s ON s.team_id = a.team_id WHERE s.first_paid_at >= ? AND s.first_paid_at < ? GROUP BY a.sales_user_id",
    ),
    perPerson("SELECT credited_to AS id, SUM(amount_kobo) AS n FROM payments WHERE status = 'succeeded' AND paid_at >= ? AND paid_at < ? GROUP BY credited_to"),
    db
      .prepare("SELECT author_id AS id, MAX(occurred_at) AS at FROM activities WHERE author_id IS NOT NULL AND type <> 'system' GROUP BY author_id")
      .all<{ id: string; at: string }>()
      .then((x) => new Map(x.results.map((y) => [y.id, y.at]))),
  ]);

  const rows = people.map((p) => {
    const counts = emptyCounts();
    for (const pr of prospects) if (pr.owner_id === p.id) counts[stageOf(pr, now)] += 1;
    const started = trialsStarted.get(p.id) ?? 0;
    const paid = conversions.get(p.id) ?? 0;
    const last = lastActive.get(p.id) ?? null;
    return {
      id: p.id,
      name: `${p.first_name} ${p.last_name}`.trim(),
      role: p.role,
      status: p.status,
      reportsToId: p.reports_to_id,
      agentCode: p.agent_code,
      cities: p.cities,
      counts,
      leadsAdded: leadsAdded.get(p.id) ?? 0,
      visitsAndCalls: visits.get(p.id) ?? 0,
      trialsStarted: started,
      newPaying: paid,
      revenueKobo: revenue.get(p.id) ?? 0,
      lastActiveAt: last,
      // PRD §12.7: agents with nothing logged for a week.
      quiet: p.status === "active" && p.role === "fsa" && (!last || now - Date.parse(last) > 7 * DAY),
    };
  });

  // By city: prospects in each city, and revenue from those churches in the range.
  const cityWhere = s.role === "head_of_sales" ? "1 = 1" : "c.city_lead_id = ?";
  const { results: cities } = await db
    .prepare(
      `SELECT c.id, c.name, c.state, u.first_name || ' ' || u.last_name AS lead_name,
              (SELECT COALESCE(SUM(pay.amount_kobo), 0) FROM payments pay JOIN prospects pp ON pp.team_id = pay.team_id
                WHERE pp.city_id = c.id AND pay.status = 'succeeded' AND pay.paid_at >= ? AND pay.paid_at < ?) AS revenue
         FROM cities c LEFT JOIN sales_users u ON u.id = c.city_lead_id WHERE ${cityWhere} ORDER BY c.state, c.name`,
    )
    .bind(r.from, r.to, ...(s.role === "head_of_sales" ? [] : [s.id]))
    .all<{ id: string; name: string; state: string; lead_name: string | null; revenue: number }>();
  const byCity = cities.map((ci) => {
    const counts = emptyCounts();
    for (const pr of prospects) if (pr.city_id === ci.id) counts[stageOf(pr, now)] += 1;
    return { id: ci.id, name: ci.name, state: ci.state, cityLead: ci.lead_name?.trim() || null, counts, revenueKobo: ci.revenue };
  });

  // Revenue by month for the last 6 months (Lagos months), for the people in scope.
  const months: { month: string; revenueKobo: number }[] = [];
  const local = new Date(now + LAGOS);
  for (let i = 5; i >= 0; i--) {
    const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - i, 1) - LAGOS;
    const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - i + 1, 1) - LAGOS;
    const placeholders = [...ids].map(() => "?").join(",") || "''";
    const sum = await db
      .prepare(
        `SELECT COALESCE(SUM(amount_kobo), 0) AS n FROM payments WHERE status = 'succeeded' AND paid_at >= ? AND paid_at < ?
           ${s.role === "head_of_sales" ? "" : `AND credited_to IN (${placeholders})`}`,
      )
      .bind(new Date(start).toISOString(), new Date(end).toISOString(), ...(s.role === "head_of_sales" ? [] : [...ids]))
      .first<{ n: number }>();
    months.push({ month: new Date(start + LAGOS).toISOString().slice(0, 7), revenueKobo: sum?.n ?? 0 });
  }

  // Claims waiting for a decision, oldest first; over 7 days counts as ageing (PRD §12.5).
  const { results: pending } = await db
    .prepare(
      `SELECT cl.id, cl.created_at, t.name AS team_name, s.first_name || ' ' || s.last_name AS claimant
         FROM claims cl JOIN teams t ON t.id = cl.team_id JOIN sales_users s ON s.id = cl.sales_user_id
        WHERE cl.status = 'pending' ${s.role === "head_of_sales" ? "" : "AND s.reports_to_id = ?"} ORDER BY cl.created_at`,
    )
    .bind(...(s.role === "head_of_sales" ? [] : [s.id]))
    .all<{ id: string; created_at: string; team_name: string; claimant: string }>();

  // Totals now, and a week ago from the nightly snapshots (when there's one).
  const totals = emptyCounts();
  for (const pr of prospects) totals[stageOf(pr, now)] += 1;
  const weekAgoDay = new Date(now + LAGOS - 7 * DAY).toISOString().slice(0, 10);
  const snaps =
    s.role === "head_of_sales"
      ? await db.prepare("SELECT counts_by_stage FROM metric_snapshots WHERE date = ? AND scope = 'national'").bind(weekAgoDay).all<{ counts_by_stage: string }>()
      : await db
          .prepare(
            `SELECT counts_by_stage FROM metric_snapshots WHERE date = ? AND scope = 'sales_user' AND scope_id IN (${[...ids].map(() => "?").join(",") || "''"})`,
          )
          .bind(weekAgoDay, ...ids)
          .all<{ counts_by_stage: string }>();
  let weekAgo: Record<Stage, number> | null = null;
  if (snaps.results.length) {
    weekAgo = emptyCounts();
    for (const snap of snaps.results) for (const [k, v] of Object.entries(JSON.parse(snap.counts_by_stage) as Record<Stage, number>)) weekAgo[k as Stage] += v;
  }

  return {
    range: { from: r.fromDay, to: r.toDay },
    totals,
    weekAgo,
    unassigned: prospects.filter((p) => !p.owner_id).length,
    people: rows,
    byCity,
    revenueByMonth: months,
    claims: pending.map((p) => ({ id: p.id, team: p.team_name, claimant: p.claimant.trim(), ageDays: Math.floor((now - Date.parse(p.created_at)) / DAY) })),
    prospects,
  };
}

/** CSV with quoting, and a leading ' on cells a spreadsheet would treat as a formula. */
export function csv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

const naira = (kobo: number) => (kobo / 100).toFixed(2);

/** Reports and exports for City Leads and the Head of Sales (PRD §12.7, CRM016, CRM020). */
export const crmReports = new Hono<CrmEnv>()
  .use(requireSales)
  .use("/report", async (c, next) => {
    if (me(c).role === "fsa") fail(403, "Reports are for City Leads and the Head of Sales.");
    await next();
  })
  .use("/export/*", async (c, next) => {
    if (me(c).role === "fsa") fail(403, "Exports are for City Leads and the Head of Sales.");
    await next();
  })

  .get("/report", async (c) => {
    const { prospects: _p, ...report } = await buildReport(c, me(c));
    return c.json(report);
  })

  .get("/export/prospects.csv", async (c) => {
    const s = me(c);
    const scope = visibleTo(s);
    const { results } = await c.env.DB.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS} WHERE ${scope.sql} ORDER BY p.created_at`).bind(...scope.params).all<ProspectRow>();
    const now = Date.now();
    const body = csv([
      ["Church", "Stage", "City", "State", "With", "Credited to", "Contact", "Phone", "Email", "Qrono team", "Plan", "Trial ends", "Paying since", "Source", "Added"],
      ...results.map((r) => {
        const p = prospectJson(r, now);
        return [
          p.name, p.stage, p.city?.name, p.city?.state, p.owner?.name ?? "Unassigned", p.team?.creditedTo?.name, p.contact.name, p.contact.phone, p.contact.email,
          p.team?.name, p.team?.plan, p.team?.trialEndsAt?.slice(0, 10), p.team?.paidSince?.slice(0, 10), p.source, p.createdAt.slice(0, 10),
        ];
      }),
    ]);
    return c.body(body, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="qrono-prospects-${new Date().toISOString().slice(0, 10)}.csv"` });
  })

  .get("/export/team.csv", async (c) => {
    const report = await buildReport(c, me(c));
    const body = csv([
      ["Name", "Role", "Status", "Agent code", "Cities", "Leads added", "Visits and calls", "Trials started", "New paying", "Credited revenue (NGN)", ...STAGES.map((st) => `Now: ${st}`), "Last active"],
      ...report.people.map((p) => [
        p.name, ROLE_NAMES[p.role], p.status, p.agentCode, p.cities, p.leadsAdded, p.visitsAndCalls, p.trialsStarted, p.newPaying, naira(p.revenueKobo),
        ...STAGES.map((st) => p.counts[st]), p.lastActiveAt?.slice(0, 10),
      ]),
    ]);
    return c.body(body, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="qrono-sales-team-${report.range.from}-to-${report.range.to}.csv"`,
    });
  });
