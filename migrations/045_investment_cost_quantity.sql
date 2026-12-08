-- The quantity the position had when the owner typed its cost, so a later purchase (a different quantity) can be noticed and asked about.
ALTER TABLE investment_prefs ADD COLUMN manual_quantity REAL;
