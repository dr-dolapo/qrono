import type { Env } from "../env";
import { newId } from "../ids";
import { layout, sendEmail } from "../mail";

/**
 * Cloudflare Access and two-step sign-in can be switched off for the Console while the team is
 * small (decided 14 December 2026). They come back on by setting CONSOLE_ACCESS_TEAM/AUD and
 * CONSOLE_TWO_STEP=on. Until then, the Owner is reminded: on the Console's Home, and by email,
 * from REVIEW_BY or once FIVE staff can sign in, whichever comes first.
 */
export const REVIEW_BY = "2027-03-14";
export const STAFF_LIMIT = 5;
const EMAIL_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

export const twoStepOn = (env: Pick<Env, "CONSOLE_TWO_STEP">) => env.CONSOLE_TWO_STEP === "on";
export const accessOn = (env: Pick<Env, "CONSOLE_ACCESS_TEAM" | "CONSOLE_ACCESS_AUD">) => Boolean(env.CONSOLE_ACCESS_TEAM && env.CONSOLE_ACCESS_AUD);

export interface ConsoleSecurity {
  twoStep: boolean;
  access: boolean;
  reviewBy: string;
  staffCount: number;
  staffLimit: number;
  /** Something is off, and it's time to turn it back on. */
  due: boolean;
}

export async function consoleSecurity(env: Env, now = Date.now()): Promise<ConsoleSecurity> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM staff_users WHERE status = 'active'").first<{ n: number }>();
  const staffCount = row?.n ?? 0;
  const twoStep = twoStepOn(env);
  const access = accessOn(env);
  const due = (!twoStep || !access) && (new Date(now).toISOString().slice(0, 10) >= REVIEW_BY || staffCount >= STAFF_LIMIT);
  return { twoStep, access, reviewBy: REVIEW_BY, staffCount, staffLimit: STAFF_LIMIT, due };
}

/**
 * Daily: when the protections are still off and it's time, email the product owner, at most once
 * a week. Each email is recorded in the staff audit log (as the system), which is also how a
 * week is counted.
 */
export async function remindAboutConsoleSecurity(env: Env, now = Date.now()): Promise<boolean> {
  const s = await consoleSecurity(env, now);
  if (!s.due || !env.PRODUCT_OWNER_EMAIL) return false;
  const last = await env.DB.prepare("SELECT MAX(created_at) AS at FROM staff_audit_log WHERE action = 'system.security_reminder'").first<{ at: string | null }>();
  if (last?.at && now - Date.parse(last.at) < EMAIL_EVERY_MS) return false;

  const off = [!s.twoStep && "two-step sign-in (authenticator codes)", !s.access && "Cloudflare Access in front of the Console"].filter(Boolean).join(" and ");
  const why = s.staffCount >= s.staffLimit ? `${s.staffCount} staff can now sign in to the Console` : `it's ${formatDay(s.reviewBy)}, the date you set to review it`;
  const body = `The Console is running without ${off}. You asked to be reminded to turn them back on, and ${why}.`;
  const steps = [
    ...(!s.twoStep ? ["Two-step sign-in: in GitHub, add the variable CONSOLE_TWO_STEP = on, then run Deploy. Everyone sets up an authenticator at their next sign-in."] : []),
    ...(!s.access ? ["Cloudflare Access: set up the Access application and add CONSOLE_ACCESS_TEAM and CONSOLE_ACCESS_AUD (docs/DEPLOYMENT.md, 'The staff Console')."] : []),
  ];
  const link = env.CONSOLE_ORIGIN ?? env.APP_ORIGIN;
  const sent = await sendEmail(env, {
    to: env.PRODUCT_OWNER_EMAIL,
    subject: "Reminder: turn the Console's extra sign-in protection back on",
    text: [body, "", ...steps.map((x) => `- ${x}`), "", link].join("\n"),
    html: layout("Time to turn the Console's protection back on", body, "Open the Console", link, "You'll get this once a week until they're back on.", steps),
  });
  if (!sent) return false;
  await env.DB.prepare("INSERT INTO staff_audit_log (id, staff_user_id, action, after) VALUES (?, NULL, 'system.security_reminder', ?)")
    .bind(newId(), JSON.stringify({ to: env.PRODUCT_OWNER_EMAIL, twoStep: s.twoStep, access: s.access, staffCount: s.staffCount }))
    .run();
  return true;
}

function formatDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
