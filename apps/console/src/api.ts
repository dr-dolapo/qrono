import { VERSION } from "./version";

/** Error from the Console API: a message, optional per-field messages and a code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Calls the Console API (/api/console) on the same address, with the session cookie. */
export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/console${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      headers: { "X-Qrono-Client": `console ${VERSION}`, ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach Qrono. Check your connection and try again.");
  }
  const data = res.headers.get("Content-Type")?.includes("application/json") ? await res.json() : null;
  // Signed out mid-use (30 minutes idle, or the session ended): the app goes back to sign-in.
  if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("console-signed-out"));
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Something went wrong. Please try again.", data?.fields, data?.code);
  return data as T;
}

export type StaffRole = "owner" | "support" | "billing" | "ops";
export const ROLE_LABEL: Record<StaffRole, string> = { owner: "Owner", support: "Support", billing: "Billing", ops: "Ops" };

export interface Staff {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  roles: StaffRole[];
}

export interface Me {
  staff: Staff | null;
  stage: "password" | "setup" | "full" | null;
  sessionEndsAt?: string;
  recoveryCodesLeft?: number;
  /** For Owners: whether the extra sign-in protection is on, and when to turn it back on. */
  security?: { twoStep: boolean; access: boolean; reviewBy: string; staffCount: number; staffLimit: number; due: boolean };
  /** Set on the client when a call found the session had ended. */
  signedOut?: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  staff: string | null;
  action: string;
  subject: { type: string; id: string | null } | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
}

/** "14 Dec, 2:20 PM" in Lagos time, the way the team reads it. */
export function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" }).replace(" am", " AM").replace(" pm", " PM");
}

export interface TeamSummary {
  id: string;
  name: string;
  city: string | null;
  createdAt: string;
  members: number;
  plan: string | null;
  status: string | null;
}

export interface TeamDetail {
  team: { id: string; name: string; type: string | null; city: string | null; state: string | null; heardAbout: string | null; createdVia: string | null; createdAt: string; timezone: string; enterprise: boolean };
  billing: {
    plan: { id: string; name: string; userLimit: number };
    cycle: string;
    status: string;
    readOnlyReason: string | null;
    until: string | null;
    trialEndsAt: string;
    periodEnd: string | null;
    paymentMethod: string | null;
    payerEmail: string | null;
    firstPaidAt: string | null;
    cancelAtPeriodEnd: boolean;
    pendingPlanId: string | null;
  } | null;
  peopleUsed: number;
  members: { id: string; name: string; email: string; role: string; status: string; joinedAt: string; lastSeenAt: string | null }[];
  invites: { id: string; email: string; role: string; sentAt: string; expiresAt: string }[];
  eventCounts: Record<string, number>;
  events: { id: string; name: string; status: string; startAt: string; endAt: string }[];
  payments: { id: string; amountKobo: number; feeKobo: number; kind: string | null; cycle: string; plan: string; paidAt: string; reference: string | null; refundedAt: string | null }[];
  billingEmails: { kind: string; sentAt: string }[];
  salesAgent: { name: string; agentCode: string; method: string; since: string; cityLead: string | null } | null;
  history: { action: string; reason: string | null; after: Record<string, unknown> | null; at: string; staff: string | null }[];
  supportAccess: { open: SupportAccess[]; mine: SupportAccess | null };
}

export interface UserDetail {
  user: { id: string; name: string; firstName: string; email: string; phone: string | null; verified: boolean; createdAt: string; deleted: boolean };
  teams: { id: string; name: string; role: string; status: string }[];
  sessions: { startedAt: string; lastSeenAt: string | null; expiresAt: string; device: string; version: string | null }[];
  devices: { platform: string; lastSeenAt: string; addedAt: string }[];
  history: { action: string; reason: string | null; at: string; staff: string | null }[];
}

/** Customer roles, by the names customers see. */
export const MEMBER_ROLE: Record<string, string> = { approver: "Admin", admin: "Planner", member: "Member" };

/** What staff did, in words (the audit log and the history on Team and Person pages). */
export const ACTION_LABEL: Record<string, string> = {
  "auth.signed_in": "Signed in",
  "auth.signed_out": "Signed out",
  "auth.password_failed": "Wrong password",
  "auth.code_failed": "Wrong sign-in code",
  "auth.two_step_set_up": "Set up two-step sign-in",
  "auth.password_set": "Chose a password",
  "auth.password_link_sent": "Password link emailed",
  search: "Searched",
  "team.view": "Viewed team",
  "user.view": "Viewed person",
  "team.trial_extended": "Extended trial",
  "team.period_extended": "Extended paid period",
  "team.free_plan": "Gave a free plan",
  "team.invite_resent": "Resent invite",
  "event.ended": "Ended a stuck event",
  "user.password_reset_sent": "Sent password reset",
  "user.verification_sent": "Resent verification email",
  "user.sessions_revoked": "Signed out everywhere",
  "payment.rechecked": "Re-checked a payment",
  "staff.added": "Added staff",
  "staff.removed": "Removed staff",
  "staff.restored": "Restored staff",
  "staff.roles_changed": "Changed staff roles",
  "staff.invite_resent": "Resent staff invite",
  "system.security_reminder": "Sent protection reminder",
};

export interface SupportAccess {
  id: string;
  staffUserId: string;
  staff: string;
  reason: string;
  startsAt: string;
  endsAt: string;
}

Object.assign(ACTION_LABEL, {
  "support_access.opened": "Opened support access",
  "support_access.ended": "Ended support access",
  "team.viewed_as_customer": "Viewed as customer",
  "event.viewed_as_customer": "Viewed an event as customer",
  "user.data_exported": "Exported their data",
  "user.deletion_waiting": "Deletion waiting for a handover",
  "user.deleted": "Deleted their account",
  "data_request.cancelled": "Cancelled a data request",
});
