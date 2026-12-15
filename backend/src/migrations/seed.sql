-- Seed data: warehouse hierarchy + the bins used by the brief's scenarios.
-- Bin A-12 is preloaded with 10 units so the concurrency benchmark
-- (Pick 8 + Pick 5 -> exactly 1 success / 1 rejection) can run immediately.
USE warehouse;

INSERT INTO bins (bin_id, zone) VALUES
  ('A-12', 'A'),
  ('B-05', 'B'),
  ('C-01', 'C'),
  ('C-02', 'C')
ON DUPLICATE KEY UPDATE zone = VALUES(zone);

-- 10 units of CAP-100 / BATCH-001 in A-12 (benchmark state).
-- Note: this seed inserts via a synthetic RECEIVE transaction so the ledger
-- starts consistent with inventory. Re-running replaces the ledger and stock.
TRUNCATE TABLE transactions;
DELETE FROM inventory;

INSERT INTO transactions
  (transaction_id, operation, product_id, batch_id, from_bin, to_bin,
   quantity, order_id, operator_id, client_ts, status)
VALUES
  ('SEED-001', 'RECEIVE', 'CAP-100', 'BATCH-001', NULL, 'A-12',
   10, NULL, 'SEED', NULL, 'APPLIED');

INSERT INTO inventory (bin_id, product_id, batch_id, quantity) VALUES
  ('A-12', 'CAP-100', 'BATCH-001', 10);
