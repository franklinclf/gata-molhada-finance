-- The connections the app reads, kept in the database so they can change without a restart.
-- A Pluggy item or an AUVP item (an institution at AUVP) is one row; the label is the institution name the owner uses.
CREATE TABLE connections (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id  TEXT NOT NULL CHECK (source_id IN ('pluggy', 'auvp')),
  item_id    TEXT NOT NULL,
  label      TEXT NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source_id, item_id)
);
