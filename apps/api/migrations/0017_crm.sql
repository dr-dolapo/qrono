-- Field sales CRM, part 1 (PRD §12): sales-team logins, cities, prospects and activities.
-- Sales staff have their own accounts (sales_users, from 0016), separate from Qrono's users.

-- ───────────── Logins (PRD §12.1) ─────────────
CREATE TABLE crm_sessions (
  id              TEXT PRIMARY KEY,
  sales_user_id   TEXT NOT NULL REFERENCES sales_users(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TEXT NOT NULL,
  last_seen_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_agent      TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_crm_sessions_user ON crm_sessions(sales_user_id);

-- Links to set a password: for new accounts (7 days) and "forgot password" (1 hour).
CREATE TABLE crm_tokens (
  id              TEXT PRIMARY KEY,
  sales_user_id   TEXT NOT NULL REFERENCES sales_users(id) ON DELETE CASCADE,
  purpose         TEXT NOT NULL CHECK (purpose IN ('set_password', 'password_reset')),
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TEXT NOT NULL,
  used_at         TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_crm_tokens_user ON crm_tokens(sales_user_id, purpose);

ALTER TABLE sales_users ADD COLUMN last_login_at TEXT;

-- ───────────── Cities: one City Lead each; a City Lead can cover several ─────────────
CREATE TABLE cities (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  state         TEXT NOT NULL,
  city_lead_id  TEXT REFERENCES sales_users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (name, state)
);

-- ───────────── Prospects (PRD §12.4) ─────────────
-- A church or organisation in the pipeline. Before a Qrono team exists it is a Lead (or Lost);
-- once team_id is set, its stage follows the team's subscription (Trial, Paid, Cancelled, Churned).
CREATE TABLE prospects (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  denomination          TEXT,
  address               TEXT,
  city_id               TEXT REFERENCES cities(id) ON DELETE SET NULL,
  contact_name          TEXT,
  contact_email         TEXT COLLATE NOCASE,
  contact_phone         TEXT,
  consent_confirmed_at  TEXT,
  owner_id              TEXT REFERENCES sales_users(id),   -- NULL: in the unassigned pool
  status                TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'lost')),
  lost_reason           TEXT,
  team_id               TEXT UNIQUE REFERENCES teams(id) ON DELETE SET NULL,
  source                TEXT NOT NULL DEFAULT 'fsa' CHECK (source IN ('fsa', 'self_signup', 'enterprise')),
  -- The church contact's set-up link (FSA-started trials): when sent, and when reminded.
  setup_sent_at         TEXT,
  setup_reminded_at     TEXT,
  client_id             TEXT,      -- made on the phone when logged offline, so syncing never duplicates
  created_by            TEXT REFERENCES sales_users(id),
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (created_by, client_id)
);
CREATE INDEX idx_prospects_owner ON prospects(owner_id);
CREATE INDEX idx_prospects_city ON prospects(city_id);
CREATE INDEX idx_prospects_email ON prospects(contact_email);

CREATE TABLE activities (
  id            TEXT PRIMARY KEY,
  prospect_id   TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  author_id     TEXT REFERENCES sales_users(id),          -- NULL for things Qrono records itself
  type          TEXT NOT NULL CHECK (type IN ('visit', 'call', 'note', 'follow_up', 'system')),
  body          TEXT,
  occurred_at   TEXT NOT NULL,
  due_at        TEXT,
  completed_at  TEXT,
  client_id     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (author_id, client_id)
);
CREATE INDEX idx_activities_prospect ON activities(prospect_id, occurred_at);
CREATE INDEX idx_activities_due ON activities(due_at) WHERE type = 'follow_up' AND completed_at IS NULL;

-- Every sensitive CRM action (PRD §12.9).
CREATE TABLE crm_audit_log (
  id            TEXT PRIMARY KEY,
  actor_id      TEXT REFERENCES sales_users(id),
  action        TEXT NOT NULL,
  subject_type  TEXT NOT NULL,
  subject_id    TEXT,
  details       TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_crm_audit_subject ON crm_audit_log(subject_type, subject_id);

-- ───────────── Church contacts' set-up links (FSA-started trials) ─────────────
-- When a sales agent starts a trial, Qrono makes an account for the church's contact and
-- emails them a link to choose a password (valid 7 days).
CREATE TABLE account_setup_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_account_setup_tokens_user ON account_setup_tokens(user_id);

-- Teams credited by agent code before this migration appear in their agent's pipeline.
INSERT INTO prospects (id, name, city_id, owner_id, team_id, source, created_by)
SELECT 'p_' || a.team_id, t.name, NULL, a.sales_user_id, a.team_id, 'self_signup', NULL
  FROM attributions a JOIN teams t ON t.id = a.team_id
 WHERE NOT EXISTS (SELECT 1 FROM prospects p WHERE p.team_id = a.team_id);

-- The first Head of Sales (decided 7 Dec 2026). They set their password with "Forgot password?"
-- on crm.qrono.co.uk, then create everyone else.
INSERT INTO sales_users (id, first_name, last_name, email, role, agent_code)
VALUES ('su_founder', 'Aniete', '', 'aniete@qrono.co.uk', 'head_of_sales', 'Y6HRU6');
