import type { Env } from "../env";
import { nowIso } from "../ids";
import { sendEmail } from "../mail";
import { contactReminderEmail } from "./emails";
import { issueSetupToken } from "./tokens";
import { PROSPECT_COLUMNS, PROSPECT_JOINS, STAGES, stageOf, type ProspectRow, type Stage } from "./pipeline";

const HOUR = 60 * 60 * 1000;

/**
 * PRD §12.4: a church contact who hasn't chosen a password 48 hours after their agent started
 * the trial gets one reminder (with a fresh link). The agent sees them under "Waiting for the
 * church" on their dashboard. Returns how many reminders went out.
 */
export async function runCrmJobs(env: Env, now = Date.now()): Promise<number> {
  const db = env.DB;
  const { results } = await db
    .prepare(
      `SELECT p.id, t.name AS team_name, u.id AS user_id, u.first_name, u.email
         FROM prospects p JOIN teams t ON t.id = p.team_id JOIN users u ON u.id = t.created_by
        WHERE p.setup_sent_at IS NOT NULL AND p.setup_reminded_at IS NULL AND p.setup_sent_at <= ?
          AND u.email_verified_at IS NULL AND u.deleted_at IS NULL
        LIMIT 100`,
    )
    .bind(new Date(now - 48 * HOUR).toISOString())
    .all<{ id: string; team_name: string; user_id: string; first_name: string; email: string }>();
  let sent = 0;
  for (const r of results) {
    // Claim it first, so overlapping runs never send it twice.
    const claimed = await db.prepare("UPDATE prospects SET setup_reminded_at = ? WHERE id = ? AND setup_reminded_at IS NULL").bind(nowIso(), r.id).run();
    if (!claimed.meta.changes) continue;
    const token = await issueSetupToken(db, r.user_id);
    if (await sendEmail(env, { to: r.email, ...contactReminderEmail(r.first_name, r.team_name, `${env.APP_ORIGIN}/welcome?token=${encodeURIComponent(token)}`) })) sent += 1;
  }
  return sent;
}

/**
 * PRD §12.7: once a day (the first cron run after midnight in Lagos), save each person's,
 * each city's and the national pipeline counts, so reports can show how things have moved.
 */
export async function runSnapshots(env: Env, now = Date.now()): Promise<boolean> {
  const db = env.DB;
  const day = new Date(now + HOUR).toISOString().slice(0, 10);
  const done = await db.prepare("SELECT 1 FROM metric_snapshots WHERE date = ? AND scope = 'national'").bind(day).first();
  if (done) return false;
  const { results } = await db.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS}`).all<ProspectRow>();
  const empty = () => Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  const byUser = new Map<string, Record<Stage, number>>();
  const byCity = new Map<string, Record<Stage, number>>();
  const national = empty();
  for (const p of results) {
    const stage = stageOf(p, now);
    national[stage] += 1;
    if (p.owner_id) (byUser.get(p.owner_id) ?? byUser.set(p.owner_id, empty()).get(p.owner_id)!)[stage] += 1;
    if (p.city_id) (byCity.get(p.city_id) ?? byCity.set(p.city_id, empty()).get(p.city_id)!)[stage] += 1;
  }
  const { results: revenue } = await db
    .prepare("SELECT credited_to AS id, SUM(amount_kobo) AS n FROM payments WHERE status = 'succeeded' AND credited_to IS NOT NULL GROUP BY credited_to")
    .all<{ id: string; n: number }>();
  const rev = new Map(revenue.map((r) => [r.id, r.n]));
  const insert = (scope: string, id: string, counts: Record<Stage, number>, kobo = 0) =>
    db
      .prepare("INSERT INTO metric_snapshots (date, scope, scope_id, counts_by_stage, credited_revenue_kobo) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .bind(day, scope, id, JSON.stringify(counts), kobo);
  const statements = [
    ...[...byUser].map(([id, counts]) => insert("sales_user", id, counts, rev.get(id) ?? 0)),
    ...[...byCity].map(([id, counts]) => insert("city", id, counts)),
  ];
  for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
  // National last: it marks the day as done.
  await insert("national", "", national).run();
  return true;
}
