-- Field sales CRM, part 2 (PRD §12.5–12.7, §11.6): claims, metric snapshots, Enterprise invoices.

-- ───────────── Claims (PRD §12.5) ─────────────
-- An agent's request to be credited for a team that signed up without their code.
CREATE TABLE claims (
  id             TEXT PRIMARY KEY,
  team_id        TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  sales_user_id  TEXT NOT NULL REFERENCES sales_users(id),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by     TEXT REFERENCES sales_users(id),
  decided_at     TEXT,
  decision_note  TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Only one pending or approved claim per team, so two agents can never both claim it.
CREATE UNIQUE INDEX idx_claims_one_live ON claims(team_id) WHERE status IN ('pending', 'approved');
CREATE INDEX idx_claims_user ON claims(sales_user_id, status);

-- ───────────── Nightly figures (PRD §12.7) ─────────────
CREATE TABLE metric_snapshots (
  date                   TEXT NOT NULL,        -- YYYY-MM-DD, Lagos time
  scope                  TEXT NOT NULL CHECK (scope IN ('sales_user', 'city', 'national')),
  scope_id               TEXT NOT NULL,        -- '' for national
  counts_by_stage        TEXT NOT NULL,        -- JSON
  credited_revenue_kobo  INTEGER NOT NULL DEFAULT 0,
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (date, scope, scope_id)
);

-- ───────────── Enterprise (PRD §11.6) ─────────────
ALTER TABLE enterprise_accounts ADD COLUMN credited_to TEXT REFERENCES sales_users(id);
ALTER TABLE enterprise_accounts ADD COLUMN activated_at TEXT;

-- One yearly invoice for all campuses, paid through a Flutterwave payment link.
CREATE TABLE enterprise_invoices (
  tx_ref                 TEXT PRIMARY KEY,
  enterprise_account_id  TEXT NOT NULL REFERENCES enterprise_accounts(id) ON DELETE CASCADE,
  amount_kobo            INTEGER NOT NULL,
  campus_count           INTEGER NOT NULL,
  link                   TEXT,
  status                 TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_by             TEXT REFERENCES sales_users(id),
  created_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_enterprise_invoices_account ON enterprise_invoices(enterprise_account_id);

-- Self sign-ups whose city matches one on the CRM's list are placed in that city (for the pool).
UPDATE prospects SET city_id = (
  SELECT c.id FROM teams t JOIN cities c ON lower(c.name) = lower(t.city) WHERE t.id = prospects.team_id LIMIT 1
) WHERE city_id IS NULL AND team_id IS NOT NULL;
