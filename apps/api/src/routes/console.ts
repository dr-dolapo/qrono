import { Hono, type Context } from "hono";
import { z } from "zod";
import { DUMMY_PASSWORD_HASH, hashPassword, newSecretToken, sha256Hex, verifyPassword } from "../auth/crypto";
import { RULES, blockedUntil, clearAttempts, clientIp, minutesFrom, recordAttempt, useAllowance } from "../auth/limits";
import { inBackground } from "../auth/session";
import { openSecret, sealSecret } from "../console/secrets";
import {
  endStaffSession,
  loadStaffSession,
  requireAccess,
  requireStaff,
  requireStage,
  staffAudit,
  startStaffSession,
  toStaff,
  type ConsoleEnv,
  type StaffRow,
} from "../console/session";
import { consoleSecurity, twoStepOn } from "../console/security";
import { consoleData } from "./consoleData";
import { consoleSupport } from "./consoleSupport";
import { matchTotp, newRecoveryCodes, newTotpSecret, normaliseRecoveryCode, otpauthUri } from "../console/totp";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId, nowIso } from "../ids";
import { layout, sendEmail } from "../mail";
import { emailField, json, tokenField } from "../validation";

const consoleOrigin = (c: Context<ConsoleEnv>) => c.env.CONSOLE_ORIGIN ?? c.env.APP_ORIGIN;
/** The key that seals authenticator secrets. Production gets a real one from the deploy; elsewhere a fixed one is fine. */
const consoleKey = (c: Context<ConsoleEnv>) => c.env.CONSOLE_KEY ?? (c.env.APP_ENV === "production" ? fail(503, "The Console's key is missing.") : "development-only-console-key");
const RESET_TTL_MS = 60 * 60 * 1000;
const asApp = (c: Context<ConsoleEnv>) => c as unknown as Context<AppEnv>;

const staffPassword = z.string({ error: "Enter a password." }).min(12, { error: "Use at least 12 characters." }).max(200, { error: "Use at most 200 characters." });
const codeField = z.string({ error: "Enter the 6-digit code." }).trim().regex(/^\d{3}\s?\d{3}$/, { error: "Enter the 6-digit code from your authenticator app." });

async function staffById(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM staff_users WHERE id = ?").bind(id).first<StaffRow>();
}

function pausedMessage(now: number, until: number) {
  return `Too many failed attempts. Signing in is paused for ${minutesFrom(now, until)}.`;
}

/**
 * The internal Console's API, at /api/console (PRD §13). Phase 0: signing in with a password and
 * an authenticator code, recovery codes, setting a password from an emailed link, and the audit log.
 */
export const consoleApi = new Hono<ConsoleEnv>()
  .use(requireAccess)
  .use(loadStaffSession)

  /** Step 1: email and password. Then a code (or, the first time, setting up the authenticator app). */
  .post(
    "/auth/login",
    json(z.object({ email: emailField, password: z.string({ error: "Enter your password." }).min(1, { error: "Enter your password." }).max(200) })),
    async (c) => {
      const { email, password } = c.req.valid("json");
      const accessEmail = c.get("accessEmail");
      if (accessEmail && accessEmail !== email.toLowerCase()) fail(403, "Sign in with the same email you used for Cloudflare Access.", { code: "access_email_mismatch" });
      const emailKey = `console-login:email:${email}`;
      const ipKey = `console-login:ip:${clientIp(asApp(c))}`;
      const now = Date.now();
      const paused = Math.max((await blockedUntil(c.env.DB, emailKey, now)) ?? 0, (await blockedUntil(c.env.DB, ipKey, now)) ?? 0);
      if (paused) fail(429, pausedMessage(now, paused), { code: "too_many_attempts" });

      const row = await c.env.DB.prepare("SELECT * FROM staff_users WHERE email = ?").bind(email).first<StaffRow>();
      const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
      if (!row || !row.password_hash || !ok || row.status !== "active") {
        if (row) await staffAudit(c, { staffUserId: row.id, action: "auth.password_failed" });
        const until = Math.max((await recordAttempt(c.env.DB, emailKey, RULES.loginPerEmail, now)) ?? 0, (await recordAttempt(c.env.DB, ipKey, RULES.loginPerIp, now)) ?? 0);
        if (until) fail(429, pausedMessage(now, until), { code: "too_many_attempts" });
        fail(401, "That email and password don't match.");
      }
      await clearAttempts(c.env.DB, emailKey);
      // Two-step sign-in is off for now: the password is enough (PRD §13.3, to be turned back on).
      if (!twoStepOn(c.env)) {
        await c.env.DB.prepare("UPDATE staff_users SET last_sign_in_at = ? WHERE id = ?").bind(nowIso(), row.id).run();
        const sessionEndsAt = await startStaffSession(c, row.id, "full");
        await staffAudit(c, { staffUserId: row.id, action: "auth.signed_in", after: { with: "password" } });
        return c.json({ next: "done", staff: toStaff(row), sessionEndsAt });
      }
      const next = row.totp_confirmed_at ? "code" : "setup";
      await startStaffSession(c, row.id, next === "code" ? "password" : "setup");
      return c.json({ next });
    },
  )

  /** First sign-in: a new authenticator secret, shown as a QR code (and as text, to type in). */
  .get("/auth/setup", async (c) => {
    const staff = requireStage(c, "setup");
    const row = (await staffById(c.env.DB, staff.id))!;
    let secret: string;
    if (row.totp_secret && !row.totp_confirmed_at) {
      secret = await openSecret(consoleKey(c), row.totp_secret);
    } else {
      secret = newTotpSecret();
      await c.env.DB.prepare("UPDATE staff_users SET totp_secret = ?, updated_at = ? WHERE id = ?").bind(await sealSecret(consoleKey(c), secret), nowIso(), staff.id).run();
    }
    return c.json({ secret, uri: otpauthUri(secret, staff.email) });
  })

  /** First sign-in: the first code proves the app is set up. Recovery codes are shown once, here. */
  .post("/auth/setup", json(z.object({ code: codeField })), async (c) => {
    const staff = requireStage(c, "setup");
    const row = (await staffById(c.env.DB, staff.id))!;
    if (!row.totp_secret || row.totp_confirmed_at) fail(409, "Start again from signing in.", { code: "sign_in_again" });
    const step = await matchTotp(await openSecret(consoleKey(c), row.totp_secret), c.req.valid("json").code);
    if (step === null) fail(400, "That code didn't match. Check the time on your phone is right, and use the newest code.", { code: "wrong_code" });
    const codes = newRecoveryCodes();
    const hashes = await Promise.all(codes.map((code) => sha256Hex(normaliseRecoveryCode(code))));
    const now = nowIso();
    await c.env.DB.prepare(
      "UPDATE staff_users SET totp_confirmed_at = ?, totp_last_step = ?, recovery_codes = ?, last_sign_in_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(now, step, JSON.stringify(hashes), now, now, staff.id)
      .run();
    const expiresAt = await startStaffSession(c, staff.id, "full");
    await staffAudit(c, { staffUserId: staff.id, action: "auth.two_step_set_up" });
    await staffAudit(c, { staffUserId: staff.id, action: "auth.signed_in", after: { with: "authenticator" } });
    return c.json({ staff, sessionEndsAt: expiresAt, recoveryCodes: codes });
  })

  /** Step 2: the code from the authenticator app, or a recovery code. */
  .post(
    "/auth/code",
    json(z.object({ code: z.string().trim().max(20).optional(), recoveryCode: z.string().trim().max(30).optional() }).refine((v) => v.code || v.recoveryCode, { error: "Enter the 6-digit code." })),
    async (c) => {
      const staff = requireStage(c, "password");
      const { code, recoveryCode } = c.req.valid("json");
      const key = `console-code:${staff.id}`;
      const now = Date.now();
      const paused = await blockedUntil(c.env.DB, key, now);
      if (paused) fail(429, pausedMessage(now, paused), { code: "too_many_attempts" });
      const row = (await staffById(c.env.DB, staff.id))!;

      let method: "authenticator" | "recovery_code" | null = null;
      let remaining: number | undefined;
      if (code) {
        const step = row.totp_secret ? await matchTotp(await openSecret(consoleKey(c), row.totp_secret), code, now, row.totp_last_step) : null;
        if (step !== null) {
          // Only this step or later can be used from now on, so the same code can't be used twice.
          const claimed = await c.env.DB.prepare("UPDATE staff_users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)")
            .bind(step, staff.id, step)
            .run();
          if (claimed.meta.changes) method = "authenticator";
        }
      } else if (recoveryCode) {
        const hashes: string[] = JSON.parse(row.recovery_codes ?? "[]");
        const hash = await sha256Hex(normaliseRecoveryCode(recoveryCode));
        if (hashes.includes(hash)) {
          const left = hashes.filter((h) => h !== hash);
          const claimed = await c.env.DB.prepare("UPDATE staff_users SET recovery_codes = ? WHERE id = ? AND recovery_codes = ?")
            .bind(JSON.stringify(left), staff.id, row.recovery_codes)
            .run();
          if (claimed.meta.changes) {
            method = "recovery_code";
            remaining = left.length;
          }
        }
      }
      if (!method) {
        await staffAudit(c, { staffUserId: staff.id, action: "auth.code_failed" });
        const until = await recordAttempt(c.env.DB, key, RULES.loginPerEmail, now);
        if (until) {
          await endStaffSession(c);
          fail(429, pausedMessage(now, until), { code: "too_many_attempts" });
        }
        fail(400, code ? "That code didn't match. Use the newest code from your authenticator app." : "That recovery code didn't match, or has been used.", { code: "wrong_code" });
      }
      await clearAttempts(c.env.DB, key);
      await c.env.DB.prepare("UPDATE staff_users SET last_sign_in_at = ? WHERE id = ?").bind(nowIso(), staff.id).run();
      const expiresAt = await startStaffSession(c, staff.id, "full");
      await staffAudit(c, { staffUserId: staff.id, action: "auth.signed_in", after: { with: method, ...(remaining !== undefined ? { recoveryCodesLeft: remaining } : {}) } });
      return c.json({ staff: toStaff(row), sessionEndsAt: expiresAt, ...(remaining !== undefined ? { recoveryCodesLeft: remaining } : {}) });
    },
  )

  .post("/auth/logout", async (c) => {
    const staff = c.get("staff");
    if (staff) await staffAudit(c, { staffUserId: staff.id, action: "auth.signed_out" });
    await endStaffSession(c);
    return c.json({ signedOut: true });
  })

  /** Always answers the same, so it can't be used to find staff accounts. */
  .post("/auth/forgot-password", json(z.object({ email: emailField })), async (c) => {
    const { email } = c.req.valid("json");
    const capped = await useAllowance(c.env.DB, `console-reset:email:${email}`, RULES.resetPerEmail);
    const row = capped ? null : await c.env.DB.prepare("SELECT * FROM staff_users WHERE email = ? AND status = 'active'").bind(email).first<StaffRow>();
    if (row) {
      const token = newSecretToken();
      await c.env.DB.batch([
        c.env.DB.prepare("DELETE FROM staff_tokens WHERE staff_user_id = ? AND used_at IS NULL").bind(row.id),
        c.env.DB.prepare("INSERT INTO staff_tokens (id, staff_user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)").bind(
          newId(),
          row.id,
          await sha256Hex(token),
          new Date(Date.now() + RESET_TTL_MS).toISOString(),
        ),
      ]);
      await staffAudit(c, { staffUserId: row.id, action: "auth.password_link_sent" });
      const link = `${consoleOrigin(c)}/set-password?token=${encodeURIComponent(token)}`;
      const body = `Hi ${row.first_name}, use the link below to choose a password for the Qrono Console. You'll then sign in with it and your authenticator app.`;
      inBackground(
        asApp(c),
        sendEmail(c.env, {
          to: row.email,
          subject: "Choose your Qrono Console password",
          text: [body, "", link, "", "This link works for 1 hour. If you didn't ask for it, tell the Console's Owner."].join("\n"),
          html: layout("Choose a password", body, "Choose a password", link, "This link works for 1 hour. If you didn't ask for it, tell the Console's Owner."),
        }),
      );
    }
    return c.json({ sent: true });
  })

  /** From the emailed link. Every session ends; then sign in with the new password and your code. */
  .post("/auth/set-password", json(z.object({ token: tokenField, password: staffPassword })), async (c) => {
    const { token, password } = c.req.valid("json");
    const now = nowIso();
    const used = await c.env.DB.prepare("UPDATE staff_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING staff_user_id")
      .bind(now, await sha256Hex(token), now)
      .first<{ staff_user_id: string }>();
    if (!used) fail(400, "This link is invalid or has expired. Ask for a new one with “Forgot password?”.", { code: "token_invalid" });
    const row = await staffById(c.env.DB, used.staff_user_id);
    if (!row || row.status !== "active") fail(403, "This account has been removed.");
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE staff_users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(password), now, row.id),
      c.env.DB.prepare("DELETE FROM staff_sessions WHERE staff_user_id = ?").bind(row.id),
    ]);
    await clearAttempts(c.env.DB, `console-login:email:${row.email}`);
    await staffAudit(c, { staffUserId: row.id, action: "auth.password_set" });
    return c.json({ passwordSet: true, email: row.email });
  })

  /** Who's signed in, and at what stage. */
  .get("/auth/me", async (c) => {
    const s = c.get("staffSession");
    const staff = c.get("staff");
    if (!s || !staff) return c.json({ staff: null, stage: null, accessEmail: c.get("accessEmail") });
    const row = s.stage === "full" ? await staffById(c.env.DB, staff.id) : null;
    return c.json({
      staff,
      stage: s.stage,
      sessionEndsAt: s.expiresAt,
      recoveryCodesLeft: row?.totp_confirmed_at ? (JSON.parse(row.recovery_codes ?? "[]") as string[]).length : undefined,
      // Owners see whether the extra protection is on, and when to turn it back on.
      security: s.stage === "full" && staff.roles.includes("owner") ? await consoleSecurity(c.env) : undefined,
    });
  })

  /** The audit log, newest first (Owners). Pages with ?before=<created_at>. */
  .get("/audit", async (c) => {
    requireStaff(c, "owner");
    const before = c.req.query("before");
    const limit = 100;
    const { results } = await c.env.DB.prepare(
      `SELECT a.id, a.action, a.subject_type, a.subject_id, a.reason, a.before, a.after, a.ip, a.created_at,
              s.first_name || ' ' || s.last_name AS staff_name
         FROM staff_audit_log a LEFT JOIN staff_users s ON s.id = a.staff_user_id
        WHERE (? IS NULL OR a.created_at < ?)
        ORDER BY a.created_at DESC LIMIT ?`,
    )
      .bind(before ?? null, before ?? null, limit + 1)
      .all<{ id: string; action: string; subject_type: string | null; subject_id: string | null; reason: string | null; before: string | null; after: string | null; ip: string | null; created_at: string; staff_name: string | null }>();
    const page = results.slice(0, limit);
    return c.json({
      entries: page.map((r) => ({
        id: r.id,
        at: r.created_at,
        staff: r.staff_name,
        action: r.action,
        subject: r.subject_type ? { type: r.subject_type, id: r.subject_id } : null,
        reason: r.reason,
        before: r.before ? JSON.parse(r.before) : null,
        after: r.after ? JSON.parse(r.after) : null,
        ip: r.ip,
      })),
      next: results.length > limit ? page.at(-1)!.created_at : null,
    });
  })
  // Search, Team, User, Payments, Operations and Staff (PRD §13.5).
  .route("/", consoleData)
  // Support access, view as customer, Numbers and data requests (PRD §13.4, §13.8).
  .route("/", consoleSupport);
