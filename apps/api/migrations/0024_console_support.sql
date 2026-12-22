-- Console phase 3 (PRD §13.4, §13.8): support access to a team's content, and NDPA data requests.

-- A time-limited window into one team's content (agendas, comments, broadcasts) for one staff member.
CREATE TABLE support_access (
  id              TEXT PRIMARY KEY,
  staff_user_id   TEXT NOT NULL REFERENCES staff_users(id),
  team_id         TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  reason          TEXT NOT NULL,
  starts_at       TEXT NOT NULL,
  ends_at         TEXT NOT NULL,
  ended_early_at  TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_support_access_team ON support_access (team_id, ends_at);

-- A person's request to export or delete their data (NDPA). Kept after the account is deleted.
CREATE TABLE data_requests (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL CHECK (kind IN ('export', 'deletion')),
  user_id         TEXT NOT NULL REFERENCES users(id),
  email_at_request TEXT NOT NULL,
  asked_via       TEXT NOT NULL,          -- how they asked and how we know it's them
  status          TEXT NOT NULL CHECK (status IN ('waiting', 'done', 'cancelled')),
  note            TEXT,                    -- e.g. what's blocking a deletion
  created_by      TEXT NOT NULL REFERENCES staff_users(id),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_by    TEXT REFERENCES staff_users(id),
  completed_at    TEXT
);
CREATE INDEX idx_data_requests_status ON data_requests (status, created_at);

-- A new Inbox note kind: "Qrono support looked at your team".
CREATE TABLE inbox_notes_new (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  team_id    TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  event_id   TEXT REFERENCES events(id) ON DELETE CASCADE,
  task_id    TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('part_added', 'part_changed', 'part_removed', 'program_approved', 'program_returned', 'comment', 'start_due', 'message_reported', 'eve_ready', 'support_access')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  done_at    TEXT
);
INSERT INTO inbox_notes_new (id, user_id, team_id, event_id, task_id, kind, title, body, created_at, done_at)
  SELECT id, user_id, team_id, event_id, task_id, kind, title, body, created_at, done_at FROM inbox_notes;
DROP TABLE inbox_notes;
ALTER TABLE inbox_notes_new RENAME TO inbox_notes;
CREATE INDEX idx_inbox_notes_user ON inbox_notes (user_id, done_at, created_at);
