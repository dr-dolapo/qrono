/** Shapes of what the CRM API returns (kept in step with apps/crm/src/api.ts). */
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
  invoice: { link: string; sentAt: string } | null;
  createdAt: string;
}
