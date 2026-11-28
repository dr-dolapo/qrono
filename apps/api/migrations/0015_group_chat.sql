-- Event messages become a group chat: anyone on the team can post; senders and Admins can
-- remove a message; anyone can report a message or block a person (hides their messages for them).
ALTER TABLE broadcasts ADD COLUMN deleted_at TEXT;
ALTER TABLE broadcasts ADD COLUMN deleted_by TEXT;

CREATE TABLE message_reports (
  id           TEXT PRIMARY KEY,
  broadcast_id TEXT NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,
  reported_by  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_message_reports_broadcast ON message_reports(broadcast_id);

CREATE TABLE user_blocks (
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, blocked_user_id)
);
