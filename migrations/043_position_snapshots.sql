-- What each position was worth on the days the app read it. The sources give only today's value, so this is the only way to know
-- how an investment moved over time. One row per day and position; a later read the same day replaces it.
CREATE TABLE position_snapshots (
  day TEXT NOT NULL,
  source_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  institution TEXT NOT NULL,
  balance INTEGER NOT NULL,
  amount_original INTEGER,
  quantity REAL,
  PRIMARY KEY (day, source_id, external_id)
);
