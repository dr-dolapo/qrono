import { newSecretToken, sha256Hex } from "../auth/crypto";
import { newId, nowIso } from "../ids";

export type CrmTokenPurpose = "set_password" | "password_reset";
const TTL: Record<CrmTokenPurpose, number> = { set_password: 7 * 24 * 60 * 60 * 1000, password_reset: 60 * 60 * 1000 };

/** A one-time link token for a sales user, replacing any unused one of the same kind. */
export async function issueCrmToken(db: D1Database, salesUserId: string, purpose: CrmTokenPurpose): Promise<string> {
  const token = newSecretToken();
  await db.batch([
    db.prepare("DELETE FROM crm_tokens WHERE sales_user_id = ? AND purpose = ? AND used_at IS NULL").bind(salesUserId, purpose),
    db
      .prepare("INSERT INTO crm_tokens (id, sales_user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(newId(), salesUserId, purpose, await sha256Hex(token), new Date(Date.now() + TTL[purpose]).toISOString()),
  ]);
  return token;
}

/** Uses up a token (either kind) and returns its sales user, or null if unknown, used or expired. */
export async function consumeCrmToken(db: D1Database, token: string): Promise<string | null> {
  const now = nowIso();
  const row = await db
    .prepare("UPDATE crm_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING sales_user_id")
    .bind(now, await sha256Hex(token), now)
    .first<{ sales_user_id: string }>();
  return row?.sales_user_id ?? null;
}

/** A church contact's link to choose their Qrono password (7 days). */
export async function issueSetupToken(db: D1Database, userId: string): Promise<string> {
  const token = newSecretToken();
  await db.batch([
    db.prepare("DELETE FROM account_setup_tokens WHERE user_id = ? AND used_at IS NULL").bind(userId),
    db
      .prepare("INSERT INTO account_setup_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)")
      .bind(newId(), userId, await sha256Hex(token), new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()),
  ]);
  return token;
}

export async function audit(db: D1Database, actorId: string | null, action: string, subjectType: string, subjectId: string | null, details?: unknown) {
  await db
    .prepare("INSERT INTO crm_audit_log (id, actor_id, action, subject_type, subject_id, details) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(newId(), actorId, action, subjectType, subjectId, details === undefined ? null : JSON.stringify(details))
    .run();
}
