# Q1 Warehouse — Resilient Material Flow Engine

API that lets warehouse operators **Receive, Move, and Pick** stock with:

- **Idempotent retries** — the same `transaction_id` (even delivered twice concurrently,
  e.g. Wi-Fi dropped right after the save) applies its change **exactly once** and always
  returns the original, deterministic acknowledgment
- **Race-free concurrent picks** — Pick 8 + Pick 5 on a bin holding 10 units yields
  exactly **1 success and 1 clean rejection**; inventory can never go negative
- **Batch isolation** — a bin can never hold two different Product + Batch combos
- **Immutable audit ledger** — every attempt (applied *and* rejected) is recorded with
  txn id, operation, product, batch, source/destination bins, quantity, operator,
  timestamps, status and reason
- **Live supervisor view** — SSE push of every committed change in well under 1s,
  plus fast non-locking reads

Stack: Node.js + Express, MySQL 8 (Docker Compose, persistent volume), React dashboard.

## Prerequisites

- Node.js 18+
- Docker Desktop (running)

## Start everything (exact steps)

```bash
# 1. Start MySQL (persistent volume, host port 3307)
docker compose up -d

# 2. Create schema + seed data (bin A-12 = 10 units of CAP-100 / BATCH-001)
cd backend
npm install
npm run migrate
npm run seed

# 3. Start the API on http://localhost:3000
npm start
```

Dashboard (supervisor view):

```bash
# 4. Start the React dashboard on http://localhost:5173
cd ../frontend
npm install
npm run dev
```

The dashboard matches the provided mockup: dark sidebar navigation (Inventory /
Transactions / Live Updates / API Docs), stat cards, bin table with search and
status chips, a real-time updates feed, Receive/Pick/Move forms, and the full
transaction history. It subscribes to the SSE stream through the Vite dev proxy
(no CORS setup) and includes a **scanner simulator** so the correctness invariants
can be demonstrated live — e.g. try Pick 100 on A-12 to see a clean rejection, or
resubmit the same transaction to see "applied exactly once".

Health check: `GET http://localhost:3000/health` → `{"status":"ok","db":"up"}`

## Configuration

`backend/.env` (see `.env.example`): DB host/port/credentials, API port, pool size.
MySQL is exposed on host port **3307** to avoid clashing with a local MySQL.

## API

| Method | Path | Purpose | Key invariant | Target p95 |
|---|---|---|---|---|
| POST | `/inventory/receive` | Receive stock into a bin | Idempotent via `transaction_id`; rejects mixed Product+Batch in an occupied bin | < 100 ms |
| POST | `/inventory/pick` | Pick stock for production/dispatch | Idempotent; never negative; atomic single guarded `UPDATE` | < 100 ms |
| POST | `/inventory/move` | Move stock between bins | One transaction, sorted lock order; no partial debit/credit on crash | < 100 ms |
| GET | `/inventory` | All bins with current state | Non-locking MVCC read (includes empty bins) | < 50 ms |
| GET | `/inventory/{bin}` | Current bin snapshot | Non-locking MVCC read | < 50 ms |
| GET | `/transactions` | Recent transactions (all bins) + counters | Immutable history, newest first | < 100 ms |
| GET | `/transactions/{bin}` | Full audit ledger for a bin | Immutable history, both directions, rejections included | < 100 ms |
| GET | `/stream/inventory` | SSE live updates (optional `?bin=`) | Push after commit; initial snapshot on connect | < 1 s |
| GET | `/health` | Liveness + DB readiness | — | — |

Mutation responses carry a `status` field (`APPLIED` / `REJECTED`), the full ledger
row, and for retries `replayed: true` — the device always gets a deterministic ack:

```json
{ "status": "APPLIED", "replayed": true, "transaction_id": "TXN-103", ... }
```

## How the invariants are enforced

1. **Idempotency**: the ledger's `PRIMARY KEY` *is* the idempotency key. Each mutation
   inserts the ledger row first; a duplicate (even concurrently) hits a duplicate-key
   error and returns the stored outcome without touching inventory.
2. **No negative stock**: picks are one guarded statement —
   `UPDATE inventory SET quantity = quantity - ? WHERE ... AND quantity >= ?` —
   branching on `affectedRows`, so the check-then-act race is structurally impossible.
3. **Batch isolation**: one `inventory` row per bin (PK = `bin_id`) makes mixed
   batches unrepresentable; a zeroed bin deletes the row, freeing it for a new batch.
4. **Atomic moves**: source and destination locked in one sorted `SELECT ... FOR UPDATE`
   (deadlock-free), then debited/credited in a single transaction.
5. **Non-blocking reads**: dashboards use plain MVCC SELECTs, never row locks.

## Verification

```bash
cd backend

npm run test:scenario   # 27 checks: the brief's messy stream (TXN-101..105),
                        # concurrent Pick 8+5 -> 1 success/1 rejection,
                        # concurrent duplicate txn -> applied exactly once,
                        # batch isolation, stale offline picks, validation, SSE <1s

npm run bench           # load benchmark: p50/p95/p99 for mutations, reads and
                        # SSE push latency under concurrent load (~180 tps target),
                        # with automatic bench-bin cleanup
```

### Performance results

_(measured on a dev laptop — MySQL in Docker on Windows; indicative, not production hardware)_

| Metric | Target | Measured |
|---|---|---|
| Mutations p95 | < 100 ms | _pending final bench run_ |
| Reads p95 | < 50 ms | _pending final bench run_ |
| SSE push latency | < 1 s | _pending final bench run_ |

## Project layout

```
docker-compose.yml        MySQL 8 + persistent volume
backend/
  src/
    config.js             env config
    db.js                 mysql2 pool + withTransaction helper
    app.js                Express app
    server.js             entry point (+ uncaughtException/unhandledRejection logging)
    events.js             in-process pub/sub feeding the SSE stream
    services/inventoryService.js   receive/pick/move engine
    routes/               inventory (mutations), reads, stream (SSE)
    migrations/schema.sql 2 tables: inventory (PK bin), transactions (PK txn_id)
    migrations/seed.sql   hierarchy + benchmark seed (A-12 = 10 units)
    scripts/migrate.js    applies schema.sql (idempotent)
    scripts/seed.js       loads seed data
    scripts/scenario.js   27-check correctness suite
    scripts/bench.js      p50/p95/p99 load benchmark
frontend/
  src/App.jsx             dashboard (views: inventory / transactions / live / docs)
  src/components/         Sidebar, StatCards, BinTable, LiveFeed, ActionForms, HistoryTable
  src/useInventoryStream.js  shared SSE subscription hook
  src/styles.css          design tokens + shared styling
DESIGN.md ASSUMPTIONS.md DECISIONS.md PROMPTS.md   required submission artifacts
```
