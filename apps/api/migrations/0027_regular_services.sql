-- Regular services: what a team holds again and again (Sunday at 7, 9 and 11; Wednesday at 6;
-- the first Friday of the month). New event offers the next one first.
CREATE TABLE regular_services (
  id           TEXT PRIMARY KEY,
  team_id      TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Sunday
  frequency    TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('weekly', 'fortnightly', 'monthly')),
  month_week   INTEGER CHECK (month_week IN (1, 2, 3, 4, -1)),       -- monthly: which one in the month; -1 = the last
  anchor_date  TEXT,                                                -- fortnightly: a date (YYYY-MM-DD) it falls on
  times        TEXT NOT NULL,                                       -- JSON, e.g. ["07:00","09:00","11:00"]
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_regular_services_team ON regular_services(team_id, sort_order);

-- Which regular service an event was planned from.
ALTER TABLE events ADD COLUMN regular_service_id TEXT REFERENCES regular_services(id) ON DELETE SET NULL;
-- Services on the same day planned as one program (7, 9 and 11 o'clock): each is its own event,
-- sharing this id.
ALTER TABLE events ADD COLUMN service_group_id TEXT;
CREATE INDEX idx_events_service_group ON events(service_group_id);

-- The same part across a group's services shares a link_key. own_fields lists what one service
-- changed for itself (JSON: "title", "description", "duration", "who"); changes for all services
-- leave those alone.
ALTER TABLE tasks ADD COLUMN link_key TEXT;
ALTER TABLE tasks ADD COLUMN own_fields TEXT;
