-- Pricing & billing (PRD §11) and the parts of the field sales CRM (PRD §12) that sign-up needs:
-- agent codes and attribution. Money is whole kobo (₦1 = 100 kobo).

-- ───────────── Sign-up answers on the team (PRD §10.1) ─────────────
ALTER TABLE teams ADD COLUMN organisation_type TEXT CHECK (organisation_type IN ('church', 'company', 'other'));
ALTER TABLE teams ADD COLUMN city TEXT;
ALTER TABLE teams ADD COLUMN state TEXT;
ALTER TABLE teams ADD COLUMN heard_about_us TEXT
  CHECK (heard_about_us IN ('field_agent', 'facebook', 'instagram', 'whatsapp', 'friend_or_church', 'event', 'other'));
ALTER TABLE teams ADD COLUMN heard_about_us_detail TEXT;
-- What was typed in the agent-code box, kept even if it matched nobody, so a sales agent can be credited later.
ALTER TABLE teams ADD COLUMN agent_code_entered TEXT;
ALTER TABLE teams ADD COLUMN created_via TEXT NOT NULL DEFAULT 'self_signup' CHECK (created_via IN ('self_signup', 'fsa', 'enterprise'));

-- ───────────── Plans (PRD §11.1) ─────────────
-- Prices live here, not in code. Flutterwave payment plans are created on first use and their IDs kept here.
CREATE TABLE plans (
  id                   TEXT PRIMARY KEY CHECK (id IN ('trial', 'starter', 'standard', 'enterprise')),
  name                 TEXT NOT NULL,
  user_limit           INTEGER NOT NULL,
  monthly_price_kobo   INTEGER,
  annual_price_kobo    INTEGER,
  flw_plan_id_monthly  TEXT,
  flw_plan_id_annual   TEXT,
  sort_order           INTEGER NOT NULL,
  active               INTEGER NOT NULL DEFAULT 1,
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO plans (id, name, user_limit, monthly_price_kobo, annual_price_kobo, sort_order) VALUES
  ('trial',      'Free trial', 12, NULL,     NULL,      0),
  ('starter',    'Starter',     4, 450000,   4985000,   1),
  ('standard',   'Standard',   12, 1000000,  11040000,  2),
  ('enterprise', 'Enterprise', 20, NULL,     10140000,  3);  -- per campus, yearly only

-- ───────────── Enterprise (PRD §11.6) — set up by the Head of Sales ─────────────
CREATE TABLE enterprise_accounts (
  id                  TEXT PRIMARY KEY,
  name                TEXT NOT NULL,
  contact_name        TEXT NOT NULL,
  contact_email       TEXT NOT NULL COLLATE NOCASE,
  contact_phone       TEXT,
  campus_count        INTEGER NOT NULL CHECK (campus_count >= 20),
  annual_amount_kobo  INTEGER NOT NULL,
  status              TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'active', 'lapsed')),
  renews_at           TEXT,
  created_by          TEXT,           -- the Head of Sales (sales_users.id)
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Enterprise campuses are ordinary teams linked to their account.
ALTER TABLE teams ADD COLUMN enterprise_account_id TEXT REFERENCES enterprise_accounts(id) ON DELETE SET NULL;

-- ───────────── Subscriptions (PRD §11.2–11.3): one per team ─────────────
-- status is what was last saved; the API works out "past due" and "read-only" from the dates,
-- so a team never keeps access because a background job ran late.
CREATE TABLE subscriptions (
  id                     TEXT PRIMARY KEY,
  team_id                TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  plan_id                TEXT NOT NULL REFERENCES plans(id),
  billing_cycle          TEXT CHECK (billing_cycle IN ('monthly', 'annual')),
  status                 TEXT NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing', 'active', 'read_only')),
  trial_ends_at          TEXT NOT NULL,
  trial_extended_by      TEXT,
  trial_extended_at      TEXT,
  current_period_start   TEXT,
  current_period_end     TEXT,
  cancel_at_period_end   INTEGER NOT NULL DEFAULT 0,
  pending_plan_id        TEXT REFERENCES plans(id),
  pending_billing_cycle  TEXT CHECK (pending_billing_cycle IN ('monthly', 'annual')),
  payment_method         TEXT CHECK (payment_method IN ('card_auto', 'pay_link')),
  flw_customer_email     TEXT COLLATE NOCASE,
  flw_subscription_id    TEXT,
  first_paid_at          TEXT,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_subscriptions_trial_end ON subscriptions(trial_ends_at) WHERE status = 'trialing';
CREATE INDEX idx_subscriptions_period_end ON subscriptions(current_period_end) WHERE status = 'active';

-- Every team that exists when billing launches starts a fresh 7-day trial now (decided 7 Dec 2026).
INSERT INTO subscriptions (id, team_id, plan_id, status, trial_ends_at)
SELECT 'sub_' || t.id, t.id, 'trial', 'trialing', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+7 days')
  FROM teams t;

-- A checkout started on the Billing page. tx_ref is our reference, sent to Flutterwave.
CREATE TABLE billing_checkouts (
  tx_ref          TEXT PRIMARY KEY,
  team_id         TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  plan_id         TEXT NOT NULL REFERENCES plans(id),
  billing_cycle   TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  payment_method  TEXT NOT NULL CHECK (payment_method IN ('card_auto', 'pay_link')),
  kind            TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'upgrade')),
  amount_kobo     INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_billing_checkouts_team ON billing_checkouts(team_id);

-- ───────────── Sales team and attribution (PRD §12) — only what sign-up needs for now ─────────────
CREATE TABLE sales_users (
  id             TEXT PRIMARY KEY,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone          TEXT,
  password_hash  TEXT,
  role           TEXT NOT NULL CHECK (role IN ('fsa', 'city_lead', 'head_of_sales')),
  reports_to_id  TEXT REFERENCES sales_users(id),
  -- 6 characters from ADFHJKMNPRTUVWXY4679, stored in capitals (PRD §12.2).
  agent_code     TEXT NOT NULL UNIQUE CHECK (length(agent_code) = 6),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  created_by     TEXT REFERENCES sales_users(id),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Codes are never reused, even after one is replaced (PRD §12.2).
CREATE TABLE retired_agent_codes (
  agent_code  TEXT PRIMARY KEY,
  retired_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- At most one sales agent is credited per team (PRD §12.3).
CREATE TABLE attributions (
  id               TEXT PRIMARY KEY,
  team_id          TEXT NOT NULL UNIQUE REFERENCES teams(id) ON DELETE CASCADE,
  sales_user_id    TEXT NOT NULL REFERENCES sales_users(id),
  method           TEXT NOT NULL CHECK (method IN ('fsa_started', 'code', 'claim', 'enterprise')),
  agent_code_used  TEXT,
  attributed_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  window_ends_at   TEXT              -- first payment + 12 months
);
CREATE INDEX idx_attributions_sales_user ON attributions(sales_user_id);

-- ───────────── Payments (PRD §11.7) ─────────────
-- Kept when a team is deleted, so revenue history stays complete.
CREATE TABLE payments (
  id                     TEXT PRIMARY KEY,
  team_id                TEXT REFERENCES teams(id) ON DELETE SET NULL,
  enterprise_account_id  TEXT REFERENCES enterprise_accounts(id) ON DELETE SET NULL,
  plan_id                TEXT NOT NULL REFERENCES plans(id),
  billing_cycle          TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  amount_kobo            INTEGER NOT NULL,
  currency               TEXT NOT NULL DEFAULT 'NGN',
  tx_ref                 TEXT,
  flw_transaction_id     TEXT NOT NULL UNIQUE,
  status                 TEXT NOT NULL DEFAULT 'succeeded' CHECK (status IN ('succeeded', 'refunded')),
  paid_at                TEXT NOT NULL,
  -- The sales agent this payment counts for, if it fell inside their 12-month window.
  credited_to            TEXT REFERENCES sales_users(id),
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_payments_team ON payments(team_id);
CREATE INDEX idx_payments_credited_to ON payments(credited_to, paid_at);

-- Every webhook Flutterwave sends, for audit, and so none is handled twice.
CREATE TABLE flutterwave_events (
  id            TEXT PRIMARY KEY,
  event_type    TEXT NOT NULL,
  reference     TEXT,
  payload       TEXT NOT NULL,
  outcome       TEXT,
  received_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  processed_at  TEXT
);
CREATE INDEX idx_flutterwave_events_reference ON flutterwave_events(reference);

-- Billing emails already sent (trial reminders, renewal notices), so each goes once.
CREATE TABLE billing_notices (
  subscription_id  TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL,
  period_key       TEXT NOT NULL,   -- the trial end or period end it was about
  sent_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (subscription_id, kind, period_key)
);
