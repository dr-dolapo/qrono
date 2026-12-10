import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./env";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request protection for cookie-authenticated requests.
 * - Requests that change data must come from the web app's own origin.
 * - Bodies must be JSON, which a third-party HTML form cannot send.
 * Together with SameSite=Lax cookies, this blocks CSRF.
 */
export const sameOriginOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();

  const origin = c.req.header("Origin");
  const url = new URL(c.req.url);
  // The sales CRM (its own address) may only call the CRM's API, and the app only the app's.
  const crmCall = url.pathname.startsWith("/api/crm/");
  const allowed = crmCall ? (c.env.CRM_ORIGIN ?? c.env.APP_ORIGIN) : c.env.APP_ORIGIN;
  // A page calling the API on its own address is same-origin, so not cross-site, whatever
  // address it was opened at (e.g. the Worker's workers.dev address). The app and the CRM still
  // can't call each other's API from their own configured addresses.
  const other = crmCall ? c.env.APP_ORIGIN : c.env.CRM_ORIGIN;
  const sameOrigin = origin === url.origin && origin !== other;
  if (origin && origin !== allowed && !sameOrigin) {
    console.warn("Cross-site request blocked", { origin, path: url.pathname });
    const where = crmCall && c.env.CRM_ORIGIN ? ` Open ${c.env.CRM_ORIGIN} and try again.` : "";
    return c.json({ error: `Cross-site request blocked.${where}` }, 403);
  }

  const hasBody = c.req.header("Content-Length") !== "0" && c.req.header("Content-Type") !== undefined;
  if (hasBody && !c.req.header("Content-Type")!.toLowerCase().startsWith("application/json")) {
    return c.json({ error: "Requests must be sent as JSON." }, 415);
  }
  await next();
};

/** Standard security headers on every API response. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Cache-Control", "no-store");
};
