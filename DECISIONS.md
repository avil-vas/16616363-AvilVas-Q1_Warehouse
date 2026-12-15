# DECISIONS

## Summary
- **What works:** Receive / Move / Pick with ledger-first idempotency (sequential and
  concurrent duplicate retries), race-free concurrent picks (never negative), batch
  isolation per bin, immutable ledger including rejections, bin snapshot + global/ledger
  reads, SSE live push (<1s measured ~10-50ms), seed data, replay + concurrency scenario
  suite (27 checks, all passing), load benchmark with p95 measurement, supervisor
  dashboard matching the mockup with a scanner simulator.
- **What partly works:** Performance numbers are from a single dev laptop (MySQL in
  Docker on Windows) — indicative, not production hardware. SSE fan-out is in-process
  only (single API replica). The dashboard is a demo surface, not a production UI.
- **What I did not do:** auth/roles, production UI hardening, multi-replica scale-out
  (Redis pub/sub), API Docker image, a physical-count workflow to reconcile stale
  offline picks beyond clean rejection, packet-level stock splits inside a bin.

## ADR-1: Idempotency via PRIMARY KEY on transaction_id
- **Decision:** The ledger's primary key *is* the idempotency key. Insert first, catch
  duplicate-key, return the stored outcome.
- **Alternatives:** Separate `idempotency_keys` table; in-memory Map (lost on restart,
  breaks with multiple processes); advisory locks.
- **Why:** The DB enforces it under true concurrency with zero extra infrastructure; the
  ledger row also *carries* the original outcome, which is exactly what a retry must
  receive (deterministic ack).
- **Revisit if:** transaction_id generation ever moves server-side.

## ADR-2: One inventory row per bin
- **Decision:** PK `bin_id` on `inventory`, one row holds product/batch/quantity.
- **Alternatives:** Packet rows with `UNIQUE(bin_id, product_id, batch_id)` + separate
  occupancy marker; triggers to enforce single-batch.
- **Why:** Schema-level guarantee of batch isolation, single-row UPDATE gives the
  atomic pick with one statement, trivially fast reads.
- **Revisit if:** bins must hold multiple distinct batches (rule change).

## ADR-3: Pick as a single guarded UPDATE
- **Decision:** `UPDATE ... SET quantity = quantity - ? WHERE ... AND quantity >= ?`,
  branch on `affectedRows`.
- **Alternatives:** `SELECT FOR UPDATE` then check then update (two round-trips, wider
  lock window); optimistic version column (retries under contention).
- **Why:** One statement = one atomic unit; row lock held for microseconds; the race
  between check and act is structurally eliminated.
- **Revisit if:** picks ever need multi-bin atomicity (would need sorted lock order).

## ADR-4: SSE + in-process EventEmitter for live updates
- **Decision:** Publish post-commit change events to an EventEmitter; `/stream/inventory`
  fans out to SSE clients.
- **Alternatives:** WebSocket (heavier, needs UI lib anyway); polling (can't meet <1s
  reliably); Redis pub/sub (extra infra for a single-process slice).
- **Why:** Simplest path to <1s push; SSE auto-reconnects — good on flaky Wi-Fi networks
  for the supervisor's wired connection too.
- **Revisit if:** multiple API replicas (then Redis pub/sub).

## ADR-5: Zero quantity deletes the row
- **Decision:** When a pick/move empties a bin, the inventory row is deleted.
- **Alternatives:** Keep zero rows, require explicit "bin empty" event.
- **Why:** Lets the bin immediately accept a different batch (batch rule) with no extra
  state machine.
- **Revisit if:** zero-qty bins must remain "reserved" for returns/recounts.

## ADR-6: Docker Compose only for MySQL
- **Decision:** MySQL in compose with a named volume; Node runs natively.
- **Why:** Brief allows any local persistent setup; keeps dev loop fast.

## Where the AI was wrong and how I caught it
1. **Move endpoint rejected by its own validation.** The AI's first version of the route
   validator defaulted `needsBin = true`, so `POST /inventory/move` (which uses
   `from_bin`/`to_bin`, not `bin`) failed with "bin is required" — the sample-stream
   scenario TXN-102 failed while every concurrency check passed.
   **Caught by** the scenario script (`npm run test:scenario`) before any manual
   testing; fixed by defaulting `needsBin = false`.
2. **Stale server process masked the fix.** After the fix the scenario still failed
   identically because the API was still running the pre-fix code in the background.
   **Caught by** noticing results were byte-identical across runs; resolved by
   restarting the server (and switching to `npm run dev` / `node --watch` while
   iterating).
3. **Inline verification script broke under PowerShell.** The AI tried to verify the
   dashboard with a `node -e "..."` one-liner containing JS double quotes; PowerShell
   mangling produced `id=" root\"` and a SyntaxError.
   **Caught by** the immediate SyntaxError pointing at mangled quotes; fixed by
   writing the script to a real file instead of inlining it.
4. **Ledger panel rendered missing product/batch.** The AI's first dashboard code read
   `t.product`/`t.batch` while the API returns `product_id`/`batch_id`, so ledger rows
   displayed "5 × /". **Caught by** reading a screenshot of the running UI; fixed and
   verified in the browser.
6. **`AS empty` SQL alias → ER_PARSE_ERROR.** `EMPTY` is a reserved keyword in MySQL 8;
   the new `GET /inventory` list endpoint failed with a 500. **Caught by** the browser
   console showing the 500 and the API error handler surfacing `ER_PARSE_ERROR`;
   renamed the alias to `is_empty`.
7. **SSE events carried the resulting bin quantity, not the change.** The live feed
   said "Received 100 units" when 50 were added to a bin already holding 50. Two
   sub-mistakes: the service never put the delta on the event, and then `publish()`
   dropped the `change` field it *did* add (event builder whitelists fields).
   **Caught by** reading the feed text in the UI and the raw SSE frame via a test
   script; fixed in both places and re-verified ("Picked 30 units from A-12").
