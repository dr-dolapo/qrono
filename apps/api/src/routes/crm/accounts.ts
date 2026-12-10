import { Hono } from "hono";
import { z } from "zod";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "../../auth/crypto";
import { RULES, blockedUntil, clearAttempts, clientIp, minutesFrom, recordAttempt, useAllowance } from "../../auth/limits";
import { inBackground, isMobileClient } from "../../auth/session";
import type { AppEnv } from "../../env";
import { fail } from "../../errors";
import { newId, nowIso } from "../../ids";
import { sendEmail } from "../../mail";
import { newAgentCode } from "../../sales/agentCodes";
import { salesResetEmail, salesWelcomeEmail } from "../../crm/emails";
import { endSalesSession, me, requireRole, requireSales, startSalesSession, toSalesUser, type CrmEnv, type SalesRow } from "../../crm/session";
import { audit, consumeCrmToken, issueCrmToken } from "../../crm/tokens";
import { emailField, json, nameField, newPasswordField, tokenField } from "../../validation";
import type { Context } from "hono";

const crmOrigin = (c: Context<CrmEnv>) => c.env.CRM_ORIGIN ?? c.env.APP_ORIGIN;
const phoneField = z.string().trim().max(30, { error: "Use at most 30 characters." }).optional().transform((v) => v || null);
const roleField = z.enum(["fsa", "city_lead", "head_of_sales"], { error: "Choose a role." });

async function salesById(db: D1Database, id: string): Promise<SalesRow | null> {
  return db.prepare("SELECT * FROM sales_users WHERE id = ?").bind(id).first<SalesRow>();
}

/** Logging in and out, and setting a password (PRD §12.1). */
export const crmAuth = new Hono<CrmEnv>()
  .post(
    "/login",
    json(z.object({ email: emailField, password: z.string({ error: "Enter your password." }).min(1, { error: "Enter your password." }).max(200) })),
    async (c) => {
      const { email, password } = c.req.valid("json");
      const emailKey = `crm-login:email:${email}`;
      const ipKey = `crm-login:ip:${clientIp(c as unknown as Context<AppEnv>)}`;
      const now = Date.now();
      const paused = Math.max((await blockedUntil(c.env.DB, emailKey, now)) ?? 0, (await blockedUntil(c.env.DB, ipKey, now)) ?? 0);
      if (paused) fail(429, `Too many failed attempts. Logging in is paused for ${minutesFrom(now, paused)}. You can reset your password instead.`, { code: "too_many_attempts" });

      const row = await c.env.DB.prepare("SELECT * FROM sales_users WHERE email = ?").bind(email).first<SalesRow>();
      const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
      if (!row || !row.password_hash || !ok) {
        const until = Math.max((await recordAttempt(c.env.DB, emailKey, RULES.loginPerEmail, now)) ?? 0, (await recordAttempt(c.env.DB, ipKey, RULES.loginPerIp, now)) ?? 0);
        if (until) fail(429, `Too many failed attempts. Logging in is paused for ${minutesFrom(now, until)}. You can reset your password instead.`, { code: "too_many_attempts" });
        fail(401, "That email and password don't match.");
      }
      if (row.status !== "active") fail(403, "This account has been turned off. Speak to your Head of Sales.", { code: "deactivated" });
      await clearAttempts(c.env.DB, emailKey);
      const session = await startSalesSession(c, row.id);
      return c.json({ user: toSalesUser(row), ...(isMobileClient(c as unknown as Context<AppEnv>) ? { session } : {}) });
    },
  )

  .post("/logout", async (c) => {
    await endSalesSession(c);
    return c.json({ loggedOut: true });
  })

  /** Always answers the same, so it can't be used to find accounts. */
  .post("/forgot-password", json(z.object({ email: emailField })), async (c) => {
    const { email } = c.req.valid("json");
    const capped = await useAllowance(c.env.DB, `crm-reset:email:${email}`, RULES.resetPerEmail);
    const row = capped ? null : await c.env.DB.prepare("SELECT * FROM sales_users WHERE email = ? AND status = 'active'").bind(email).first<SalesRow>();
    if (row) {
      const token = await issueCrmToken(c.env.DB, row.id, "password_reset");
      inBackground(c as unknown as Context<AppEnv>, sendEmail(c.env, { to: row.email, ...salesResetEmail(row.first_name, `${crmOrigin(c)}/set-password?token=${encodeURIComponent(token)}`) }));
    }
    return c.json({ sent: true });
  })

  /** From a welcome or reset email: choose a password, then you're logged in (every other device is logged out). */
  .post("/set-password", json(z.object({ token: tokenField, password: newPasswordField })), async (c) => {
    const { token, password } = c.req.valid("json");
    const id = await consumeCrmToken(c.env.DB, token);
    if (!id) fail(400, "This link is invalid or has expired. Ask for a new one with “Forgot password?”.", { code: "token_invalid" });
    const row = await salesById(c.env.DB, id);
    if (!row || row.status !== "active") fail(403, "This account has been turned off. Speak to your Head of Sales.", { code: "deactivated" });
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE sales_users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(password), nowIso(), id),
      c.env.DB.prepare("DELETE FROM crm_sessions WHERE sales_user_id = ?").bind(id),
    ]);
    await clearAttempts(c.env.DB, `crm-login:email:${row.email}`);
    const session = await startSalesSession(c, id);
    return c.json({ user: toSalesUser(row), ...(isMobileClient(c as unknown as Context<AppEnv>) ? { session } : {}) });
  })

  .get("/me", requireSales, async (c) => {
    const user = me(c);
    const { results: cities } = await c.env.DB.prepare("SELECT id, name, state FROM cities WHERE city_lead_id = ? ORDER BY name").bind(user.id).all();
    const lead = user.reportsToId ? await salesById(c.env.DB, user.reportsToId) : null;
    return c.json({ user, reportsTo: lead ? { id: lead.id, name: `${lead.first_name} ${lead.last_name}`.trim() } : null, cities });
  })

  .patch("/me", requireSales, json(z.object({ firstName: nameField("first name"), lastName: nameField("last name"), phone: phoneField })), async (c) => {
    const user = me(c);
    const { firstName, lastName, phone } = c.req.valid("json");
    await c.env.DB.prepare("UPDATE sales_users SET first_name = ?, last_name = ?, phone = ?, updated_at = ? WHERE id = ?").bind(firstName, lastName, phone, nowIso(), user.id).run();
    return c.json({ user: { ...user, firstName, lastName, phone } });
  });

/** The sales team: who's on it, and (Head of Sales) adding, changing and turning off accounts. */
export const crmPeople = new Hono<CrmEnv>()
  .use(requireSales)

  .get("/people", async (c) => {
    const user = me(c);
    const where = user.role === "head_of_sales" ? "1 = 1" : user.role === "city_lead" ? "(u.id = ? OR u.reports_to_id = ?)" : "u.id = ?";
    const params = user.role === "head_of_sales" ? [] : user.role === "city_lead" ? [user.id, user.id] : [user.id];
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.role, u.reports_to_id, u.agent_code, u.status, u.last_login_at,
              u.password_hash IS NOT NULL AS has_password,
              (SELECT group_concat(ci.id || '|' || ci.name, ';') FROM cities ci WHERE ci.city_lead_id = u.id) AS cities,
              (SELECT COUNT(*) FROM prospects p WHERE p.owner_id = u.id) AS prospect_count
         FROM sales_users u WHERE ${where}
        ORDER BY CASE u.role WHEN 'head_of_sales' THEN 0 WHEN 'city_lead' THEN 1 ELSE 2 END, u.status, u.first_name`,
    )
      .bind(...params)
      .all<{
        id: string; first_name: string; last_name: string; email: string; phone: string | null; role: string; reports_to_id: string | null;
        agent_code: string; status: string; last_login_at: string | null; has_password: number; cities: string | null; prospect_count: number;
      }>();
    return c.json({
      people: results.map((r) => ({
        id: r.id,
        firstName: r.first_name,
        lastName: r.last_name,
        email: r.email,
        phone: r.phone,
        role: r.role,
        reportsToId: r.reports_to_id,
        agentCode: r.agent_code,
        status: r.status,
        lastLoginAt: r.last_login_at,
        invited: r.has_password === 0,
        cities: (r.cities ?? "").split(";").filter(Boolean).map((x) => ({ id: x.split("|")[0], name: x.split("|").slice(1).join("|") })),
        prospectCount: r.prospect_count,
      })),
    });
  })

  /** Head of Sales only: add someone to the sales team. They get an agent code and an email to choose a password. */
  .post(
    "/people",
    json(z.object({ firstName: nameField("first name"), lastName: nameField("last name"), email: emailField, phone: phoneField, role: roleField, reportsToId: z.string().optional() })),
    async (c) => {
      const boss = requireRole(c, "head_of_sales");
      const body = c.req.valid("json");
      const reportsTo = await checkReportsTo(c.env.DB, body.role, body.reportsToId ?? (body.role === "head_of_sales" ? undefined : boss.id));
      const taken = await c.env.DB.prepare("SELECT 1 FROM sales_users WHERE email = ?").bind(body.email).first();
      if (taken) fail(409, "Please check the highlighted fields.", { fields: { email: "Someone on the sales team already uses this email." } });
      const id = newId();
      const code = await newAgentCode(c.env.DB);
      await c.env.DB.prepare(
        "INSERT INTO sales_users (id, first_name, last_name, email, phone, role, reports_to_id, agent_code, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(id, body.firstName, body.lastName, body.email, body.phone, body.role, reportsTo, code, boss.id)
        .run();
      await audit(c.env.DB, boss.id, "account_created", "sales_user", id, { role: body.role, reportsTo });
      const token = await issueCrmToken(c.env.DB, id, "set_password");
      inBackground(
        c as unknown as Context<AppEnv>,
        sendEmail(c.env, { to: body.email, ...salesWelcomeEmail(body.firstName, `${boss.firstName} ${boss.lastName}`.trim(), body.role, code, `${crmOrigin(c)}/set-password?token=${encodeURIComponent(token)}`) }),
      );
      return c.json({ person: { id, agentCode: code } }, 201);
    },
  )

  /** Head of Sales only: change someone's details, role (promotion keeps their code and history) or who they report to. */
  .patch(
    "/people/:id",
    json(z.object({ firstName: nameField("first name").optional(), lastName: nameField("last name").optional(), phone: phoneField, role: roleField.optional(), reportsToId: z.string().nullable().optional() })),
    async (c) => {
      const boss = requireRole(c, "head_of_sales");
      const target = await salesById(c.env.DB, c.req.param("id"));
      if (!target) fail(404, "Person not found.");
      const body = c.req.valid("json");
      const role = body.role ?? target.role;
      if (role !== target.role) {
        if (target.id === boss.id) fail(409, "You can't change your own role.");
        if (target.role === "city_lead" && role === "fsa") {
          const reports = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM sales_users WHERE reports_to_id = ? AND status = 'active'").bind(target.id).first<{ n: number }>();
          if (reports?.n) fail(409, `Move ${target.first_name}'s ${reports.n} agents to another City Lead first.`, { code: "has_team" });
        }
      }
      const reportsTo =
        body.reportsToId !== undefined || role !== target.role
          ? await checkReportsTo(c.env.DB, role, body.reportsToId === undefined ? (role === "head_of_sales" ? undefined : target.reports_to_id ?? boss.id) : body.reportsToId ?? undefined, target.id)
          : target.reports_to_id;
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE sales_users SET first_name = ?, last_name = ?, phone = ?, role = ?, reports_to_id = ?, updated_at = ? WHERE id = ?").bind(
          body.firstName ?? target.first_name,
          body.lastName ?? target.last_name,
          body.phone === undefined ? target.phone : body.phone,
          role,
          reportsTo,
          nowIso(),
          target.id,
        ),
        // Someone who stops being a City Lead no longer leads cities.
        ...(role !== "city_lead" ? [c.env.DB.prepare("UPDATE cities SET city_lead_id = NULL WHERE city_lead_id = ?").bind(target.id)] : []),
      ]);
      if (role !== target.role || reportsTo !== target.reports_to_id) {
        await audit(c.env.DB, boss.id, "account_changed", "sales_user", target.id, { from: { role: target.role, reportsTo: target.reports_to_id }, to: { role, reportsTo } });
      }
      return c.json({ person: { id: target.id, role, reportsToId: reportsTo } });
    },
  )

  /** Head of Sales only: turn an account off. Their open leads move to someone else (or the unassigned pool). */
  .post("/people/:id/deactivate", json(z.object({ reassignToId: z.string().nullable().optional() })), async (c) => {
    const boss = requireRole(c, "head_of_sales");
    const target = await salesById(c.env.DB, c.req.param("id"));
    if (!target) fail(404, "Person not found.");
    if (target.id === boss.id) fail(409, "You can't turn off your own account.");
    const reports = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM sales_users WHERE reports_to_id = ? AND status = 'active'").bind(target.id).first<{ n: number }>();
    if (reports?.n) fail(409, `Move ${target.first_name}'s ${reports.n} agents to another City Lead first.`, { code: "has_team" });
    const { reassignToId } = c.req.valid("json");
    if (reassignToId) {
      const to = await salesById(c.env.DB, reassignToId);
      if (!to || to.status !== "active" || to.id === target.id) fail(400, "Choose someone active to take over the leads.");
    }
    const now = nowIso();
    const moved = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM prospects WHERE owner_id = ? AND team_id IS NULL AND status = 'open'`,
    )
      .bind(target.id)
      .first<{ n: number }>();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE sales_users SET status = 'deactivated', updated_at = ? WHERE id = ?").bind(now, target.id),
      c.env.DB.prepare("DELETE FROM crm_sessions WHERE sales_user_id = ?").bind(target.id),
      c.env.DB.prepare("UPDATE cities SET city_lead_id = NULL WHERE city_lead_id = ?").bind(target.id),
      // Open leads move on.
      c.env.DB.prepare("UPDATE prospects SET owner_id = ?, updated_at = ? WHERE owner_id = ? AND team_id IS NULL AND status = 'open'").bind(reassignToId ?? null, now, target.id),
      // Churches credited to them move to whoever takes over, so commission on later payments goes
      // to that person (PRD §12.3). Payments already made stay credited to the leaver.
      ...(reassignToId
        ? [
            c.env.DB.prepare("UPDATE attributions SET sales_user_id = ? WHERE sales_user_id = ?").bind(reassignToId, target.id),
            c.env.DB.prepare("UPDATE prospects SET owner_id = ?, updated_at = ? WHERE owner_id = ? AND team_id IS NOT NULL").bind(reassignToId, now, target.id),
          ]
        : []),
    ]);
    await audit(c.env.DB, boss.id, "account_deactivated", "sales_user", target.id, { leadsMoved: moved?.n ?? 0, to: reassignToId ?? null });
    return c.json({ person: { id: target.id, status: "deactivated" }, leadsMoved: moved?.n ?? 0 });
  })

  .post("/people/:id/reactivate", async (c) => {
    const boss = requireRole(c, "head_of_sales");
    const res = await c.env.DB.prepare("UPDATE sales_users SET status = 'active', updated_at = ? WHERE id = ? AND status = 'deactivated'").bind(nowIso(), c.req.param("id")).run();
    if (!res.meta.changes) fail(404, "Person not found.");
    await audit(c.env.DB, boss.id, "account_reactivated", "sales_user", c.req.param("id"));
    return c.json({ person: { id: c.req.param("id"), status: "active" } });
  })

  /** Head of Sales only: a new agent code (e.g. if one is being misused). The old one stops working and is never reused. */
  .post("/people/:id/new-code", async (c) => {
    const boss = requireRole(c, "head_of_sales");
    const target = await salesById(c.env.DB, c.req.param("id"));
    if (!target) fail(404, "Person not found.");
    const code = await newAgentCode(c.env.DB);
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO retired_agent_codes (agent_code) VALUES (?) ON CONFLICT DO NOTHING").bind(target.agent_code),
      c.env.DB.prepare("UPDATE sales_users SET agent_code = ?, updated_at = ? WHERE id = ?").bind(code, nowIso(), target.id),
    ]);
    await audit(c.env.DB, boss.id, "agent_code_replaced", "sales_user", target.id, { old: target.agent_code, new: code });
    return c.json({ person: { id: target.id, agentCode: code } });
  })

  /** Head of Sales only: send the "choose a password" email again to someone who hasn't set one. */
  .post("/people/:id/resend-invite", async (c) => {
    const boss = requireRole(c, "head_of_sales");
    const target = await salesById(c.env.DB, c.req.param("id"));
    if (!target || target.status !== "active") fail(404, "Person not found.");
    if (target.password_hash) fail(409, `${target.first_name} has already set a password. They can use “Forgot password?” if they've lost it.`);
    const token = await issueCrmToken(c.env.DB, target.id, "set_password");
    await sendEmail(c.env, { to: target.email, ...salesWelcomeEmail(target.first_name, `${boss.firstName} ${boss.lastName}`.trim(), target.role, target.agent_code, `${crmOrigin(c)}/set-password?token=${encodeURIComponent(token)}`) });
    return c.json({ sent: true });
  })

  // ───────────── Cities ─────────────

  .get("/cities", async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT ci.id, ci.name, ci.state, ci.city_lead_id, u.first_name || ' ' || u.last_name AS lead_name
         FROM cities ci LEFT JOIN sales_users u ON u.id = ci.city_lead_id ORDER BY ci.state, ci.name`,
    ).all<{ id: string; name: string; state: string; city_lead_id: string | null; lead_name: string | null }>();
    return c.json({ cities: results.map((r) => ({ id: r.id, name: r.name, state: r.state, cityLead: r.city_lead_id ? { id: r.city_lead_id, name: r.lead_name!.trim() } : null })) });
  })

  .post(
    "/cities",
    json(z.object({ name: z.string().trim().min(2, { error: "Enter the city's name." }).max(60), state: z.string().trim().min(2, { error: "Choose the state." }).max(60), cityLeadId: z.string().nullable().optional() })),
    async (c) => {
      const boss = requireRole(c, "head_of_sales");
      const { name, state, cityLeadId } = c.req.valid("json");
      if (cityLeadId) await checkCityLead(c.env.DB, cityLeadId);
      const exists = await c.env.DB.prepare("SELECT 1 FROM cities WHERE lower(name) = lower(?) AND lower(state) = lower(?)").bind(name, state).first();
      if (exists) fail(409, "Please check the highlighted fields.", { fields: { name: `${name}, ${state} is already on the list.` } });
      const id = newId();
      await c.env.DB.prepare("INSERT INTO cities (id, name, state, city_lead_id) VALUES (?, ?, ?, ?)").bind(id, name, state, cityLeadId ?? null).run();
      await audit(c.env.DB, boss.id, "city_created", "city", id, { name, state, cityLeadId });
      return c.json({ city: { id, name, state } }, 201);
    },
  )

  /** Head of Sales only: choose a city's City Lead. A city has one; a City Lead can have several cities. */
  .patch("/cities/:id", json(z.object({ cityLeadId: z.string().nullable() })), async (c) => {
    const boss = requireRole(c, "head_of_sales");
    const { cityLeadId } = c.req.valid("json");
    if (cityLeadId) await checkCityLead(c.env.DB, cityLeadId);
    const res = await c.env.DB.prepare("UPDATE cities SET city_lead_id = ? WHERE id = ?").bind(cityLeadId, c.req.param("id")).run();
    if (!res.meta.changes) fail(404, "City not found.");
    await audit(c.env.DB, boss.id, "city_lead_changed", "city", c.req.param("id"), { cityLeadId });
    return c.json({ city: { id: c.req.param("id"), cityLeadId } });
  });

/** Who someone reports to must fit their role: FSAs to a City Lead (or the Head of Sales), City Leads to the Head of Sales. */
async function checkReportsTo(db: D1Database, role: string, reportsToId: string | undefined, selfId?: string): Promise<string | null> {
  if (role === "head_of_sales") return null;
  if (!reportsToId || reportsToId === selfId) fail(400, "Please check the highlighted fields.", { fields: { reportsToId: "Choose who they report to." } });
  const lead = await db.prepare("SELECT role, status FROM sales_users WHERE id = ?").bind(reportsToId).first<{ role: string; status: string }>();
  const allowed = role === "fsa" ? ["city_lead", "head_of_sales"] : ["head_of_sales"];
  if (!lead || lead.status !== "active" || !allowed.includes(lead.role)) {
    fail(400, "Please check the highlighted fields.", { fields: { reportsToId: role === "fsa" ? "Agents report to a City Lead or the Head of Sales." : "City Leads report to the Head of Sales." } });
  }
  return reportsToId;
}

async function checkCityLead(db: D1Database, id: string) {
  const lead = await db.prepare("SELECT role, status FROM sales_users WHERE id = ?").bind(id).first<{ role: string; status: string }>();
  if (!lead || lead.status !== "active" || lead.role !== "city_lead") fail(400, "Please check the highlighted fields.", { fields: { cityLeadId: "Choose an active City Lead." } });
}
