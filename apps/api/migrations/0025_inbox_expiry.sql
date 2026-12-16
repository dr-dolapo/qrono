-- Inbox notes that go out of date (PRD §8.x): when a note's moment passes (its event has started,
-- or ended, or the program was sent again), it moves to Archived as "expired".
CREATE TABLE inbox_archive_new (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,
  team_id     TEXT REFERENCES teams(id) ON DELETE CASCADE,
  event_id    TEXT REFERENCES events(id) ON DELETE SET NULL,
  outcome     TEXT NOT NULL CHECK (outcome IN (
                'approved', 'confirmed', 'declined_part', 'let_in', 'declined_join',
                'joined_team', 'declined_invite', 'opened', 'dismissed', 'expired')),
  title       TEXT NOT NULL,
  detail      TEXT,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
INSERT INTO inbox_archive_new SELECT user_id, key, team_id, event_id, outcome, title, detail, created_at FROM inbox_archive;
DROP TABLE inbox_archive;
ALTER TABLE inbox_archive_new RENAME TO inbox_archive;
CREATE INDEX idx_inbox_archive_user_time ON inbox_archive(user_id, created_at);
