// Core mutation engine: Receive / Move / Pick.
//
// Every operation runs inside ONE MySQL transaction in this order:
//   1. INSERT the ledger row with status APPLIED  -> reserves the idempotency key.
//      The PK on transaction_id means a second concurrent copy of the same
//      transaction BLOCKS here, then gets a duplicate-key error and never
//      touches inventory — it reads the stored outcome and returns it verbatim.
//      (Ledger insert MUST come before any inventory read so that, in the
//      duplicate path, our first consistent read happens after the winner
//      committed and is guaranteed to see the stored row.)
//   2. Apply the inventory change under row locks (per-op strategy below).
//   3. If the change was rejected, flip the SAME uncommitted ledger row to
//      REJECTED + reason (never visible as APPLIED, so history stays honest).
//   4. Commit. Crash at any point = full rollback = no partial effects.
const { withTransaction } = require('../db');
const { publishInventoryChange } = require('../events');

const ER_DUP_ENTRY = 1062;
const ER_DEADLOCK = 1213;
const ER_LOCK_WAIT_TIMEOUT = 1205;

// Rejection reasons (stored in the ledger, returned to the device).
const R = {
  BIN_NOT_FOUND: 'BIN_NOT_FOUND',
  BIN_OCCUPIED_DIFFERENT_BATCH: 'BIN_OCCUPIED_DIFFERENT_BATCH',
  DEST_BIN_OCCUPIED_DIFFERENT_BATCH: 'DEST_BIN_OCCUPIED_DIFFERENT_BATCH',
  BIN_EMPTY: 'BIN_EMPTY',
  BIN_BATCH_MISMATCH: 'BIN_BATCH_MISMATCH',
  SOURCE_BIN_EMPTY: 'SOURCE_BIN_EMPTY',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  SAME_SOURCE_AND_DEST: 'SAME_SOURCE_AND_DEST',
};

function isDupEntry(err) {
  return err && err.errno === ER_DUP_ENTRY;
}
function isTransientLockErr(err) {
  return err && (err.errno === ER_DEADLOCK || err.errno === ER_LOCK_WAIT_TIMEOUT);
}

/**
 * Run one idempotent, atomic mutation.
 * @param {object} ledger  columns for the transactions row (status forced below)
 * @param {(conn) => Promise<{applied: boolean, reason?: string, bins?: Array}>} applyFn
 * @returns {{replayed: boolean, applied?: boolean, reason?: string|null,
 *            bins?: Array, ledger: object}}
 */
async function processOperation(ledger, applyFn) {
  // One retry on deadlock/lock-timeout: MySQL chose a different victim,
  // retrying is safe because the whole unit rolls back atomically.
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTransaction(async (conn) => {
        // 1. Reserve the idempotency key.
        try {
          await conn.execute(
            `INSERT INTO transactions
               (transaction_id, operation, product_id, batch_id, from_bin, to_bin,
                quantity, order_id, operator_id, client_ts, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPLIED')`,
            [
              ledger.transaction_id, ledger.operation, ledger.product_id,
              ledger.batch_id, ledger.from_bin, ledger.to_bin, ledger.quantity,
              ledger.order_id, ledger.operator_id, ledger.client_ts,
            ]
          );
        } catch (err) {
          if (isDupEntry(err)) {
            // Duplicate delivery (Wi-Fi retry, possibly concurrent): return the
            // original outcome. Inventory was already changed exactly once.
            const [rows] = await conn.execute(
              'SELECT * FROM transactions WHERE transaction_id = ?',
              [ledger.transaction_id]
            );
            if (rows.length === 0) {
              // Should not happen; treat as unexpected DB error.
              throw err;
            }
            return { replayed: true, ledger: rows[0] };
          }
          throw err;
        }

        // 2. Apply the inventory change.
        const result = await applyFn(conn);

        // 3. Rejected? Flip the still-uncommitted ledger row so the audit
        //    trail records the attempt without ever applying the change.
        if (!result.applied) {
          await conn.execute(
            `UPDATE transactions SET status = 'REJECTED', reject_reason = ?
             WHERE transaction_id = ?`,
            [result.reason, ledger.transaction_id]
          );
        }

        return {
          replayed: false,
          applied: result.applied,
          reason: result.reason || null,
          bins: result.bins || [],
          ledger: { ...ledger, status: result.applied ? 'APPLIED' : 'REJECTED' },
        };
      });
    } catch (err) {
      if (isTransientLockErr(err) && attempt === 0) continue;
      throw err;
    }
  }
}

async function binExists(conn, binId) {
  const [rows] = await conn.execute(
    'SELECT bin_id FROM bins WHERE bin_id = ?', [binId]
  );
  return rows.length > 0;
}

/** Lock both bins in ONE statement ordered by PK -> no deadlock between moves. */
async function lockBinsSorted(conn, binA, binB) {
  const [rows] = await conn.execute(
    `SELECT bin_id, product_id, batch_id, quantity
     FROM inventory WHERE bin_id IN (?, ?) ORDER BY bin_id FOR UPDATE`,
    [binA, binB]
  );
  return rows;
}

// ---------------------------------------------------------------------------
// RECEIVE
// ---------------------------------------------------------------------------
async function receive({ bin, product_id, batch_id, quantity, ...ledgerFields }) {
  const result = await processOperation(
    {
      operation: 'RECEIVE', product_id, batch_id,
      from_bin: null, to_bin: bin, quantity, ...ledgerFields,
    },
    async (conn) => {
      const [rows] = await conn.execute(
        `SELECT product_id, batch_id, quantity
         FROM inventory WHERE bin_id = ? FOR UPDATE`,
        [bin]
      );

      if (rows.length === 0) {
        if (!(await binExists(conn, bin))) {
          return { applied: false, reason: R.BIN_NOT_FOUND };
        }
        await conn.execute(
          `INSERT INTO inventory (bin_id, product_id, batch_id, quantity)
           VALUES (?, ?, ?, ?)`,
          [bin, product_id, batch_id, quantity]
        );
        return {
          applied: true,
          bins: [{ bin, product_id, batch_id, quantity, change: quantity }],
        };
      }

      // Batch isolation: occupied bin must hold the SAME product + batch.
      if (rows[0].product_id !== product_id || rows[0].batch_id !== batch_id) {
        return { applied: false, reason: R.BIN_OCCUPIED_DIFFERENT_BATCH };
      }

      const newQty = rows[0].quantity + quantity;
      await conn.execute(
        'UPDATE inventory SET quantity = ? WHERE bin_id = ?', [newQty, bin]
      );
      return {
        applied: true,
        bins: [{ bin, product_id, batch_id, quantity: newQty, change: quantity }],
      };
    }
  );
  publish(result, ledgerFields.transaction_id, 'RECEIVE');
  return result;
}

// ---------------------------------------------------------------------------
// PICK — guarded single-statement decrement (no check-then-act window).
// ---------------------------------------------------------------------------
async function pick({ bin, product_id, batch_id, quantity, ...ledgerFields }) {
  const result = await processOperation(
    {
      operation: 'PICK', product_id, batch_id,
      from_bin: bin, to_bin: null, quantity, ...ledgerFields,
    },
    async (conn) => {
      const [upd] = await conn.execute(
        `UPDATE inventory
         SET quantity = quantity - ?
         WHERE bin_id = ? AND product_id = ? AND batch_id = ? AND quantity >= ?`,
        [quantity, bin, product_id, batch_id, quantity]
      );

      if (upd.affectedRows === 0) {
        // Precise reason for the operator/audit (no stock change happened).
        const [rows] = await conn.execute(
          'SELECT product_id, batch_id, quantity FROM inventory WHERE bin_id = ?',
          [bin]
        );
        if (rows.length === 0) return { applied: false, reason: R.BIN_EMPTY };
        if (rows[0].product_id !== product_id || rows[0].batch_id !== batch_id) {
          return { applied: false, reason: R.BIN_BATCH_MISMATCH };
        }
        return {
          applied: false,
          reason: R.INSUFFICIENT_STOCK,
          available: rows[0].quantity,
        };
      }

      // Zero quantity => bin is empty => free it for a new batch.
      await conn.execute(
        'DELETE FROM inventory WHERE bin_id = ? AND quantity = 0', [bin]
      );
      const [rows] = await conn.execute(
        'SELECT quantity FROM inventory WHERE bin_id = ?', [bin]
      );
      const newQty = rows.length ? rows[0].quantity : 0;
      return {
        applied: true,
        bins: [{ bin, product_id, batch_id, quantity: newQty, emptied: newQty === 0, change: -quantity }],
      };
    }
  );
  publish(result, ledgerFields.transaction_id, 'PICK');
  return result;
}

// ---------------------------------------------------------------------------
// MOVE — debit + credit inside one transaction; bins locked in sorted order.
// ---------------------------------------------------------------------------
async function move({ from_bin, to_bin, product_id, batch_id, quantity, ...ledgerFields }) {
  const result = await processOperation(
    {
      operation: 'MOVE', product_id, batch_id,
      from_bin, to_bin, quantity, ...ledgerFields,
    },
    async (conn) => {
      if (from_bin === to_bin) {
        return { applied: false, reason: R.SAME_SOURCE_AND_DEST };
      }
      if (!(await binExists(conn, from_bin)) || !(await binExists(conn, to_bin))) {
        return { applied: false, reason: R.BIN_NOT_FOUND };
      }

      const locked = await lockBinsSorted(conn, from_bin, to_bin);
      const src = locked.find((r) => r.bin_id === from_bin);
      const dst = locked.find((r) => r.bin_id === to_bin);

      if (!src) return { applied: false, reason: R.SOURCE_BIN_EMPTY };
      if (src.product_id !== product_id || src.batch_id !== batch_id) {
        return { applied: false, reason: R.BIN_BATCH_MISMATCH };
      }
      if (src.quantity < quantity) {
        return {
          applied: false,
          reason: R.INSUFFICIENT_STOCK,
          available: src.quantity,
        };
      }
      if (dst && (dst.product_id !== product_id || dst.batch_id !== batch_id)) {
        return { applied: false, reason: R.DEST_BIN_OCCUPIED_DIFFERENT_BATCH };
      }

      // Debit source (free it at zero), credit destination.
      const srcQty = src.quantity - quantity;
      if (srcQty === 0) {
        await conn.execute('DELETE FROM inventory WHERE bin_id = ?', [from_bin]);
      } else {
        await conn.execute(
          'UPDATE inventory SET quantity = ? WHERE bin_id = ?', [srcQty, from_bin]
        );
      }

      if (dst) {
        await conn.execute(
          'UPDATE inventory SET quantity = ? WHERE bin_id = ?',
          [dst.quantity + quantity, to_bin]
        );
      } else {
        await conn.execute(
          `INSERT INTO inventory (bin_id, product_id, batch_id, quantity)
           VALUES (?, ?, ?, ?)`,
          [to_bin, product_id, batch_id, quantity]
        );
      }

      return {
        applied: true,
        bins: [
          { bin: from_bin, product_id, batch_id, quantity: srcQty, emptied: srcQty === 0, change: -quantity },
          { bin: to_bin, product_id, batch_id, quantity: (dst ? dst.quantity : 0) + quantity, change: quantity },
        ],
      };
    }
  );
  publish(result, ledgerFields.transaction_id, 'MOVE');
  return result;
}

/** Fan out post-commit change events (SSE clients get them in <1s). */
function publish(result, transactionId, operation) {
  if (result.replayed || !result.applied) return; // only real state changes push
  const route = { from_bin: result.ledger.from_bin, to_bin: result.ledger.to_bin };
  for (const b of result.bins) {
    publishInventoryChange({
      type: 'inventory_changed',
      transaction_id: transactionId,
      operation,
      bin_id: b.bin,
      product_id: b.product_id,
      batch_id: b.batch_id,
      quantity: b.quantity,
      change: b.change,
      ...route,
      server_ts: new Date().toISOString(),
    });
  }
}

module.exports = { receive, pick, move, R };
