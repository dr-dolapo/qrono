import type { Context } from "hono";
import { standing, type SubscriptionRow } from "../billing/state";
import { fail } from "../errors";
import type { CrmEnv, SalesUser } from "./session";

export const CLAIM_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type Stage = "lead" | "trial" | "paid" | "lost" | "cancelled" | "churned";
export const STAGES: Stage[] = ["lead", "trial", "paid", "lost", "cancelled", "churned"];

/**
 * Which prospects someone can see (PRD §12.9): FSAs their own, City Leads their own and their
 * FSAs', the Head of Sales everyone's. Returns a WHERE fragment on alias `p` and its values.
 */
export function visibleTo(s: SalesUser): { sql: string; params: string[] } {
  if (s.role === "head_of_sales") return { sql: "1 = 1", params: [] };
  if (s.role === "city_lead") {
    // Their own and their agents' prospects, plus unassigned ones in the cities they lead (PRD §12.6).
    return {
      sql: "(p.owner_id = ? OR p.owner_id IN (SELECT id FROM sales_users WHERE reports_to_id = ?) OR (p.owner_id IS NULL AND p.city_id IN (SELECT id FROM cities WHERE city_lead_id = ?)))",
      params: [s.id, s.id, s.id],
    };
  }
  return { sql: "p.owner_id = ?", params: [s.id] };
}

/** Columns for a prospect plus what's needed to work out its stage from the team's subscription. */
export const PROSPECT_COLUMNS = `
  p.*, c.name AS city_name, c.state AS city_state,
  o.first_name AS owner_first, o.last_name AS owner_last,
  t.name AS team_name, t.created_at AS team_created_at, t.heard_about_us AS team_heard_about_us,
  (SELECT a.sales_user_id FROM attributions a WHERE a.team_id = p.team_id) AS credited_to_id,
  (SELECT cu.first_name || ' ' || cu.last_name FROM attributions a JOIN sales_users cu ON cu.id = a.sales_user_id WHERE a.team_id = p.team_id) AS credited_to_name,
  (SELECT cl.sales_user_id FROM claims cl WHERE cl.team_id = p.team_id AND cl.status = 'pending') AS pending_claim_by,
  s.id AS sub_id, s.plan_id AS sub_plan_id, s.billing_cycle AS sub_cycle, s.status AS sub_status, s.trial_ends_at AS sub_trial_ends_at,
  s.current_period_start AS sub_period_start, s.current_period_end AS sub_period_end,
  s.cancel_at_period_end AS sub_cancel, s.first_paid_at AS sub_first_paid_at,
  (SELECT u.email_verified_at IS NOT NULL FROM users u WHERE u.id = t.created_by) AS contact_set_up`;

export const PROSPECT_JOINS = `
  FROM prospects p
  LEFT JOIN cities c ON c.id = p.city_id
  LEFT JOIN sales_users o ON o.id = p.owner_id
  LEFT JOIN teams t ON t.id = p.team_id
  LEFT JOIN subscriptions s ON s.team_id = p.team_id`;

export interface ProspectRow {
  id: string;
  name: string;
  denomination: string | null;
  address: string | null;
  city_id: string | null;
  city_name: string | null;
  city_state: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  consent_confirmed_at: string | null;
  owner_id: string | null;
  owner_first: string | null;
  owner_last: string | null;
  status: "open" | "lost";
  lost_reason: string | null;
  team_id: string | null;
  team_name: string | null;
  team_created_at: string | null;
  team_heard_about_us: string | null;
  credited_to_id: string | null;
  credited_to_name: string | null;
  pending_claim_by: string | null;
  source: string;
  setup_sent_at: string | null;
  created_at: string;
  updated_at: string;
  sub_id: string | null;
  sub_plan_id: string | null;
  sub_cycle: string | null;
  sub_status: string | null;
  sub_trial_ends_at: string | null;
  sub_period_start: string | null;
  sub_period_end: string | null;
  sub_cancel: number | null;
  sub_first_paid_at: string | null;
  contact_set_up: number | null;
}

/** Where a prospect is in the pipeline (PRD §12.4). Once it has a team, the subscription decides. */
export function stageOf(p: ProspectRow, now = Date.now()): Stage {
  if (!p.team_id || !p.sub_id) return p.status === "lost" ? "lost" : "lead";
  const s = standing(
    {
      status: p.sub_status,
      trial_ends_at: p.sub_trial_ends_at,
      current_period_end: p.sub_period_end,
      cancel_at_period_end: p.sub_cancel ?? 0,
      first_paid_at: p.sub_first_paid_at,
    } as SubscriptionRow,
    now,
  );
  if (s.state === "trialing") return "trial";
  if (s.state === "active" || s.state === "past_due") return "paid";
  return p.sub_first_paid_at ? "churned" : "cancelled";
}

/** The prospect as the CRM shows it. */
export function prospectJson(p: ProspectRow, now = Date.now()) {
  const stage = stageOf(p, now);
  return {
    id: p.id,
    name: p.name,
    denomination: p.denomination,
    address: p.address,
    city: p.city_id ? { id: p.city_id, name: p.city_name, state: p.city_state } : null,
    contact: { name: p.contact_name, email: p.contact_email, phone: p.contact_phone },
    owner: p.owner_id ? { id: p.owner_id, name: `${p.owner_first} ${p.owner_last}`.trim() } : null,
    stage,
    lostReason: p.lost_reason,
    source: p.source,
    team: p.team_id
      ? {
          id: p.team_id,
          name: p.team_name,
          plan: p.sub_plan_id,
          cycle: p.sub_cycle,
          trialEndsAt: p.sub_trial_ends_at,
          periodEnd: p.sub_period_end,
          paidSince: p.sub_first_paid_at,
          // An FSA-started team whose contact hasn't chosen a password yet.
          waitingForContact: p.setup_sent_at !== null && p.contact_set_up === 0,
          signedUpAt: p.team_created_at,
          heardAboutUs: p.team_heard_about_us,
          creditedTo: p.credited_to_id ? { id: p.credited_to_id, name: p.credited_to_name?.trim() ?? "" } : null,
          // A self sign-up nobody is credited for can be claimed for 30 days (PRD §12.5).
          claimableUntil:
            !p.credited_to_id && p.source === "self_signup" && p.team_created_at && Date.parse(p.team_created_at) + CLAIM_DAYS * DAY > now
              ? new Date(Date.parse(p.team_created_at) + CLAIM_DAYS * DAY).toISOString()
              : null,
          claimPending: p.pending_claim_by !== null,
        }
      : null,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

/** One prospect the signed-in person may see, or 404 (so IDs can't be probed). */
export async function loadProspect(c: Context<CrmEnv>, id: string, s: SalesUser): Promise<ProspectRow> {
  const scope = visibleTo(s);
  const row = await c.env.DB.prepare(`SELECT ${PROSPECT_COLUMNS} ${PROSPECT_JOINS} WHERE p.id = ? AND ${scope.sql}`)
    .bind(id, ...scope.params)
    .first<ProspectRow>();
  if (!row) fail(404, "Prospect not found.");
  return row;
}
