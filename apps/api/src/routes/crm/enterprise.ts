import { Hono, type Context } from "hono";
import { z } from "zod";
import { newSecretToken, sha256Hex } from "../../auth/crypto";
import { inBackground } from "../../auth/session";
import { longDate, naira } from "../../billing/emails";
import { PaymentProviderError, createCheckout, paymentsConfigured } from "../../billing/paystack";
import { TRIAL_DAYS, loadPlan, trialSubscription } from "../../billing/state";
import type { AppEnv } from "../../env";
import { fail } from "../../errors";
import { newId, nowIso } from "../../ids";
import { sendEmail } from "../../mail";
import { contactExistingEmail, contactSetupEmail, enterpriseInvoiceEmail } from "../../crm/emails";
import { me, requireSales, type CrmEnv, type SalesUser } from "../../crm/session";
import { audit } from "../../crm/tokens";
import { emailField, json, nameField } from "../../validation";

const DAY = 24 * 60 * 60 * 1000;
/** PRD §11.1: Enterprise needs at least 20 campuses. */
export const MIN_CAMPUSES = 20;
const bg = (c: Context<CrmEnv>, work: Promise<unknown>) => inBackground(c as unknown as Context<AppEnv>, work);

/** A deal's commission, in percent (PRD §12.3: Enterprise is decided deal by deal). */
const pct = z.number({ error: "Enter a percentage." }).min(0).max(100).multipleOf(0.01, { error: "Use at most two decimal places." });
const commissionField = z
  .object({ agentPct: pct, cityLeadPct: pct, headPct: pct })
  .refine((v) => v.agentPct + v.cityLeadPct + v.headPct <= 100, { error: "The three shares add up to more than 100%." });
const bp = (v: number) => Math.round(v * 100);

const campusField = z.object({
  name: z.string().trim().min(2, { error: "Name each campus." }).max(80),
  contactFirstName: nameField("campus contact's first name"),
  contactLastName: nameField("campus contact's last name"),
  contactEmail: emailField,
  cityId: z.string().optional().nullable(),
});

function requireBoss(c: Context<CrmEnv>): SalesUser {
  const s = me(c);
  if (s.role !== "head_of_sales") fail(403, "Only the Head of Sales sets up Enterprise customers.");
  return s;
}

/** Sends (or re-sends) the yearly invoice: a Paystack payment link emailed to the organisation's contact. */
async function sendInvoice(c: Context<CrmEnv>, accountId: string, by: SalesUser) {
  const db = c.env.DB;
  const account = await db.prepare("SELECT * FROM enterprise_accounts WHERE id = ?").bind(accountId).first<{
    id: string; name: string; contact_name: string; contact_email: string; campus_count: number; annual_amount_kobo: number;
  }>();
  if (!account) fail(404, "Enterprise customer not found.");
  if (!paymentsConfigured(c.env)) fail(503, "Payments aren't switched on yet, so the invoice can't be sent.", { code: "payments_not_ready" });
  const txRef = `qrono_ent_${newId()}`;
  let link: string;
  try {
    link = await createCheckout(c.env, {
      reference: txRef,
      amountKobo: account.annual_amount_kobo,
      callbackUrl: `${c.env.APP_ORIGIN}/payment-received`,
      cancelUrl: `${c.env.APP_ORIGIN}/payment-received?status=cancelled`,
      email: account.contact_email,
      description: `Qrono Enterprise for ${account.name}: ${account.campus_count} campuses, 1 year`,
      channels: ["card", "bank_transfer", "ussd", "bank"],
      metadata: { enterprise_account_id: account.id, payer_name: account.contact_name },
    });
  } catch (err) {
    if (err instanceof PaymentProviderError) {
      console.error(err);
      fail(502, "We couldn't reach the payment provider. Please try again in a minute.", { code: "payment_provider" });
    }
    throw err;
  }
  await db
    .prepare("INSERT INTO enterprise_invoices (tx_ref, enterprise_account_id, amount_kobo, campus_count, link, created_by) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(txRef, account.id, account.annual_amount_kobo, account.campus_count, link, by.id)
    .run();
  await sendEmail(c.env, {
    to: account.contact_email,
    ...enterpriseInvoiceEmail(account.contact_name.split(" ")[0] ?? account.contact_name, account.name, account.campus_count, naira(account.annual_amount_kobo), link),
  });
  return link;
}

async function listAccounts(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT e.*, u.first_name || ' ' || u.last_name AS credited_name,
              (SELECT link FROM enterprise_invoices i WHERE i.enterprise_account_id = e.id ORDER BY i.created_at DESC LIMIT 1) AS invoice_link,
              (SELECT created_at FROM enterprise_invoices i WHERE i.enterprise_account_id = e.id ORDER BY i.created_at DESC LIMIT 1) AS invoice_sent_at,
              (SELECT COUNT(*) FROM teams t WHERE t.enterprise_account_id = e.id) AS campuses_set_up
         FROM enterprise_accounts e LEFT JOIN sales_users u ON u.id = e.credited_to ORDER BY e.created_at DESC`,
    )
    .all<{
      id: string; name: string; contact_name: string; contact_email: string; contact_phone: string | null; campus_count: number; annual_amount_kobo: number;
      status: string; renews_at: string | null; activated_at: string | null; credited_name: string | null; invoice_link: string | null; invoice_sent_at: string | null;
      campuses_set_up: number; created_at: string;
      commission_agent_bp: number | null; commission_city_lead_bp: number | null; commission_head_bp: number | null;
    }>();
  return results.map((e) => ({
    id: e.id,
    name: e.name,
    contact: { name: e.contact_name, email: e.contact_email, phone: e.contact_phone },
    campusCount: e.campus_count,
    campusesSetUp: e.campuses_set_up,
    amountKobo: e.annual_amount_kobo,
    status: e.status,
    renewsAt: e.renews_at,
    activatedAt: e.activated_at,
    creditedTo: e.credited_name?.trim() || null,
    commission:
      e.commission_agent_bp === null && e.commission_city_lead_bp === null && e.commission_head_bp === null
        ? null
        : { agentPct: (e.commission_agent_bp ?? 0) / 100, cityLeadPct: (e.commission_city_lead_bp ?? 0) / 100, headPct: (e.commission_head_bp ?? 0) / 100 },
    invoice: e.invoice_link ? { link: e.invoice_link, sentAt: e.invoice_sent_at } : null,
    createdAt: e.created_at,
  }));
}

/** PRD §11.6: Enterprise customers, set up by the Head of Sales. */
export const crmEnterprise = new Hono<CrmEnv>()
  .use(requireSales)

  .get("/enterprise", async (c) => {
    requireBoss(c);
    return c.json({ accounts: await listAccounts(c.env.DB), paymentsReady: paymentsConfigured(c.env) });
  })

  /**
   * CRM018: set up an organisation with at least 20 campuses. Each campus becomes its own Qrono team
   * (on a 7-day trial until the invoice is paid), with its contact as Admin. The yearly invoice goes
   * to the organisation's contact as a Paystack payment link.
   */
  .post(
    "/enterprise",
    json(
      z.object({
        name: z.string().trim().min(2, { error: "Enter the organisation's name." }).max(120),
        contactName: z.string().trim().min(2, { error: "Enter who pays the invoice." }).max(80),
        contactEmail: emailField,
        contactPhone: z.string().trim().max(30).optional().transform((v) => v || null),
        creditedToId: z.string().optional().nullable(),
        commission: commissionField.optional().nullable(),
        campuses: z.array(campusField).min(MIN_CAMPUSES, { error: `Enterprise needs at least ${MIN_CAMPUSES} campuses.` }).max(300, { error: "Set up at most 300 campuses at a time." }),
      }),
    ),
    async (c) => {
      const boss = requireBoss(c);
      const db = c.env.DB;
      const body = c.req.valid("json");
      const names = new Set<string>();
      for (const campus of body.campuses) {
        const key = campus.name.toLowerCase();
        if (names.has(key)) fail(400, `Two campuses are called “${campus.name}”. Give each campus its own name.`);
        names.add(key);
      }
      const credited = body.creditedToId
        ? await db.prepare("SELECT id, first_name, last_name FROM sales_users WHERE id = ? AND status = 'active'").bind(body.creditedToId).first<{ id: string; first_name: string; last_name: string }>()
        : null;
      if (body.creditedToId && !credited) fail(400, "Choose someone active on the sales team to credit.");

      const plan = await loadPlan(db, "enterprise");
      const amount = plan.annual_price_kobo! * body.campuses.length;
      const accountId = newId();
      await db
        .prepare(
          `INSERT INTO enterprise_accounts (id, name, contact_name, contact_email, contact_phone, campus_count, annual_amount_kobo, created_by, credited_to,
                                            commission_agent_bp, commission_city_lead_bp, commission_head_bp)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          accountId, body.name, body.contactName, body.contactEmail, body.contactPhone, body.campuses.length, amount, boss.id, credited?.id ?? null,
          body.commission ? bp(body.commission.agentPct) : null, body.commission ? bp(body.commission.cityLeadPct) : null, body.commission ? bp(body.commission.headPct) : null,
        )
        .run();

      const trialEnds = longDate(new Date(Date.now() + TRIAL_DAYS * DAY).toISOString(), "Africa/Lagos");
      // Look everyone up first and write in batches: an organisation can have hundreds of campuses.
      const existingUsers = new Map<string, { id: string; first_name: string }>();
      const emails = [...new Set(body.campuses.map((x) => x.contactEmail))];
      for (let i = 0; i < emails.length; i += 90) {
        const chunk = emails.slice(i, i + 90);
        const { results } = await db
          .prepare(`SELECT id, first_name, lower(email) AS email FROM users WHERE deleted_at IS NULL AND email IN (${chunk.map(() => "?").join(",")})`)
          .bind(...chunk)
          .all<{ id: string; first_name: string; email: string }>();
        for (const u of results) existingUsers.set(u.email, u);
      }
      const { results: cityRows } = await db.prepare("SELECT id, name, state FROM cities").all<{ id: string; name: string; state: string }>();
      const cities = new Map(cityRows.map((x) => [x.id, x]));

      const statements: D1PreparedStatement[] = [];
      const welcomes: { to: string; message: ReturnType<typeof contactSetupEmail> }[] = [];
      const newUsers = new Map<string, string>();
      const expires = new Date(Date.now() + 7 * DAY).toISOString();
      for (const campus of body.campuses) {
        const existing = existingUsers.get(campus.contactEmail);
        let userId = existing?.id ?? newUsers.get(campus.contactEmail);
        const firstForUser = !existing && !userId;
        if (!userId) {
          userId = newId();
          newUsers.set(campus.contactEmail, userId);
        }
        const teamId = newId();
        const city = campus.cityId ? cities.get(campus.cityId) : undefined;
        const teamName = `${body.name}: ${campus.name}`.slice(0, 80);
        const token = firstForUser ? newSecretToken() : null;
        statements.push(
          ...(firstForUser
            ? [
                // No usable password until they choose one from the emailed link.
                db.prepare("INSERT INTO users (id, first_name, last_name, email, password_hash) VALUES (?, ?, ?, ?, 'unset$setup-link')").bind(userId, campus.contactFirstName, campus.contactLastName, campus.contactEmail),
                db.prepare("INSERT INTO account_setup_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)").bind(newId(), userId, await sha256Hex(token!), expires),
              ]
            : []),
          db
            .prepare(
              `INSERT INTO teams (id, name, created_by, timezone, organisation_type, city, state, created_via, enterprise_account_id)
               VALUES (?, ?, ?, 'Africa/Lagos', 'church', ?, ?, 'enterprise', ?)`,
            )
            .bind(teamId, teamName, userId, city?.name ?? null, city?.state ?? null, accountId),
          db.prepare("INSERT INTO team_memberships (id, team_id, user_id, role, status) VALUES (?, ?, ?, 'approver', 'active')").bind(newId(), teamId, userId),
          trialSubscription(db, teamId),
          ...(credited ? [db.prepare("INSERT INTO attributions (id, team_id, sales_user_id, method) VALUES (?, ?, ?, 'enterprise')").bind(newId(), teamId, credited.id)] : []),
          db
            .prepare(
              `INSERT INTO prospects (id, name, city_id, contact_name, contact_email, owner_id, team_id, source, setup_sent_at, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'enterprise', ?, ?)`,
            )
            .bind(newId(), teamName, city ? campus.cityId : null, `${campus.contactFirstName} ${campus.contactLastName}`, campus.contactEmail, credited?.id ?? boss.id, teamId, existing ? null : nowIso(), boss.id),
        );
        // One email per person: someone who looks after several campuses finds them all once they've set a password.
        if (existing && !welcomes.some((w) => w.to === campus.contactEmail)) {
          welcomes.push({ to: campus.contactEmail, message: contactExistingEmail(existing.first_name, "The Qrono team", teamName, trialEnds, `${c.env.APP_ORIGIN}/login`) });
        } else if (token) {
          welcomes.push({ to: campus.contactEmail, message: contactSetupEmail(campus.contactFirstName, "The Qrono team", teamName, trialEnds, `${c.env.APP_ORIGIN}/welcome?token=${encodeURIComponent(token)}`) });
        }
      }
      for (let i = 0; i < statements.length; i += 60) await db.batch(statements.slice(i, i + 60));
      await audit(db, boss.id, "enterprise_created", "enterprise_account", accountId, { campuses: body.campuses.length, amount, creditedTo: credited?.id ?? null });
      bg(c, (async () => {
        for (const w of welcomes) await sendEmail(c.env, { to: w.to, ...w.message });
      })());

      // The invoice goes out now if payments are on; otherwise it can be sent from the CRM later.
      let invoiceError: string | null = null;
      if (paymentsConfigured(c.env)) {
        try {
          await sendInvoice(c, accountId, boss);
        } catch (err) {
          invoiceError = err instanceof Error ? err.message : "The invoice couldn't be sent.";
        }
      } else {
        invoiceError = "Payments aren't switched on yet, so the invoice wasn't sent.";
      }
      const accounts = await listAccounts(db);
      return c.json({ account: accounts.find((a) => a.id === accountId), invoiceError }, 201);
    },
  )

  /** CRM025: the deal's commission percentages. Applies to payments from now on. */
  .patch("/enterprise/:id/commission", json(z.object({ commission: commissionField.nullable() })), async (c) => {
    const boss = requireBoss(c);
    const { commission } = c.req.valid("json");
    const res = await c.env.DB.prepare(
      "UPDATE enterprise_accounts SET commission_agent_bp = ?, commission_city_lead_bp = ?, commission_head_bp = ?, updated_at = ? WHERE id = ?",
    )
      .bind(commission ? bp(commission.agentPct) : null, commission ? bp(commission.cityLeadPct) : null, commission ? bp(commission.headPct) : null, nowIso(), c.req.param("id"))
      .run();
    if (!res.meta.changes) fail(404, "Organisation not found.");
    await audit(c.env.DB, boss.id, "enterprise_commission_set", "enterprise_account", c.req.param("id"), commission);
    return c.json({ account: (await listAccounts(c.env.DB)).find((a) => a.id === c.req.param("id")) });
  })

  /** Send the invoice again (a fresh payment link). */
  .post("/enterprise/:id/invoice", async (c) => {
    const boss = requireBoss(c);
    const link = await sendInvoice(c, c.req.param("id"), boss);
    await audit(c.env.DB, boss.id, "enterprise_invoice_sent", "enterprise_account", c.req.param("id"));
    return c.json({ link });
  });
