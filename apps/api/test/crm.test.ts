/** The field sales CRM, part 1 (PRD §12): accounts, cities, prospects, activities, FSA-started trials, dashboard. */
import { beforeEach, describe, expect, it } from "vitest";
import { runCrmJobs } from "../src/crm/jobs";
import { Browser, ORIGIN, createTestEnv, tokenFromEmail } from "./helpers/client";

const DAY = 24 * 60 * 60 * 1000;
let t: ReturnType<typeof createTestEnv>;
let boss: Browser;

const lastEmailTo = (to: string) => [...t.emails].reverse().find((e) => e.to === to)!;

/** Logs a sales account in through the emailed set-password link. */
async function setPassword(email: string): Promise<Browser> {
  const b = new Browser(t.env);
  const res = await b.post("/api/crm/auth/set-password", { token: tokenFromEmail(lastEmailTo(email)), password: "correct horse battery" });
  expect(res.status).toBe(200);
  return b;
}

async function addPerson(role: "fsa" | "city_lead" | "head_of_sales", first: string, email: string, reportsToId?: string) {
  const res = await boss.post("/api/crm/people", { firstName: first, lastName: "Okon", email, role, reportsToId });
  expect(res.status).toBe(201);
  return { id: res.json.person.id as string, code: res.json.person.agentCode as string, browser: await setPassword(email) };
}

async function qronoUser(first: string, email: string): Promise<Browser> {
  const b = new Browser(t.env);
  await b.post("/api/auth/signup", { firstName: first, lastName: "Bello", email, password: "correct horse battery" });
  await b.post("/api/auth/verify-email", { token: tokenFromEmail(t.emails.at(-1)) });
  return b;
}

beforeEach(async () => {
  t = createTestEnv();
  await new Browser(t.env).post("/api/crm/auth/forgot-password", { email: "aniete@qrono.co.uk" });
  boss = await setPassword("aniete@qrono.co.uk");
});

describe("logging in (PRD §12.1)", () => {
  it("lets the first Head of Sales in through Forgot password", async () => {
    const res = await boss.get("/api/crm/auth/me");
    expect(res.json.user).toMatchObject({ email: "aniete@qrono.co.uk", role: "head_of_sales", agentCode: "Y6HRU6" });
  });

  it("logs in with email and password, and refuses wrong ones", async () => {
    const b = new Browser(t.env);
    expect((await b.post("/api/crm/auth/login", { email: "aniete@qrono.co.uk", password: "wrong password!!" })).status).toBe(401);
    const ok = await b.post("/api/crm/auth/login", { email: "ANIETE@qrono.co.uk", password: "correct horse battery" });
    expect(ok.status).toBe(200);
    expect((await b.get("/api/crm/auth/me")).status).toBe(200);
  });

  it("keeps CRM and Qrono logins apart", async () => {
    expect((await boss.get("/api/auth/me")).status).toBe(401);
    const qrono = await qronoUser("Ada", "ada@example.com");
    expect((await qrono.get("/api/crm/auth/me")).status).toBe(401);
  });

  it("only accepts changes from the CRM's own address", async () => {
    t.env.CRM_ORIGIN = "https://crm.qrono.test";
    const fromApp = await boss.request("POST", "/api/crm/cities", { name: "Ibadan", state: "Oyo" }, { Origin: ORIGIN });
    expect(fromApp.status).toBe(403);
    const fromCrm = await boss.request("POST", "/api/crm/cities", { name: "Ibadan", state: "Oyo" }, { Origin: "https://crm.qrono.test" });
    expect(fromCrm.status).toBe(201);
  });
});

describe("the sales team (PRD §12.1–12.2)", () => {
  it("lets the Head of Sales add people, each with an agent code in their welcome email", async () => {
    const lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk", lead.id);
    expect(fsa.code).toMatch(/^[ADFHJKMNPRTUVWXY4679]{6}$/);
    expect(t.emails.find((e) => e.to === "tunde@qrono.co.uk")!.text).toContain(`Your agent code: ${fsa.code}`);
    const me = await fsa.browser.get("/api/crm/auth/me");
    expect(me.json.reportsTo.name).toBe("Kemi Okon");
    // Only the Head of Sales adds people.
    expect((await lead.browser.post("/api/crm/people", { firstName: "X", lastName: "Y", email: "x@qrono.co.uk", role: "fsa", reportsToId: lead.id })).status).toBe(403);
    // People see themselves, City Leads their team, the Head of Sales everyone.
    expect((await fsa.browser.get("/api/crm/people")).json.people.map((p: any) => p.firstName)).toEqual(["Tunde"]);
    expect((await lead.browser.get("/api/crm/people")).json.people.map((p: any) => p.firstName)).toEqual(["Kemi", "Tunde"]);
    expect((await boss.get("/api/crm/people")).json.people).toHaveLength(3);
  });

  it("checks who people report to", async () => {
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk");
    const res = await boss.post("/api/crm/people", { firstName: "Bisi", lastName: "A", email: "bisi@qrono.co.uk", role: "fsa", reportsToId: fsa.id });
    expect(res.json.fields.reportsToId).toBe("Agents report to a City Lead or the Head of Sales.");
    const dupe = await boss.post("/api/crm/people", { firstName: "T", lastName: "O", email: "tunde@qrono.co.uk", role: "fsa" });
    expect(dupe.status).toBe(409);
  });

  it("keeps the code and history when an FSA is promoted to City Lead", async () => {
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk");
    const res = await boss.request("PATCH", `/api/crm/people/${fsa.id}`, { role: "city_lead" });
    expect(res.json.person.role).toBe("city_lead");
    expect((await fsa.browser.get("/api/crm/auth/me")).json.user).toMatchObject({ role: "city_lead", agentCode: fsa.code });
  });

  it("gives each city one City Lead, and a City Lead several cities", async () => {
    const lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
    const a = await boss.post("/api/crm/cities", { name: "Ibadan", state: "Oyo", cityLeadId: lead.id });
    await boss.post("/api/crm/cities", { name: "Ogbomoso", state: "Oyo", cityLeadId: lead.id });
    expect((await boss.post("/api/crm/cities", { name: "ibadan", state: "oyo" })).status).toBe(409);
    expect((await lead.browser.get("/api/crm/auth/me")).json.cities.map((c: any) => c.name)).toEqual(["Ibadan", "Ogbomoso"]);
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk", lead.id);
    expect((await boss.request("PATCH", `/api/crm/cities/${a.json.city.id}`, { cityLeadId: fsa.id })).status).toBe(400);
  });

  it("turns an account off, moving its open leads and logging it out", async () => {
    const lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk", lead.id);
    await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel" });
    expect((await boss.post(`/api/crm/people/${lead.id}/deactivate`, {})).json.code).toBe("has_team");
    const res = await boss.post(`/api/crm/people/${fsa.id}/deactivate`, { reassignToId: lead.id });
    expect(res.json.leadsMoved).toBe(1);
    expect((await fsa.browser.get("/api/crm/auth/me")).status).toBe(401);
    expect((await new Browser(t.env).post("/api/crm/auth/login", { email: "tunde@qrono.co.uk", password: "correct horse battery" })).status).toBe(403);
    expect((await lead.browser.get("/api/crm/prospects?owner=me")).json.prospects.map((p: any) => p.name)).toEqual(["Grace Chapel"]);
  });

  it("replaces an agent code; the old one stops working and is never reused", async () => {
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk");
    const res = await boss.post(`/api/crm/people/${fsa.id}/new-code`);
    expect(res.json.person.agentCode).not.toBe(fsa.code);
    expect((await new Browser(t.env).get(`/api/agent-codes/${fsa.code}`)).status).toBe(404);
    expect((await new Browser(t.env).get(`/api/agent-codes/${res.json.person.agentCode}`)).json.agent.name).toBe("Tunde O.");
    expect(t.sqlite.prepare("SELECT agent_code FROM retired_agent_codes").all().map((r: any) => r.agent_code)).toEqual([fsa.code]);
  });
});

describe("prospects and activities (PRD §12.4)", () => {
  let fsa: Awaited<ReturnType<typeof addPerson>>;
  let cityId: string;
  beforeEach(async () => {
    cityId = (await boss.post("/api/crm/cities", { name: "Ibadan", state: "Oyo" })).json.city.id;
    fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk");
  });

  it("logs a lead with a visit, asking for consent when there are contact details", async () => {
    const noConsent = await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", cityId, contactName: "Pastor Ade", contactPhone: "0803 123 4567" });
    expect(noConsent.json.fields.consent).toBeDefined();
    const res = await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", cityId, contactName: "Pastor Ade", contactPhone: "0803 123 4567", consent: true, note: "Met the pastor after service" });
    expect(res.status).toBe(201);
    expect(res.json.prospect).toMatchObject({ name: "Grace Chapel", stage: "lead", city: { name: "Ibadan" }, owner: { name: "Tunde Okon" } });
    expect(res.json.activities[0]).toMatchObject({ type: "visit", body: "Met the pastor after service" });
  });

  it("warns about possible duplicates, naming who has them", async () => {
    await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", cityId, contactPhone: "+234 803 123 4567", consent: true });
    const other = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk");
    const byName = await other.browser.post("/api/crm/prospects", { name: "grace chapel", cityId });
    expect(byName.status).toBe(409);
    expect(byName.json.code).toBe("possible_duplicate");
    expect(byName.json.duplicates[0]).toMatchObject({ name: "Grace Chapel", owner: "Tunde Okon" });
    const byPhone = await other.browser.post("/api/crm/prospects", { name: "Grace Assembly", contactPhone: "08031234567", consent: true });
    expect(byPhone.json.code).toBe("possible_duplicate");
    expect((await other.browser.post("/api/crm/prospects", { name: "grace chapel", cityId, confirmDuplicate: true })).status).toBe(201);
  });

  it("never adds the same offline lead twice", async () => {
    const a = await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", clientId: "phone-abc-123" });
    const b = await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel", clientId: "phone-abc-123" });
    expect(b.json.prospect.id).toBe(a.json.prospect.id);
  });

  it("keeps each FSA's leads to themselves and their City Lead", async () => {
    const lead = await addPerson("city_lead", "Kemi", "kemi@qrono.co.uk");
    const mine = await addPerson("fsa", "Bisi", "bisi@qrono.co.uk", lead.id);
    const p = await mine.browser.post("/api/crm/prospects", { name: "Mercy Land" });
    expect((await fsa.browser.get(`/api/crm/prospects/${p.json.prospect.id}`)).status).toBe(404);
    expect((await lead.browser.get(`/api/crm/prospects/${p.json.prospect.id}`)).status).toBe(200);
    expect((await boss.get("/api/crm/prospects")).json.prospects).toHaveLength(1);
  });

  it("records follow-ups and shows the ones due on the dashboard", async () => {
    const p = (await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel" })).json.prospect;
    expect((await fsa.browser.post(`/api/crm/prospects/${p.id}/activities`, { type: "follow_up", body: "Call back" })).json.fields.dueAt).toBeDefined();
    const res = await fsa.browser.post(`/api/crm/prospects/${p.id}/activities`, { type: "follow_up", body: "Call back", dueAt: new Date(Date.now() - 60_000).toISOString() });
    const followUp = res.json.activities.find((a: any) => a.type === "follow_up");
    const dash = await fsa.browser.get("/api/crm/dashboard");
    expect(dash.json.followUps).toEqual([expect.objectContaining({ body: "Call back", overdue: true, prospect: { id: p.id, name: "Grace Chapel" } })]);
    await fsa.browser.post(`/api/crm/activities/${followUp.id}/done`);
    expect((await fsa.browser.get("/api/crm/dashboard")).json.followUps).toEqual([]);
  });

  it("marks a lead lost and reopens it", async () => {
    const p = (await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel" })).json.prospect;
    const lost = await fsa.browser.post(`/api/crm/prospects/${p.id}/lost`, { reason: "Already uses another tool" });
    expect(lost.json.prospect).toMatchObject({ stage: "lost", lostReason: "Already uses another tool" });
    expect((await fsa.browser.post(`/api/crm/prospects/${p.id}/reopen`)).json.prospect.stage).toBe("lead");
  });

  describe("starting a trial for the church", () => {
    let prospectId: string;
    const trial = (body: Record<string, unknown> = {}) =>
      fsa.browser.post(`/api/crm/prospects/${prospectId}/start-trial`, {
        contactFirstName: "Ade",
        contactLastName: "Bello",
        contactEmail: "pastor@gracechapel.ng",
        consent: true,
        ...body,
      });

    beforeEach(async () => {
      prospectId = (await fsa.browser.post("/api/crm/prospects", { name: "Grace Chapel Ibadan", cityId })).json.prospect.id;
    });

    it("creates the team, credits the agent, and emails the contact a set-up link", async () => {
      const res = await trial();
      expect(res.status).toBe(201);
      expect(res.json.prospect).toMatchObject({ stage: "trial", team: { name: "Grace Chapel Ibadan", plan: "trial", waitingForContact: true } });
      const teamId = res.json.prospect.team.id;
      const team = t.sqlite.prepare("SELECT created_via, heard_about_us, city, state, agent_code_entered FROM teams WHERE id = ?").get(teamId);
      expect({ ...(team as object) }).toEqual({ created_via: "fsa", heard_about_us: "field_agent", city: "Ibadan", state: "Oyo", agent_code_entered: fsa.code });
      expect({ ...(t.sqlite.prepare("SELECT sales_user_id, method FROM attributions WHERE team_id = ?").get(teamId) as object) }).toEqual({ sales_user_id: fsa.id, method: "fsa_started" });

      // The contact chooses a password from the email, and is the team's Admin.
      const mail = lastEmailTo("pastor@gracechapel.ng");
      expect(mail.subject).toBe("Grace Chapel Ibadan is ready on Qrono");
      expect(mail.text).toContain("Tunde Okon from Qrono has set up Grace Chapel Ibadan");
      const contact = new Browser(t.env);
      const setup = await contact.post("/api/auth/setup-account", { token: tokenFromEmail(mail), password: "a brand new password" });
      expect(setup.status).toBe(200);
      const me = await contact.get("/api/auth/me");
      expect(me.json.user.emailVerified).toBe(true);
      expect(me.json.teams).toEqual([expect.objectContaining({ id: teamId, role: "approver", status: "active" })]);
      expect((await fsa.browser.get(`/api/crm/prospects/${prospectId}`)).json.prospect.team.waitingForContact).toBe(false);
      // The link only works once.
      expect((await new Browser(t.env).post("/api/auth/setup-account", { token: tokenFromEmail(mail), password: "another password!!" })).status).toBe(400);
    });

    it("adds the team to a contact who already uses Qrono", async () => {
      await qronoUser("Ade", "pastor@gracechapel.ng");
      const res = await trial();
      expect(res.json.prospect.team.waitingForContact).toBe(false);
      expect(lastEmailTo("pastor@gracechapel.ng").text).toContain("Log in with your usual Qrono account");
    });

    it("sends churches that already signed up to be claimed instead", async () => {
      const church = await qronoUser("Ade", "pastor@gracechapel.ng");
      await church.post("/api/teams", { name: "Grace Chapel", heardAboutUs: "facebook" });
      const res = await trial();
      expect(res.status).toBe(409);
      expect(res.json.code).toBe("team_exists");
    });

    it("reminds the contact once after 48 hours, and lets the agent resend the link", async () => {
      await trial();
      expect(await runCrmJobs(t.env, Date.now() + 47 * 60 * 60 * 1000)).toBe(0);
      expect(await runCrmJobs(t.env, Date.now() + 49 * 60 * 60 * 1000)).toBe(1);
      expect(await runCrmJobs(t.env, Date.now() + 50 * 60 * 60 * 1000)).toBe(0);
      expect(lastEmailTo("pastor@gracechapel.ng").subject).toBe("Reminder: choose a password for Grace Chapel Ibadan on Qrono");
      const resend = await fsa.browser.post(`/api/crm/prospects/${prospectId}/resend-setup`);
      expect(resend.json.sent).toBe(true);
      expect((await new Browser(t.env).post("/api/auth/setup-account", { token: tokenFromEmail(lastEmailTo("pastor@gracechapel.ng")), password: "a brand new password" })).status).toBe(200);
    });

    it("moves through Paid, Churned and Cancelled with the subscription, crediting revenue", async () => {
      const teamId = (await trial()).json.prospect.team.id;
      t.sqlite
        .prepare("UPDATE subscriptions SET plan_id = 'standard', billing_cycle = 'monthly', status = 'active', current_period_start = ?, current_period_end = ?, first_paid_at = ? WHERE team_id = ?")
        .run(new Date().toISOString(), new Date(Date.now() + 30 * DAY).toISOString(), new Date().toISOString(), teamId);
      t.sqlite
        .prepare("INSERT INTO payments (id, team_id, plan_id, billing_cycle, amount_kobo, provider_transaction_id, paid_at, credited_to) VALUES ('pay1', ?, 'standard', 'monthly', 1000000, '1', ?, ?)")
        .run(teamId, new Date().toISOString(), fsa.id);
      let dash = (await fsa.browser.get("/api/crm/dashboard")).json;
      expect(dash.counts).toMatchObject({ paid: 1, trial: 0 });
      expect(dash.revenue).toEqual({ monthKobo: 1000000, totalKobo: 1000000 });
      expect(dash.conversion).toEqual({ trialsStarted: 1, paid: 1, rate: 1 });

      t.sqlite.prepare("UPDATE subscriptions SET current_period_end = ? WHERE team_id = ?").run(new Date(Date.now() - 4 * DAY).toISOString(), teamId);
      expect((await fsa.browser.get(`/api/crm/prospects/${prospectId}`)).json.prospect.stage).toBe("churned");

      t.sqlite.prepare("UPDATE subscriptions SET status = 'trialing', first_paid_at = NULL, trial_ends_at = ? WHERE team_id = ?").run(new Date(Date.now() - DAY).toISOString(), teamId);
      expect((await fsa.browser.get(`/api/crm/prospects/${prospectId}`)).json.prospect.stage).toBe("cancelled");
    });

    it("shows trials ending soon on the dashboard, and team totals to leaders", async () => {
      const teamId = (await trial()).json.prospect.team.id;
      t.sqlite.prepare("UPDATE subscriptions SET trial_ends_at = ? WHERE team_id = ?").run(new Date(Date.now() + 2 * DAY).toISOString(), teamId);
      const dash = (await fsa.browser.get("/api/crm/dashboard")).json;
      expect(dash.trialsEndingSoon).toEqual([expect.objectContaining({ name: "Grace Chapel Ibadan" })]);
      expect(dash.waitingForContact).toHaveLength(1);
      expect(dash.team).toBeNull();
      const bossDash = (await boss.get("/api/crm/dashboard")).json;
      expect(bossDash.counts.trial).toBe(0);
      expect(bossDash.team.counts.trial).toBe(1);
    });
  });
});

describe("self sign-ups (PRD §12.3, §12.6)", () => {
  it("puts code sign-ups in the agent's pipeline and the rest in the unassigned pool", async () => {
    const fsa = await addPerson("fsa", "Tunde", "tunde@qrono.co.uk");
    const church = await qronoUser("Ade", "pastor@gracechapel.ng");
    await church.post("/api/teams", { name: "Grace Chapel", heardAboutUs: "field_agent", agentCode: fsa.code.toLowerCase() });
    await church.post("/api/teams", { name: "Mercy Land", heardAboutUs: "instagram" });
    const mine = (await fsa.browser.get("/api/crm/prospects")).json.prospects;
    expect(mine.map((p: any) => [p.name, p.stage, p.source])).toEqual([["Grace Chapel", "trial", "self_signup"]]);
    const all = (await boss.get("/api/crm/prospects")).json.prospects;
    expect(all.find((p: any) => p.name === "Mercy Land").owner).toBeNull();
  });
});
