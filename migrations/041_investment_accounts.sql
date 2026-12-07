-- An account the owner marked as an investment account (a broker's cash account). Kept with the other account choices.
ALTER TABLE account_prefs ADD COLUMN investment INTEGER NOT NULL DEFAULT 0;
