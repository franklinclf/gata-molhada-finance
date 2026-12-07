-- Money a bank holds for the owner outside the available balance (automatic investments, boxes): closing balance minus available balance.
ALTER TABLE source_accounts ADD COLUMN invested_balance INTEGER;
ALTER TABLE accounts ADD COLUMN invested_balance INTEGER;
