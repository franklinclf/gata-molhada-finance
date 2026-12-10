-- A row with ended = 1 says the budget of this target stops at its month: no limit from then on, until a later row sets one.
-- Without it an amount that repeats from an earlier month could not be taken off for the months that follow.
ALTER TABLE budgets ADD COLUMN ended INTEGER NOT NULL DEFAULT 0;
