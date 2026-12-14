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
  // The sales CRM and the staff Console (each on its own address) may only call their own API,
  // and the app only the app's.
  const area = url.pathname.startsWith("/api/crm/") ? "crm" : url.pathname.startsWith("/api/console/") ? "console" : "app";
  const origins = { app: c.env.APP_ORIGIN, crm: c.env.CRM_ORIGIN ?? c.env.APP_ORIGIN, console: c.env.CONSOLE_ORIGIN ?? c.env.APP_ORIGIN };
  const allowed = origins[area];
  // A page calling the API on its own address is same-origin, so not cross-site, whatever
  // address it was opened at (e.g. the Worker's workers.dev address). The app, the CRM and the
  // Console still can't call each other's API from their own configured addresses.
  const others = (Object.keys(origins) as (keyof typeof origins)[]).filter((k) => k !== area && origins[k] !== allowed).map((k) => origins[k]);
  const sameOrigin = origin === url.origin && !others.includes(origin);
  if (origin && origin !== allowed && !sameOrigin) {
    console.warn("Cross-site request blocked", { origin, path: url.pathname });
    const own = area === "crm" ? c.env.CRM_ORIGIN : area === "console" ? c.env.CONSOLE_ORIGIN : undefined;
    const where = own ? ` Open ${own} and try again.` : "";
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
