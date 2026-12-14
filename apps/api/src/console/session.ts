import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { newSecretToken, sha256Hex } from "../auth/crypto";
import { clientIp } from "../auth/limits";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId } from "../ids";
import { verifyAccessToken } from "./access";

/**
 * Console sessions for Qrono staff (PRD §13.3). Their own table and cookie, on the Console's
 * address only. A session starts at the 'password' (or 'setup') stage, which only lasts 10
 * minutes and can do nothing but finish two-step sign-in; then it's 'full' for 12 hours,
 * ending sooner after 30 minutes without use.
 */
export const CONSOLE_COOKIE = "qrono_console_session";
const PENDING_MS = 10 * 60 * 1000;
export const FULL_MS = 12 * 60 * 60 * 1000;
export const IDLE_MS = 30 * 60 * 1000;
const TOUCH_MS = 60 * 1000;

export type StaffRole = "owner" | "support" | "billing" | "ops";
export type Stage = "password" | "setup" | "full";

export interface Staff {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roles: StaffRole[];
}

export interface StaffRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  password_hash: string | null;
  totp_secret: string | null;
  totp_confirmed_at: string | null;
  totp_last_step: number | null;
  recovery_codes: string | null;
  roles: string;
  status: "active" | "removed";
  last_sign_in_at: string | null;
}

export const toStaff = (r: StaffRow): Staff => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  roles: r.roles.split(",").filter(Boolean) as StaffRole[],
});

export type ConsoleEnv = AppEnv & {
  Variables: AppEnv["Variables"] & {
    staff: Staff | null;
    staffSession: { id: string; stage: Stage; expiresAt: string } | null;
    /** The email Cloudflare Access let through, when Access is set up. */
    accessEmail: string | null;
  };
};

const consoleOrigin = (c: Context<ConsoleEnv>) => c.env.CONSOLE_ORIGIN ?? c.env.APP_ORIGIN;
const secure = (c: Context<ConsoleEnv>) => consoleOrigin(c).startsWith("https://");

/**
 * The door before the door: every Console API call must come through Cloudflare Access (in
 * production, the Console stays shut until Access is set up). Local development and tests
 * skip it unless it's configured.
 */
export const requireAccess: MiddlewareHandler<ConsoleEnv> = async (c, next) => {
  c.set("accessEmail", null);
  const team = c.env.CONSOLE_ACCESS_TEAM;
  const aud = c.env.CONSOLE_ACCESS_AUD;
  if (team && aud) {
    let email: string | null = null;
    try {
      email = await verifyAccessToken(c.req.header("Cf-Access-Jwt-Assertion"), team, aud);
    } catch (err) {
      console.error("Cloudflare Access check failed", err);
      return c.json({ error: "Couldn't check Cloudflare Access just now. Please try again.", code: "access_unavailable" }, 503);
    }
    if (!email) return c.json({ error: "Open the Console at its own address, through Cloudflare Access.", code: "access_required" }, 403);
    c.set("accessEmail", email);
  } else if (c.env.APP_ENV === "production") {
    return c.json({ error: "The Console isn't switched on yet: Cloudflare Access needs setting up first (see docs/DEPLOYMENT.md).", code: "access_not_configured" }, 503);
  }
  if (!c.env.CONSOLE_KEY && c.env.APP_ENV === "production") {
    return c.json({ error: "The Console isn't switched on yet: its key is missing. Run the Deploy workflow again.", code: "console_key_missing" }, 503);
  }
  await next();
};

/** Reads the staff session. Expired, idle, removed or mismatched (Access email ≠ staff email) sessions end. */
export const loadStaffSession: MiddlewareHandler<ConsoleEnv> = async (c, next) => {
  c.set("staff", null);
  c.set("staffSession", null);
  const token = getCookie(c, CONSOLE_COOKIE);
  if (token) {
    const row = await c.env.DB.prepare(
      `SELECT s.id AS session_id, s.stage, s.expires_at, s.last_used_at, u.*
         FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_user_id
        WHERE s.token_hash = ?`,
    )
      .bind(await sha256Hex(token))
      .first<StaffRow & { session_id: string; stage: Stage; expires_at: string; last_used_at: string }>();
    const now = Date.now();
    const accessEmail = c.get("accessEmail");
    const valid =
      row &&
      row.status === "active" &&
      Date.parse(row.expires_at) > now &&
      (row.stage !== "full" || now - Date.parse(row.last_used_at) < IDLE_MS) &&
      (!accessEmail || accessEmail === row.email.toLowerCase());
    if (valid) {
      c.set("staff", toStaff(row));
      c.set("staffSession", { id: row.session_id, stage: row.stage, expiresAt: row.expires_at });
      if (now - Date.parse(row.last_used_at) > TOUCH_MS) {
        await c.env.DB.prepare("UPDATE staff_sessions SET last_used_at = ? WHERE id = ?").bind(new Date(now).toISOString(), row.session_id).run();
      }
    } else {
      if (row) await c.env.DB.prepare("DELETE FROM staff_sessions WHERE id = ?").bind(row.session_id).run();
      deleteCookie(c, CONSOLE_COOKIE, { path: "/", secure: secure(c) });
    }
  }
  await next();
};

/** Starts a session at a stage (replacing the current one, so a token never changes what it can do). */
export async function startStaffSession(c: Context<ConsoleEnv>, staffUserId: string, stage: Stage): Promise<string> {
  const token = newSecretToken();
  const expires = new Date(Date.now() + (stage === "full" ? FULL_MS : PENDING_MS));
  const current = c.get("staffSession");
  await c.env.DB.batch([
    ...(current ? [c.env.DB.prepare("DELETE FROM staff_sessions WHERE id = ?").bind(current.id)] : []),
    c.env.DB.prepare("INSERT INTO staff_sessions (id, staff_user_id, token_hash, stage, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
      newId(),
      staffUserId,
      await sha256Hex(token),
      stage,
      expires.toISOString(),
      clientIp(c as unknown as Context<AppEnv>),
      c.req.header("User-Agent")?.slice(0, 300) ?? null,
    ),
  ]);
  setCookie(c, CONSOLE_COOKIE, token, { httpOnly: true, secure: secure(c), sameSite: "Strict", path: "/", expires });
  return expires.toISOString();
}

export async function endStaffSession(c: Context<ConsoleEnv>): Promise<void> {
  const s = c.get("staffSession");
  if (s) await c.env.DB.prepare("DELETE FROM staff_sessions WHERE id = ?").bind(s.id).run();
  deleteCookie(c, CONSOLE_COOKIE, { path: "/", secure: secure(c) });
}

/** Signed in all the way (password and code), optionally with one of these roles (Owners can do everything). */
export function requireStaff(c: Context<ConsoleEnv>, ...roles: StaffRole[]): Staff {
  const s = c.get("staff");
  if (!s || c.get("staffSession")?.stage !== "full") fail(401, "Please sign in.");
  if (roles.length && !s.roles.includes("owner") && !roles.some((r) => s.roles.includes(r))) fail(403, "You don't have permission to do that.");
  return s;
}

/** A session part-way through signing in, at this stage. */
export function requireStage(c: Context<ConsoleEnv>, stage: Stage): Staff {
  const s = c.get("staff");
  if (!s || c.get("staffSession")?.stage !== stage) fail(401, "Please sign in again.", { code: "sign_in_again" });
  return s;
}

/** Writes to the staff audit log (PRD §13.3). The table refuses changes and deletions. */
export async function staffAudit(
  c: Context<ConsoleEnv>,
  entry: { staffUserId: string | null; action: string; subjectType?: string; subjectId?: string | null; reason?: string | null; before?: unknown; after?: unknown },
): Promise<void> {
  await c.env.DB.prepare(
    "INSERT INTO staff_audit_log (id, staff_user_id, action, subject_type, subject_id, reason, before, after, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      newId(),
      entry.staffUserId,
      entry.action,
      entry.subjectType ?? null,
      entry.subjectId ?? null,
      entry.reason ?? null,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
      clientIp(c as unknown as Context<AppEnv>),
    )
    .run();
}
