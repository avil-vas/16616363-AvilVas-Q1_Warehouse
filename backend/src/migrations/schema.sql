-- Schema: warehouse material flow engine
-- Executed by `npm run migrate` (idempotent: safe to re-run).

CREATE DATABASE IF NOT EXISTS warehouse
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

USE warehouse;

-- Warehouse hierarchy: Plant -> Warehouse -> Zone -> Bin.
-- The API addresses bins directly (as the sample stream does); this table carries
-- the hierarchy for reference and future scoping.
CREATE TABLE IF NOT EXISTS bins (
  bin_id      VARCHAR(16)  NOT NULL,
  zone        VARCHAR(32)  NOT NULL,
  warehouse   VARCHAR(64)  NOT NULL DEFAULT 'WH-1',
  plant       VARCHAR(64)  NOT NULL DEFAULT 'PLANT-1',
  PRIMARY KEY (bin_id)
) ENGINE=InnoDB;

-- Current stock snapshot. ONE row per bin (PK bin_id):
--  - a bin can never hold two different Product+Batch combos  (batch isolation)
--  - single-row UPDATE gives an atomic, race-free pick (see DESIGN.md 4.2)
-- Row is deleted when quantity hits 0, freeing the bin for a new batch.
CREATE TABLE IF NOT EXISTS inventory (
  bin_id     VARCHAR(16) NOT NULL,
  product_id VARCHAR(32) NOT NULL,
  batch_id   VARCHAR(32) NOT NULL,
  quantity   INT         NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                       ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (bin_id),
  CONSTRAINT chk_qty_nonnegative CHECK (quantity >= 0),
  CONSTRAINT fk_inventory_bin FOREIGN KEY (bin_id) REFERENCES bins (bin_id)
) ENGINE=InnoDB;

-- Immutable transaction ledger. PK = transaction_id = the idempotency key:
-- the database itself rejects a second insert of the same transaction, so the
-- at-most-once guarantee does not depend on racy application-level checks.
-- Every attempt is recorded: APPLIED and REJECTED. Rows are never updated/deleted.
CREATE TABLE IF NOT EXISTS transactions (
  transaction_id VARCHAR(64)  NOT NULL,
  operation      ENUM('RECEIVE','MOVE','PICK') NOT NULL,
  product_id     VARCHAR(32)  NOT NULL,
  batch_id       VARCHAR(32)  NOT NULL,
  from_bin       VARCHAR(16)  NULL,
  to_bin         VARCHAR(16)  NULL,
  quantity       INT          NOT NULL,
  order_id       VARCHAR(32)  NULL,
  operator_id    VARCHAR(16)  NOT NULL,
  client_ts      TIMESTAMP(3) NULL,
  status         ENUM('APPLIED','REJECTED') NOT NULL,
  reject_reason  VARCHAR(255) NULL,
  server_ts      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (transaction_id),
  INDEX idx_txn_from_bin (from_bin, server_ts),
  INDEX idx_txn_to_bin   (to_bin, server_ts)
) ENGINE=InnoDB;
