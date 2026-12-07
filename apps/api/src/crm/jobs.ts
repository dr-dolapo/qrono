import type { Env } from "../env";
import { nowIso } from "../ids";
import { sendEmail } from "../mail";
import { contactReminderEmail } from "./emails";
import { issueSetupToken } from "./tokens";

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
