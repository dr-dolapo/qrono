import type { Context, MiddlewareHandler } from "hono";
import { VERSION } from "./version";

/**
 * Every Qrono app says which it is and its release with `X-Qrono-Client`:
 * "ios 1.1.0 (45)", "android 1.1.0 (38)", "web 1.1.0", "console 1.1.0". The build number in
 * brackets is the store build, for phones. Anything else is ignored.
 */
const CLIENT = /^(ios|android|web|console|crm) \d{1,3}\.\d{1,3}\.\d{1,3}(?: \([0-9A-Za-z.]{1,20}\))?$/;

export function clientOf(c: Context): string | null {
  const header = c.req.header("X-Qrono-Client")?.trim();
  return header && CLIENT.test(header) ? header : null;
}

/** Answers every request with the server's release, so a support report can name both sides. */
export const versionHeader: MiddlewareHandler = async (c, next) => {
  await next();
  c.header("X-Qrono-Version", VERSION);
};
