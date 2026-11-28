-- Events no longer start by themselves. When the start time passes, Admins and Planners get one reminder.
ALTER TABLE events ADD COLUMN start_reminded_at TEXT;
-- The start before any delay, to show "Delayed 10 min" and the planned times.
ALTER TABLE events ADD COLUMN delayed_from TEXT;
