-- The account number (digits only, possibly just the last ones when a source masks it), so the same bank account read by two sources can be
-- recognised when the sources name it differently and it has no transactions to compare.
ALTER TABLE source_accounts ADD COLUMN account_number TEXT;
