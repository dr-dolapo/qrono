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
      headers: options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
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
