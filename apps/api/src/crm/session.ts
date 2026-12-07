import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { newSecretToken, sha256Hex } from "../auth/crypto";
import { inBackground, isMobileClient } from "../auth/session";
import type { AppEnv } from "../env";
import { fail } from "../errors";
import { newId } from "../ids";

/**
 * Sales-team sessions for the CRM (PRD §12.1). Kept apart from Qrono's own: a different
 * table, a different cookie, and the cookie only ever lives on the CRM's address.
 */
export const CRM_COOKIE = "qrono_crm_session";
const SESSION_DAYS = 30;
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export type SalesRole = "fsa" | "city_lead" | "head_of_sales";

export interface SalesUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  role: SalesRole;
  reportsToId: string | null;
  agentCode: string;
}

export interface SalesRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  role: SalesRole;
  reports_to_id: string | null;
  agent_code: string;
  status: "active" | "deactivated";
  password_hash: string | null;
}

export const toSalesUser = (r: SalesRow): SalesUser => ({
  id: r.id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  role: r.role,
  reportsToId: r.reports_to_id,
  agentCode: r.agent_code,
});

export type CrmEnv = AppEnv & { Variables: AppEnv["Variables"] & { sales: SalesUser | null; crmSessionId: string | null } };

const secure = (c: Context<CrmEnv>) => (c.env.CRM_ORIGIN ?? c.env.APP_ORIGIN).startsWith("https://");

export async function startSalesSession(c: Context<CrmEnv>, salesUserId: string): Promise<{ token: string; expiresAt: string }> {
  const token = newSecretToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO crm_sessions (id, sales_user_id, token_hash, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)").bind(
      newId(),
      salesUserId,
      await sha256Hex(token),
      expires.toISOString(),
      c.req.header("User-Agent")?.slice(0, 300) ?? null,
    ),
    c.env.DB.prepare("UPDATE sales_users SET last_login_at = ? WHERE id = ?").bind(new Date().toISOString(), salesUserId),
  ]);
  if (!isMobileClient(c as unknown as Context<AppEnv>)) {
    setCookie(c, CRM_COOKIE, token, { httpOnly: true, secure: secure(c), sameSite: "Lax", path: "/", expires });
  }
  return { token, expiresAt: expires.toISOString() };
}

export async function endSalesSession(c: Context<CrmEnv>): Promise<void> {
  const id = c.get("crmSessionId");
  if (id) await c.env.DB.prepare("DELETE FROM crm_sessions WHERE id = ?").bind(id).run();
  deleteCookie(c, CRM_COOKIE, { path: "/", secure: secure(c) });
}

/** Reads the CRM session (the Android app's bearer token, otherwise the cookie). Deactivated staff are logged out. */
export const loadSalesSession: MiddlewareHandler<CrmEnv> = async (c, next) => {
  c.set("sales", null);
  c.set("crmSessionId", null);
  const bearer = c.req.header("Authorization")?.match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/)?.[1];
  const token = bearer ?? getCookie(c, CRM_COOKIE);
  if (token) {
    const row = await c.env.DB.prepare(
      `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, u.*
         FROM crm_sessions s JOIN sales_users u ON u.id = s.sales_user_id
        WHERE s.token_hash = ?`,
    )
      .bind(await sha256Hex(token))
      .first<SalesRow & { session_id: string; expires_at: string; last_seen_at: string }>();
    const now = Date.now();
    if (row && Date.parse(row.expires_at) > now && row.status === "active") {
      c.set("crmSessionId", row.session_id);
      c.set("sales", toSalesUser(row));
      if (now - Date.parse(row.last_seen_at) > TOUCH_INTERVAL_MS) {
        inBackground(
          c as unknown as Context<AppEnv>,
          c.env.DB.prepare("UPDATE crm_sessions SET last_seen_at = ? WHERE id = ?").bind(new Date(now).toISOString(), row.session_id).run(),
        );
      }
    } else {
      if (row) await c.env.DB.prepare("DELETE FROM crm_sessions WHERE id = ?").bind(row.session_id).run();
      if (!bearer) deleteCookie(c, CRM_COOKIE, { path: "/", secure: secure(c) });
    }
  }
  await next();
};

export const requireSales: MiddlewareHandler<CrmEnv> = async (c, next) => {
  if (!c.get("sales")) return c.json({ error: "Please log in." }, 401);
  await next();
};

export function me(c: Context<CrmEnv>): SalesUser {
  const s = c.get("sales");
  if (!s) fail(401, "Please log in.");
  return s;
}

export function requireRole(c: Context<CrmEnv>, ...roles: SalesRole[]): SalesUser {
  const s = me(c);
  if (!roles.includes(s.role)) fail(403, "You don't have permission to do that.");
  return s;
}

