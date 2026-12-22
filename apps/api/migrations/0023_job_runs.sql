-- When each background job last ran, and how it went, for the Console's Operations page (PRD §13.5).
CREATE TABLE job_runs (
  name              TEXT PRIMARY KEY,
  last_started_at   TEXT,
  last_finished_at  TEXT,
  last_ok           INTEGER,
  last_error        TEXT,
  last_result       TEXT
);
