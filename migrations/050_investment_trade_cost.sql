-- What a position cost, worked out from its purchases and sales (the average price of what is still held), for positions the source gives no cost for.
ALTER TABLE source_investments ADD COLUMN trade_cost INTEGER;
