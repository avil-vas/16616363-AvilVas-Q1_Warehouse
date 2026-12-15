// MySQL connection pool (mysql2/promise).
// A pool, not a single connection: concurrent handheld requests each get their own
// connection, so InnoDB row locks do the per-bin serialisation and nothing queues
// behind a shared socket.
const mysql = require('mysql2/promise');
const { db } = require('./config');

const pool = mysql.createPool({
  host: db.host,
  port: db.port,
  user: db.user,
  password: db.password,
  database: db.database,
  connectionLimit: db.connectionLimit,
  waitForConnections: true,
  namedPlaceholders: false,
  // One SQL statement per query unless explicitly multi=True — keeps us safe by default.
  multipleStatements: false,
  // Serialize/parse all DATETIME/TIMESTAMP values as UTC so client_ts offsets
  // stored via new Date(client_ts) are timezone-neutral end to end.
  timezone: 'Z',
  dateStrings: false,
});

// Helper: run a callback inside one transaction with its own connection,
// so commit/rollback is explicit and never mixed with the pool's auto-commit traffic.
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* connection already broken */ }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, withTransaction };
