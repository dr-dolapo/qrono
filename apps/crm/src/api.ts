/** Error from the Qrono API: a message, optional per-field messages and a code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly code?: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Calls the CRM API (/api/crm) on the same address, with the session cookie. */
export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/crm${path}`, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      credentials: "same-origin",
      headers: options.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach Qrono. Check your connection and try again.");
  }
  const data = res.headers.get("Content-Type")?.includes("application/json") ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Something went wrong. Please try again.", data?.fields, data?.code, data ?? {});
  return data as T;
}

export type Role = "fsa" | "city_lead" | "head_of_sales";
export const ROLE_LABEL: Record<Role, string> = { fsa: "Field Sales Agent", city_lead: "City Lead", head_of_sales: "Head of Sales" };

export interface SalesUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  role: Role;
  reportsToId: string | null;
  agentCode: string;
}

export type Stage = "lead" | "trial" | "paid" | "lost" | "cancelled" | "churned";
export const STAGES: Stage[] = ["lead", "trial", "paid", "cancelled", "churned", "lost"];
export const STAGE_LABEL: Record<Stage, string> = { lead: "Lead", trial: "Trial", paid: "Paid", lost: "Lost", cancelled: "Cancelled", churned: "Churned" };

export interface City {
  id: string;
  name: string;
  state: string;
  cityLead: { id: string; name: string } | null;
}

export interface Prospect {
  id: string;
  name: string;
  denomination: string | null;
  address: string | null;
  city: { id: string; name: string; state: string } | null;
  contact: { name: string | null; email: string | null; phone: string | null };
  owner: { id: string; name: string } | null;
  stage: Stage;
  lostReason: string | null;
  source: "fsa" | "self_signup" | "enterprise";
  team: {
    id: string;
    name: string;
    plan: string | null;
    cycle: string | null;
    trialEndsAt: string | null;
    periodEnd: string | null;
    paidSince: string | null;
    waitingForContact: boolean;
    signedUpAt: string | null;
    heardAboutUs: string | null;
    creditedTo: { id: string; name: string } | null;
    claimableUntil: string | null;
    claimPending: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  type: "visit" | "call" | "note" | "follow_up" | "system";
  body: string | null;
  occurredAt: string;
  dueAt: string | null;
  completedAt: string | null;
  author: { id: string; name: string } | null;
}

export interface ProspectDetail {
  prospect: Prospect;
  activities: Activity[];
}

export interface Dashboard {
  me: { agentCode: string; firstName: string; role: Role };
  counts: Record<Stage, number>;
  conversion: { trialsStarted: number; paid: number; rate: number | null };
  revenue: { monthKobo: number; totalKobo: number };
  /** Commission earned this month (PRD §12.3). Older servers may not send it. */
  commission?: { monthKobo: number; month: string };
  trialsEndingSoon: { id: string; name: string; trialEndsAt: string }[];
  waitingForContact: { id: string; name: string; since: string }[];
  followUps: { id: string; body: string | null; dueAt: string; overdue: boolean; prospect: { id: string; name: string } }[];
  upcomingFollowUps: number;
  team: { counts: Record<Stage, number>; people: number } | null;
}

export interface Person {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  role: Role;
  reportsToId: string | null;
  agentCode: string;
  status: "active" | "deactivated";
  lastLoginAt: string | null;
  invited: boolean;
  cities: { id: string; name: string }[];
  prospectCount: number;
}

/** ₦4,500 */
export const naira = (kobo: number) => `${kobo < 0 ? "−" : ""}₦${(Math.abs(kobo) / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;

/** "Mon 14 Dec" (adds the year when it isn't this year). */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "14 Dec, 3:30 pm" */
export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
}

/** "in 2 days", "today", "3 days ago" */
export function relative(iso: string, now = Date.now()): string {
  const days = Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export interface Claim {
  id: string;
  status: "pending" | "approved" | "rejected";
  team: { id: string; name: string; signedUpAt: string; email: string };
  claimant: { id: string; name: string };
  createdAt: string;
  ageDays: number;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  note: string | null;
  evidence?: { prospectId: string; name: string; addedAt: string; visitsAndCalls: number; firstVisit: string | null }[];
}

export interface Report {
  range: { from: string; to: string };
  totals: Record<Stage, number>;
  weekAgo: Record<Stage, number> | null;
  unassigned: number;
  people: {
    id: string;
    name: string;
    role: Role;
    status: "active" | "deactivated";
    reportsToId: string | null;
    agentCode: string;
    cities: string | null;
    counts: Record<Stage, number>;
    leadsAdded: number;
    visitsAndCalls: number;
    trialsStarted: number;
    newPaying: number;
    revenueKobo: number;
    lastActiveAt: string | null;
    quiet: boolean;
  }[];
  byCity: { id: string; name: string; state: string; cityLead: string | null; counts: Record<Stage, number>; revenueKobo: number }[];
  revenueByMonth: { month: string; revenueKobo: number }[];
  claims: { id: string; team: string; claimant: string; ageDays: number }[];
}

export interface EnterpriseAccount {
  id: string;
  name: string;
  contact: { name: string; email: string; phone: string | null };
  campusCount: number;
  campusesSetUp: number;
  amountKobo: number;
  status: "awaiting_payment" | "active" | "lapsed";
  renewsAt: string | null;
  activatedAt: string | null;
  creditedTo: string | null;
  /** The deal's commission in percent, or null for none (PRD §12.3). */
  commission: EnterpriseCommission | null;
  invoice: { link: string; sentAt: string } | null;
  createdAt: string;
}

export interface EnterpriseCommission {
  agentPct: number;
  cityLeadPct: number;
  headPct: number;
}

/** Commission statements (PRD §12.3, Commission). */
export type CommissionShare = "agent" | "city_lead" | "head_of_sales";
export type CommissionBasis = "month_1" | "month_2" | "month_3_plus" | "annual" | "enterprise";
export const SHARE_LABEL: Record<CommissionShare, string> = { agent: "Agent share", city_lead: "City Lead share", head_of_sales: "Head of Sales share" };
export const BASIS_LABEL: Record<CommissionBasis, string> = {
  month_1: "Monthly, 1st month",
  month_2: "Monthly, 2nd month",
  month_3_plus: "Monthly, 3rd month on",
  annual: "Yearly, first year",
  enterprise: "Enterprise",
};

export interface CommissionMonth {
  month: string;
  currentMonth: string;
  months: string[];
  people: {
    id: string;
    name: string;
    role: Role;
    status: "active" | "deactivated";
    earnedKobo: number;
    clawbackKobo: number;
    totalKobo: number;
    lines: number;
    paid: { amountKobo: number; at: string } | null;
  }[];
}

export interface CommissionLine {
  id: string;
  share: CommissionShare;
  kind: "earned" | "clawback";
  basis: CommissionBasis;
  netKobo: number;
  rateBp: number;
  amountKobo: number;
  church: { name: string; prospectId: string | null };
  payment: { id: string; paidAt: string; amountKobo: number; feeKobo: number; plan: string; cycle: "monthly" | "annual"; refundedAt: string | null };
}

export interface CommissionStatement {
  person: { id: string; name: string; role: Role; status: string };
  month: string;
  totalKobo: number;
  lines: CommissionLine[];
  paid: { amountKobo: number; at: string; by: string } | null;
}

/** "2027-01" as "January 2027". */
export const monthLabel = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
