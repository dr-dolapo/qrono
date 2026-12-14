-- The internal Console for Qrono staff (PRD §13), Phase 0: staff accounts with two-step
-- sign-in, their sessions and one-time links, and an audit log nobody can change.

CREATE TABLE staff_users (
  id                TEXT PRIMARY KEY,
  first_name        TEXT NOT NULL,
  last_name         TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT,
  -- Two-step sign-in (TOTP). The secret is encrypted with the Worker's CONSOLE_KEY.
  totp_secret       TEXT,
  totp_confirmed_at TEXT,
  -- The last 30-second step used, so a code can't be used twice.
  totp_last_step    INTEGER,
  -- SHA-256 hashes of the unused recovery codes, as a JSON array.
  recovery_codes    TEXT,
  -- Comma-separated: owner, support, billing, ops (PRD §13.2).
  roles             TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  last_sign_in_at   TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE staff_sessions (
  id             TEXT PRIMARY KEY,
  staff_user_id  TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash     TEXT NOT NULL UNIQUE,
  -- 'password': password checked, code still needed. 'setup': setting up the authenticator. 'full': signed in.
  stage          TEXT NOT NULL CHECK (stage IN ('password', 'setup', 'full')),
  expires_at     TEXT NOT NULL,
  last_used_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ip             TEXT,
  user_agent     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_staff_sessions_user ON staff_sessions(staff_user_id);

CREATE TABLE staff_tokens (
  id             TEXT PRIMARY KEY,
  staff_user_id  TEXT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash     TEXT NOT NULL UNIQUE,
  expires_at     TEXT NOT NULL,
  used_at        TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Every staff action and view. Rows can be added, never changed or deleted.
CREATE TABLE staff_audit_log (
  id             TEXT PRIMARY KEY,
  staff_user_id  TEXT REFERENCES staff_users(id),
  action         TEXT NOT NULL,
  subject_type   TEXT,
  subject_id     TEXT,
  reason         TEXT,
  before         TEXT,
  after          TEXT,
  ip             TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_staff_audit_created ON staff_audit_log(created_at);
CREATE INDEX idx_staff_audit_subject ON staff_audit_log(subject_type, subject_id);
CREATE INDEX idx_staff_audit_staff ON staff_audit_log(staff_user_id, created_at);

CREATE TRIGGER staff_audit_log_no_update BEFORE UPDATE ON staff_audit_log
BEGIN SELECT RAISE(ABORT, 'The staff audit log cannot be changed.'); END;
CREATE TRIGGER staff_audit_log_no_delete BEFORE DELETE ON staff_audit_log
BEGIN SELECT RAISE(ABORT, 'The staff audit log cannot be changed.'); END;

-- The first Owner: the product owner. They choose a password with "Forgot password?" on the Console.
INSERT INTO staff_users (id, first_name, last_name, email, roles)
VALUES ('stf_owner_dolapo', 'Dolapo', 'Amusan', 'dolapo@qrono.co.uk', 'owner');
