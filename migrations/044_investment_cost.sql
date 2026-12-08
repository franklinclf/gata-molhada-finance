-- What the owner paid for a position whose source gives no cost (stocks and funds at some brokers): the total in cents.
ALTER TABLE investment_prefs ADD COLUMN manual_cost INTEGER;
