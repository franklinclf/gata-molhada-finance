-- What a source says the owner holds in an investment, one row per position. The source's own id and status are kept: a position
-- that was sold stays listed by the source with status TOTAL_WITHDRAWAL and no balance. Amounts are in cents, days are YYYY-MM-DD.
CREATE TABLE source_investments (
  source_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  external_item_id TEXT,
  institution TEXT NOT NULL,
  type TEXT NOT NULL,
  subtype TEXT,
  name TEXT NOT NULL,
  code TEXT,
  balance INTEGER NOT NULL,
  amount_original INTEGER,
  quantity REAL,
  purchase_date TEXT,
  due_date TEXT,
  reference_date TEXT,
  status TEXT,
  rate_type TEXT,
  rate REAL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (source_id, external_id)
);
