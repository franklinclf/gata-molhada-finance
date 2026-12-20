-- The daily snapshot of the positions also keeps the security code and the day the source's figures are from, so that what a security
-- cost can be worked out from its history even after the source or the position id changed, and a change in quantity can be placed in
-- the trading days it happened.
ALTER TABLE position_snapshots ADD COLUMN code TEXT;
ALTER TABLE position_snapshots ADD COLUMN reference_date TEXT;
UPDATE position_snapshots SET code = (
  SELECT s.code FROM source_investments s WHERE s.source_id = position_snapshots.source_id AND s.external_id = position_snapshots.external_id
);
