// End-to-end verification of the Phase 2 invariants against a RUNNING API.
//   usage: npm run test:scenario   (API must be up: npm start)
//
// Covers the brief's hard requirements:
//  - sample messy stream TXN-101..105 (incl. duplicate retry TXN-103)
//  - concurrent Pick 8 + Pick 5 on 10 units -> exactly 1 success / 1 rejection
//  - SAME transaction_id sent twice CONCURRENTLY -> applied once, same ack
//  - batch isolation (no mixed batches in a bin)
//  - stale offline pick -> clean rejection, ledger keeps the attempt
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { db } = require('../config');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
let failures = 0;

function check(name, cond, detail = '') {
  if (cond) console.log(`  PASS  ${name}`);
  else { failures++; console.log(`  FAIL  ${name}  ${detail}`); }
}

async function post(op, body) {
  const res = await fetch(`${BASE}/inventory/${op}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { http: res.status, body: await res.json() };
}

async function qty(conn, bin) {
  const [rows] = await conn.execute(
    'SELECT quantity FROM inventory WHERE bin_id = ?', [bin]
  );
  return rows.length ? rows[0].quantity : null; // null = bin empty
}

/** Fresh state: A-12 = 10 units of CAP-100 / BATCH-001. */
async function reset() {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migrations', 'seed.sql'), 'utf8'
  );
  const conn = await mysql.createConnection({
    host: db.host, port: db.port, user: db.user, password: db.password,
    database: db.database, multipleStatements: true,
  });
  await conn.query(sql);
  await conn.end();
}

async function main() {
  const conn = await mysql.createConnection({
    host: db.host, port: db.port, user: db.user, password: db.password,
    database: db.database,
  });

  const P = 'CAP-100', B = 'BATCH-001';

  console.log('\n[1] Sample messy stream (TXN-101..105 + duplicate TXN-103)');
  await reset();
  let r = await post('receive', { transaction_id: 'TXN-101', bin: 'A-12', product_id: P, batch_id: B, quantity: 100, operator_id: 'OP-23', client_ts: '2026-11-10T09:00:00+05:30' });
  check('TXN-101 receive 100 -> APPLIED', r.body.status === 'APPLIED', JSON.stringify(r.body));
  r = await post('move', { transaction_id: 'TXN-102', from_bin: 'A-12', to_bin: 'B-05', product_id: P, batch_id: B, quantity: 20, operator_id: 'OP-23', client_ts: '2026-11-10T09:05:00+05:30' });
  check('TXN-102 move 20 -> APPLIED, A-12=90 / B-05=20', r.body.status === 'APPLIED' && (await qty(conn, 'A-12')) === 90 && (await qty(conn, 'B-05')) === 20);
  r = await post('pick', { transaction_id: 'TXN-103', bin: 'A-12', product_id: P, batch_id: B, quantity: 70, order_id: 'SO-10045', operator_id: 'OP-11', client_ts: '2026-11-10T09:10:00+05:30' });
  check('TXN-103 pick 70 -> APPLIED, A-12=20', r.body.status === 'APPLIED' && (await qty(conn, 'A-12')) === 20);
  r = await post('pick', { transaction_id: 'TXN-103', bin: 'A-12', product_id: P, batch_id: B, quantity: 70, order_id: 'SO-10045', operator_id: 'OP-11', client_ts: '2026-11-10T09:10:04+05:30' });
  check('TXN-103 duplicate retry -> same APPLIED ack, A-12 still 20', r.body.status === 'APPLIED' && r.body.replayed === true && (await qty(conn, 'A-12')) === 20);
  r = await post('pick', { transaction_id: 'TXN-104', bin: 'A-12', product_id: P, batch_id: B, quantity: 8, order_id: 'SO-10046', operator_id: 'OP-12' });
  check('TXN-104 pick 8 -> APPLIED, A-12=12', r.body.status === 'APPLIED' && (await qty(conn, 'A-12')) === 12);
  r = await post('pick', { transaction_id: 'TXN-105', bin: 'A-12', product_id: P, batch_id: B, quantity: 5, order_id: 'SO-10047', operator_id: 'OP-19' });
  check('TXN-105 pick 5 -> APPLIED, A-12=7', r.body.status === 'APPLIED' && (await qty(conn, 'A-12')) === 7);

  console.log('\n[2] Concurrent contention: Pick 8 + Pick 5 on 10 units');
  await reset();
  const c1 = post('pick', { transaction_id: 'TXN-104', bin: 'A-12', product_id: P, batch_id: B, quantity: 8, order_id: 'SO-10046', operator_id: 'OP-12' });
  const c2 = post('pick', { transaction_id: 'TXN-105', bin: 'A-12', product_id: P, batch_id: B, quantity: 5, order_id: 'SO-10047', operator_id: 'OP-19' });
  const [r1, r2] = await Promise.all([c1, c2]);
  const applied = [r1, r2].filter((x) => x.body.status === 'APPLIED').length;
  const rejected = [r1, r2].filter((x) => x.body.status === 'REJECTED' && x.body.reason === 'INSUFFICIENT_STOCK').length;
  check('exactly 1 APPLIED and 1 REJECTED(INSUFFICIENT_STOCK)', applied === 1 && rejected === 1, JSON.stringify([r1.body, r2.body]));
  check('A-12 = 2 (never negative)', (await qty(conn, 'A-12')) === 2);
  const [led] = await conn.execute("SELECT COUNT(*) n FROM transactions WHERE transaction_id IN ('TXN-104','TXN-105')");
  check('both attempts in ledger (immutable history)', led[0].n === 2);

  console.log('\n[3] Concurrent duplicate: SAME transaction_id twice at once');
  await reset();
  const d1 = post('pick', { transaction_id: 'TXN-103', bin: 'A-12', product_id: P, batch_id: B, quantity: 10, order_id: 'SO-10045', operator_id: 'OP-11' });
  const d2 = post('pick', { transaction_id: 'TXN-103', bin: 'A-12', product_id: P, batch_id: B, quantity: 10, order_id: 'SO-10045', operator_id: 'OP-11' });
  const [x1, x2] = await Promise.all([d1, d2]);
  check('both acks APPLIED (deterministic)', x1.body.status === 'APPLIED' && x2.body.status === 'APPLIED', JSON.stringify([x1.body, x2.body]));
  const replays = [x1, x2].filter((x) => x.body.replayed).length;
  check('exactly one applied fresh, one replayed', replays === 1);
  check('stock changed once: A-12 empty (bin freed)', (await qty(conn, 'A-12')) === null);
  r = await post('receive', { transaction_id: 'TXN-201', bin: 'A-12', product_id: P, batch_id: 'BATCH-002', quantity: 5, operator_id: 'OP-23' });
  check('emptied bin accepts new batch BATCH-002', r.body.status === 'APPLIED');

  console.log('\n[4] Batch isolation');
  await reset();
  r = await post('receive', { transaction_id: 'TXN-202', bin: 'A-12', product_id: P, batch_id: 'BATCH-002', quantity: 5, operator_id: 'OP-23' });
  check('receive BATCH-002 into bin holding BATCH-001 -> REJECTED', r.body.status === 'REJECTED' && r.body.reason === 'BIN_OCCUPIED_DIFFERENT_BATCH');
  check('A-12 untouched at 10', (await qty(conn, 'A-12')) === 10);

  console.log('\n[5] Stale offline pick + move atomicity');
  await reset();
  r = await post('pick', { transaction_id: 'TXN-301', bin: 'A-12', product_id: P, batch_id: B, quantity: 20, order_id: 'SO-OLD', operator_id: 'OP-77' });
  check('offline queued Pick 20 from A-12(10) -> clean REJECTION', r.body.status === 'REJECTED' && r.body.reason === 'INSUFFICIENT_STOCK');
  check('A-12 still 10 (never negative)', (await qty(conn, 'A-12')) === 10);
  const [rej] = await conn.execute("SELECT status, reject_reason FROM transactions WHERE transaction_id='TXN-301'");
  check('rejected attempt is in the ledger', rej.length === 1 && rej[0].status === 'REJECTED');
  r = await post('move', { transaction_id: 'TXN-302', from_bin: 'A-12', to_bin: 'B-05', product_id: P, batch_id: B, quantity: 50, operator_id: 'OP-23' });
  check('over-move -> REJECTED, no partial debit/credit', r.body.status === 'REJECTED' && (await qty(conn, 'A-12')) === 10 && (await qty(conn, 'B-05')) === null);

  console.log('\n[6] Validation');
  r = await post('pick', { bin: 'A-12', product_id: P, batch_id: B, quantity: 5, operator_id: 'OP-1' });
  check('missing transaction_id -> 400', r.http === 400);
  r = await post('pick', { transaction_id: 'TXN-401', bin: 'A-12', product_id: P, batch_id: B, quantity: -5, operator_id: 'OP-1' });
  check('negative quantity -> 400', r.http === 400);

  console.log('\n[7] Reads + SSE real-time push (<1s)');
  await reset();
  const snap = await fetch(`${BASE}/inventory/A-12`).then((x) => x.json());
  check('GET /inventory/A-12 -> 10 units of CAP-100/BATCH-001',
    snap.quantity === 10 && snap.product_id === P && snap.batch_id === B, JSON.stringify(snap));
  const ghost = await fetch(`${BASE}/inventory/ZZ-99`);
  check('GET /inventory/unknown-bin -> 404', ghost.status === 404);

  // Ledger read
  const t = await post('pick', { transaction_id: 'TXN-501', bin: 'A-12', product_id: P, batch_id: B, quantity: 3, order_id: 'SO-X', operator_id: 'OP-11' });
  const led2 = await fetch(`${BASE}/transactions/A-12`).then((x) => x.json());
  check('GET /transactions/A-12 contains SEED + TXN-501',
    led2.count === 2 && led2.transactions.some((x) => x.transaction_id === 'TXN-501'), JSON.stringify(led2));

  // SSE: subscribe, then fire a mutation; measure push latency.
  const ctrl = new AbortController();
  const sse = await fetch(`${BASE}/stream/inventory?bin=A-12`, { signal: ctrl.signal });
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let initialSeen = false;
  while (!initialSeen) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    if (buf.includes('event: initial')) initialSeen = true;
  }
  check('SSE connected and delivered initial snapshot', initialSeen);
  const t0 = Date.now();
  const push = post('receive', { transaction_id: 'TXN-SSE', bin: 'A-12', product_id: P, batch_id: B, quantity: 55, operator_id: 'OP-23' });
  let pushSeen = false;
  while (!pushSeen) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    if (buf.includes('TXN-SSE')) pushSeen = true;
  }
  const latency = Date.now() - t0;
  check(`SSE pushed the change in ${latency}ms (<1000ms)`, pushSeen && latency < 1000);
  const pushed = (await push).body;
  check('pushed event reflects post-commit state (62 units)',
    buf.includes('"quantity":62') && pushed.status === 'APPLIED', buf.slice(-300));
  ctrl.abort();

  await conn.end();
  console.log(failures === 0 ? '\nALL SCENARIOS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('Scenario runner crashed:', e); process.exit(1); });
