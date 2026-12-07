-- Investment positions the owner chose to hide (stale data a source still reports, for example). Kept across syncs.
CREATE TABLE IF NOT EXISTS investment_prefs (
  source_id   TEXT NOT NULL,
  external_id TEXT NOT NULL,
  hidden      INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (source_id, external_id)
);
