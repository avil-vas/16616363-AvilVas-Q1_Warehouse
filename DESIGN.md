# DESIGN — Resilient Warehouse Material Flow Engine

## 1. Scope

A 90-minute vertical slice: three mutation endpoints (Receive / Move / Pick), two read
endpoints (bin snapshot, bin ledger), one real-time push endpoint (SSE). No auth, no
production UI, no full WMS — per the brief. React is used only for a minimal supervisor
dashboard to demonstrate the <1s live updates.

## 2. Architecture

```
React dashboard ──SSE──┐
                       │
Handheld clients ──► Express API (Node.js) ──► MySQL 8 (InnoDB, docker-compose volume)
                       │
                       └── in-process pub/sub ──► SSE stream (bin → qty changes)
```

Single Node process, MySQL does the concurrency work. No ORM — raw parameterised SQL via
`mysql2/promise` connection pool so every statement is explicit and reviewable.

## 3. Data Model (2 tables)

### `inventory` — one row per bin (PK = `bin_id`)
- Columns: `bin_id, product_id, batch_id, quantity` (+ `CHECK (quantity >= 0)` in SQL).
- **Enforces the batch-isolation rule at the schema level**: because a bin has exactly one
  row, a bin can never hold two different Product+Batch combos.
- Row deleted when quantity reaches 0 → bin becomes free for a new batch.

### `transactions` — immutable ledger (PK = `transaction_id`)
- Columns: `transaction_id, operation, product_id, batch_id, from_bin, to_bin, quantity,
  order_id, operator_id, client_ts, status, reject_reason, server_ts`.
- **`transaction_id` is the PRIMARY KEY = the idempotency key.** The database itself
  rejects a second insert of the same transaction, so the guarantee does not depend on
  application-level checks (which race).
- Every attempt is recorded, success *and* rejection — history is never overwritten.

## 4. Concurrency Strategy (the core of the problem)

### 4.1 Idempotency — "commit-then-respond, ledger first"
1. `INSERT INTO transactions (...)` with status `APPLIED` (optimistic).
2. If duplicate-key error → the transaction was already processed: `SELECT` the stored
   row and **return its original outcome verbatim** (deterministic ack, stock touched
   exactly once). This works for sequential retries *and* two concurrent copies of the
   same transaction_id — the second insert blocks on the PK, then fails, then reads.
3. Only after the ledger insert commits do we touch `inventory`, in the same DB
   transaction. Crash between the two = rolled back together.

### 4.2 Pick — atomic single-statement decrement (no check-then-act)
```sql
UPDATE inventory
SET quantity = quantity - ?
WHERE bin_id = ? AND product_id = ? AND batch_id = ? AND quantity >= ?
```
- `affectedRows === 1` → success; `0` → insufficient stock / wrong bin content → clean
  rejection. The row lock taken by the UPDATE serialises concurrent picks on the same
  bin; the `quantity >= ?` predicate makes the race impossible to lose.

### 4.3 Receive — lock bin row, then credit
`SELECT ... FOR UPDATE` on the bin's inventory row; reject if occupied by a different
Product+Batch; otherwise `UPDATE quantity = quantity + ?` (or `INSERT` if bin empty).

### 4.4 Move — one transaction, locks acquired in sorted bin order
Lock source then destination (sorted by bin_id to avoid deadlocks between opposing
moves), debit source, credit destination, all inside one DB transaction → no partial
debit/credit on crash.

### 4.5 Offline stale picks
If an offline operator's queued pick finds insufficient stock, it is **rejected cleanly**
but still written to the ledger with status `REJECTED` + reason. Physical reality wins
over the stale intent; the movement attempt is still auditable (see ASSUMPTIONS.md).

## 5. Reads & Real-Time

- `GET /inventory` — every bin with its current state (dashboard table; LEFT JOIN so
  empty bins appear). Non-locking MVCC read.
- `GET /inventory/{bin}` — plain SELECT by PK. InnoDB MVCC makes this a non-locking
  read; dashboards can never block or slow down pickers.
- `GET /transactions` — recent transactions across all bins + applied/total counters
  for the dashboard stat cards.
- `GET /transactions/{bin}` — indexed query over the ledger (both directions).
- `GET /stream/inventory` — SSE. After each successful mutation commits, the handler
  publishes `{bin, product, batch, quantity, change}` (the `change` field carries the
  transaction's delta, distinct from the resulting bin quantity) to an in-process
  EventEmitter; connected supervisor dashboards receive it in well under 1s.
  (Single process for the slice; Redis pub/sub would be the scale-out path — noted
  in DECISIONS.md.)

## 6. Performance

Pool of MySQL connections, every write is 1–2 statements on an indexed row, so 100–200
tps is comfortably within reach of a local MySQL. Correctness invariants never depend on
application-level timing.
