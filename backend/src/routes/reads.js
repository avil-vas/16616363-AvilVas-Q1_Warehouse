// Read endpoints. Plain SELECTs only — InnoDB MVCC consistent reads take no
// row locks, so dashboards can never block or slow down active pickers.
const express = require('express');
const { pool } = require('../db');

const router = express.Router();

// GET /inventory/{bin} — current snapshot. Target < 50ms (PK lookup).
router.get('/inventory/:bin', async (req, res, next) => {
  try {
    const bin = req.params.bin;
    const [inv] = await pool.execute(
      `SELECT bin_id, product_id, batch_id, quantity, updated_at
       FROM inventory WHERE bin_id = ?`, [bin]
    );
    if (inv.length > 0) {
      return res.json({ ...inv[0], empty: false });
    }
    // Empty (but known) bin vs unknown bin.
    const [bins] = await pool.execute(
      'SELECT bin_id, zone, warehouse, plant FROM bins WHERE bin_id = ?', [bin]
    );
    if (bins.length === 0) {
      return res.status(404).json({ error: 'BIN_NOT_FOUND' });
    }
    res.json({
      bin_id: bin, product_id: null, batch_id: null,
      quantity: 0, empty: true, zone: bins[0].zone,
      warehouse: bins[0].warehouse, plant: bins[0].plant,
    });
  } catch (e) { next(e); }
});

// GET /transactions/{bin} — immutable audit ledger, chronological.
// Covers everything touching the bin: as source, as destination, or rejection.
router.get('/transactions/:bin', async (req, res, next) => {
  try {
    const bin = req.params.bin;
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
    const [rows] = await pool.execute(
      `SELECT transaction_id, operation, product_id, batch_id, from_bin, to_bin,
              quantity, order_id, operator_id, client_ts, status, reject_reason,
              server_ts
       FROM transactions
       WHERE from_bin = ? OR to_bin = ?
       ORDER BY server_ts ASC, transaction_id ASC
       LIMIT ${limit}`,
      [bin, bin]
    );
    res.json({ bin, count: rows.length, transactions: rows });
  } catch (e) { next(e); }
});

module.exports = router;
