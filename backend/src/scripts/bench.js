// Performance benchmark against the RUNNING API (npm start).
//   usage: npm run bench
//   env:   BENCH_BINS=30 BENCH_WORKERS=20 BENCH_WRITE_S=10 BENCH_READ_S=5
//
// Measures the brief's targets:
//   - mutations p95 < 100 ms   (at sustained concurrent load)
//   - reads p95 < 50 ms        (while writes are in flight for the SSE check)
//   - SSE push < 1 s
// Throughput is also reported; correctness scripts live in test:scenario.
const mysql = require('mysql2/promise');
const { db } = require('../config');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const BIN_COUNT = Number(process.env.BENCH_BINS || 30);
const WORKERS = Number(process.env.BENCH_WORKERS || 20);
const WRITE_S = Number(process.env.BENCH_WRITE_S || 10);
const READ_S = Number(process.env.BENCH_READ_S || 5);
// Pace writers at the brief's shift peak instead of unbounded local hammering.
const TARGET_TPS = Number(process.env.BENCH_TARGET_TPS || 180);
const THINK_MS = Math.max(0, Math.round((WORKERS * 1000) / TARGET_TPS));
const P = 'CAP-100', B = 'BATCH-001';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch with a hard timeout; every failure is visible, never swallowed. */
async function fetchT(url, opts = {}, ms = 10_000) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) });
  return res;
}

const pct = (arr, p) => {
  if (!arr.length) return NaN;
  const a = [...arr].sort((x, y) => x - y);
  return Math.round(a[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] * 10) / 10;
};

const binName = (i) => `BENCH-${String(i).padStart(2, '0')}`;
const rand = (n) => Math.floor(Math.random() * n);

async function setup(conn) {
  await conn.execute(`DELETE FROM inventory WHERE bin_id LIKE 'BENCH-%'`);
  await conn.execute(`DELETE FROM bins WHERE bin_id LIKE 'BENCH-%'`);
  const bins = Array.from({ length: BIN_COUNT }, (_, i) => binName(i + 1));
  await conn.query(
    `INSERT INTO bins (bin_id, zone) VALUES ${bins.map(() => '(?, ?)').join(',')}`,
    bins.flatMap((b) => [b, 'BENCH'])
  );
  // Preload stock through the API (untimed): 1000 units per bin.
  for (const bin of bins) {
    const r = await post('receive', {
      transaction_id: `BENCH-SEED-${bin}`, bin, product_id: P, batch_id: B,
      quantity: 1000, operator_id: 'BENCH',
    });
    if (r.status !== 'APPLIED') throw new Error(`seed ${bin}: ${JSON.stringify(r)}`);
  }
  return bins;
}

async function cleanup(conn) {
  await conn.execute(`DELETE FROM inventory WHERE bin_id LIKE 'BENCH-%'`);
  await conn.execute(`DELETE FROM transactions WHERE transaction_id LIKE 'BENCH-%'`);
  await conn.execute(`DELETE FROM bins WHERE bin_id LIKE 'BENCH-%'`);
}

async function writeWorker(workerId, stopAt, bins, stats) {
  while (Date.now() < stopAt) {
    const bin = bins[rand(bins.length)];
    const roll = Math.random();
    const qty = roll < 0.5 ? 1 + rand(5) : roll < 0.8 ? 20 + rand(80) : 5 + rand(25);
    const kind = roll < 0.5 ? 'pick' : roll < 0.8 ? 'receive' : 'move';
    const t0 = performance.now();
    try {
      let body;
      if (kind === 'move') {
        const from = bin;
        let to = bins[rand(bins.length)];
        if (to === from) to = bins[(bins.indexOf(from) + 1) % bins.length];
        body = {
          transaction_id: `BENCH-W${workerId}-${stats.seq++}`, from_bin: from, to_bin: to,
          product_id: P, batch_id: B, quantity: qty, operator_id: 'BENCH',
        };
      } else {
        body = {
          transaction_id: `BENCH-W${workerId}-${stats.seq++}`, bin, product_id: P,
          batch_id: B, quantity: qty, operator_id: 'BENCH',
        };
      }
      const r = await post(kind, body);
      const dt = performance.now() - t0;
      stats.write.push(dt);
      if (r.status === 'APPLIED') stats.applied++;
      else if (r.status === 'REJECTED') stats.rejected++;
      else { stats.errors++; noteError(stats, `op ${kind}: ${JSON.stringify(r).slice(0, 120)}`); }
    } catch (e) {
      stats.errors++;
      noteError(stats, `op ${kind}: ${e.cause?.code || e.name}`);
    }
    await sleep(THINK_MS);
  }
}

/** Keep the first few distinct error messages visible instead of drowning output. */
function noteError(stats, msg) {
  stats.errorSamples = stats.errorSamples || [];
  if (!stats.errorSamples.includes(msg) && stats.errorSamples.length < 5) {
    stats.errorSamples.push(msg);
    console.log(`  [bench error] ${msg}`);
  }
}

async function readWorker(stopAt, bins, path, stats, bucket) {
  while (Date.now() < stopAt) {
    const bin = bins[rand(bins.length)];
    const t0 = performance.now();
    try {
      const res = await fetchT(`${BASE}${path}/${bin}`);
      await res.json();
      stats[bucket].push(performance.now() - t0);
    } catch (e) {
      stats.errors++;
      noteError(stats, `read ${path}: ${e.cause?.code || e.name}`);
    }
  }
}

/** Measure per-mutation SSE push latency while writes are in flight. */
async function sseLatency(bins, stats) {
  const ctrl = new AbortController();
  let res;
  try {
    res = await fetchT(`${BASE}/stream/inventory`, { signal: ctrl.signal }, 10_000);
  } catch (e) {
    stats.errors++;
    noteError(stats, `sse connect: ${e.cause?.code || e.name}`);
    stats.sse = [];
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  // skip the initial snapshot
  while (!buf.includes('event: initial')) {
    const { value } = await reader.read();
    buf += dec.decode(value, { stream: true });
  }

  // background writers so the subscriber measures latency under load
  const stopAt = Date.now() + 6000;
  const load = writeWorker(-1, stopAt, bins, stats); // shares stats.write (fine: extra samples)
  await sleep(300); // let load spin up

  const pushes = [];
  for (let i = 0; i < 10; i++) {
    const id = `BENCH-SSE-${i}`;
    const t0 = performance.now();
    try {
      await post('receive', {
        transaction_id: id, bin: binName(1 + rand(BIN_COUNT)), product_id: P,
        batch_id: B, quantity: 7, operator_id: 'BENCH',
      });
      while (!buf.includes(id)) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
      }
      pushes.push(performance.now() - t0);
    } catch (e) {
      stats.errors++;
      noteError(stats, `sse push: ${e.cause?.code || e.name}`);
    }
  }
  await load;
  ctrl.abort();
  stats.sse = pushes;
}

async function main() {
  console.log(`Benchmark: ${BIN_COUNT} bins, ${WORKERS} write workers @ ~${TARGET_TPS} tps target, ${WRITE_S}s writes / ${READ_S}s reads\n`);
  const conn = await mysql.createConnection({
    host: db.host, port: db.port, user: db.user, password: db.password,
    database: db.database,
  });
  const stats = { write: [], read: [], readLedger: [], sse: [], applied: 0, rejected: 0, errors: 0, seq: 0 };

  try {
    const bins = await setup(conn);

    // --- mutations ---------------------------------------------------------
    const stopAt = Date.now() + WRITE_S * 1000;
    await Promise.all(Array.from({ length: WORKERS }, (_, w) => writeWorker(w, stopAt, bins, stats)));
    const writeTps = stats.write.length / WRITE_S;

    // --- reads -------------------------------------------------------------
    const readStop = Date.now() + READ_S * 1000;
    await Promise.all([
      readWorker(readStop, bins, '/inventory', stats, 'read'),
      readWorker(readStop, bins, '/transactions', stats, 'readLedger'),
    ]);

    // --- SSE under load ----------------------------------------------------
    await sseLatency(bins, stats);

    // --- report ------------------------------------------------------------
    const f = (v) => String(v).padStart(8);
    console.log('MUTATIONS (receive/pick/move)');
    console.log(`  samples            ${f(stats.write.length)}`);
    console.log(`  throughput         ${f(Math.round(writeTps))} tps`);
    console.log(`  p50 / p95 / p99    ${f(pct(stats.write, 50))} / ${f(pct(stats.write, 95))} / ${f(pct(stats.write, 99))} ms`);
    console.log(`  applied/rejected   ${f(stats.applied)} / ${stats.rejected}   errors: ${stats.errors}`);
    console.log('READS (snapshot + ledger)');
    console.log(`  samples            ${f(stats.read.length + stats.readLedger.length)}`);
    console.log(`  p50 / p95 / p99    ${f(pct(stats.read, 50))} / ${f(pct(stats.read, 95))} / ${f(pct(stats.read, 99))} ms  (snapshot)`);
    console.log(`  ledger p50 / p95   ${f(pct(stats.readLedger, 50))} / ${f(pct(stats.readLedger, 95))} ms`);
    console.log('SSE PUSH (while writes in flight)');
    const sseMax = stats.sse.length ? Math.max(...stats.sse) : NaN;
    console.log(`  p50 / p95 / max    ${f(pct(stats.sse, 50))} / ${f(pct(stats.sse, 95))} / ${f(sseMax)} ms`);

    const writeOk = pct(stats.write, 95) < 100;
    const readOk = pct(stats.read, 95) < 50;
    const sseOk = stats.sse.length > 0 && sseMax < 1000;
    console.log(`\nTARGETS  write p95 < 100 ms: ${writeOk ? 'PASS' : 'FAIL'}   read p95 < 50 ms: ${readOk ? 'PASS' : 'FAIL'}   sse < 1 s: ${sseOk ? 'PASS' : 'FAIL'}`);

    await cleanup(conn);
    console.log('Bench bins cleaned up. Run `npm run seed` for demo state.');
    process.exit(writeOk && readOk && sseOk && stats.errors === 0 ? 0 : 1);
  } catch (e) {
    console.error('Bench crashed:', e);
    try { await cleanup(conn); } catch { /* ignore */ }
    process.exit(1);
  } finally {
    await conn.end();
  }
}

main();
