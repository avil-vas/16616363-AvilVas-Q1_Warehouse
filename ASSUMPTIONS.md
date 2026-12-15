# ASSUMPTIONS

1. **One inventory row per bin.** The brief says a bin may hold "multiple packets" but
   all must share one Product+Batch. Multiple packets of the same Product+Batch are
   stored as a single summed quantity — packet-level splits are out of scope for the
   slice.
2. **A bin at quantity 0 is "empty"** and may immediately accept a different batch. The
   inventory row is deleted on zeroing so the batch-isolation constraint resets. (An
   alternative would be keeping zero-qty rows and treating them as reserved; rejected
   for simplicity — noted in DECISIONS.md.)
3. **`transaction_id` is client-generated and globally unique** across all operations.
   The API treats a repeated id as a retry of the *same* logical transaction, even if
   the payload differs (first write wins; the retry gets the original outcome).
4. **Rejections are ledger entries too.** The auditor's "never overwrite history" is
   read to include failed attempts: they are recorded with `status = REJECTED` and a
   reason, so the audit trail shows what operators actually attempted.
5. **Stale offline picks are rejected, not quarantined.** When a queued pick from 120s
   ago finds the bin emptied, the system returns a clean rejection; the operator must
   re-scan. We do not attempt to "resolve" the physical discrepancy automatically —
   that would require a physical count workflow (out of scope).
6. **`order_id` is optional metadata** (only picks carry it in the sample); it is stored
   but not validated against any order system.
7. **Bin ids are unique across the whole plant** (e.g. `A-12`), not per warehouse. The
   Plant→Warehouse→Zone→Bin hierarchy is represented by a `bins` reference table, but
   all API paths address bins directly, as the sample stream does.
8. **Single API process.** SSE pub/sub is in-process. Horizontal scaling would need
   Redis pub/sub for fan-out — recorded as a future path, not built.
9. **Timestamps.** `client_ts` is stored as provided ( UTC-normalised on insert);
   `server_ts` (millisecond precision) is authoritative for ordering the ledger.
10. **Quantities are integers** (units scanned).
