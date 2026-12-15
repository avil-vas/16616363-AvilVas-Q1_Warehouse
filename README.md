# Resilient Warehouse Material Flow Engine

API that lets warehouse operators **Receive, Move, and Pick** stock with:
idempotent retries (flaky Wi-Fi), race-free concurrent picks (never negative),
batch isolation per bin, an immutable audit ledger, and <1s live inventory
updates for supervisors (SSE). Stack: Node.js + Express, MySQL 8 (Docker),
React dashboard (Phase 4).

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

Dashboard (optional, supervisor view):

```bash
# 4. Start the React dashboard on http://localhost:5173
cd ../frontend
npm install
npm run dev
```

The dashboard subscribes to the SSE stream (via the Vite dev proxy, so no CORS
setup), shows live bin counts, and includes a scanner simulator that fires
receive/pick/move against the API so the invariants can be demonstrated live.

Health check: `GET http://localhost:3000/health` → `{"status":"ok","db":"up"}`

## Configuration
`backend/.env` (see `.env.example`): DB host/port/credentials, API port.
MySQL is exposed on host port **3307** to avoid clashing with a local MySQL.

## Endpoints (implemented in Phase 2+)
| Method | Path | Purpose |
|---|---|---|
| POST | `/inventory/receive` | Receive stock into a bin (idempotent, batch-rule enforced) |
| POST | `/inventory/pick` | Pick stock (atomic, never negative) |
| POST | `/inventory/move` | Move stock between bins (single atomic transaction) |
| GET | `/inventory` | All bins with current state (dashboard table) |
| GET | `/inventory/{bin}` | Current bin snapshot (<50ms, non-locking) |
| GET | `/transactions` | Recent transactions (all bins) + counters |
| GET | `/transactions/{bin}` | Immutable ledger for a bin |
| GET | `/stream/inventory` | SSE live inventory updates (<1s), optional `?bin=` filter |

## Project layout
```
docker-compose.yml        MySQL 8 + persistent volume
backend/
  src/
    config.js             env config
    db.js                 mysql2 pool + withTransaction helper
    app.js                Express app
    server.js             entry point
    events.js             in-process pub/sub feeding the SSE stream
    services/inventoryService.js   receive/pick/move engine
    routes/               inventory (mutations), reads, stream (SSE)
    migrations/schema.sql 2 tables: inventory (PK bin), transactions (PK txn_id)
    migrations/seed.sql   hierarchy + benchmark seed
    scripts/              migrate / seed / scenario runners
frontend/
  src/App.jsx             live supervisor dashboard (SSE + scanner simulator)
DESIGN.md ASSUMPTIONS.md DECISIONS.md PROMPTS.md   required submission artifacts
```

## Quick scenario (after Phase 2)
`npm run test:scenario` replays the brief's messy stream (TXN-101…105) and the
concurrency + duplicate-retry checks.
