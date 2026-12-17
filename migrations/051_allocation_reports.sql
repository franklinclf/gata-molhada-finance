-- The adviser's portfolio analyses the owner uploaded, as the figures read from the PDF. The file itself and the client's name are not kept.
CREATE TABLE allocation_reports (
  id               TEXT PRIMARY KEY,
  imported_at      TEXT NOT NULL,
  report_month     TEXT,
  base_day         TEXT,
  profile          TEXT,
  wealth           INTEGER,
  data             TEXT NOT NULL,
  applied_at       TEXT,
  applied_sections TEXT
);
CREATE INDEX idx_allocation_reports_imported ON allocation_reports (imported_at DESC);
