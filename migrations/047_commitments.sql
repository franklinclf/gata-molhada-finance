-- One-off future payments and receipts the owner typed in (a bill, an automatic debit), expected on a day for an amount.
-- A real transaction that matches one makes it fulfilled; that is worked out when it is read, so nothing here points at a transaction.
CREATE TABLE commitments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  day         TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  direction   TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  description TEXT NOT NULL,
  category    TEXT,
  account_id  TEXT,
  match_text  TEXT,
  cancelled   INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX commitments_day ON commitments (day);
