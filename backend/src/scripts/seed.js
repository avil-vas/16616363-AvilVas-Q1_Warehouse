// Loads seed data (hierarchy, A-12 with 10 units of CAP-100/BATCH-001).
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { db } = require('../config');

async function run() {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migrations', 'seed.sql'), 'utf8'
  );
  const conn = await mysql.createConnection({
    host: db.host, port: db.port, user: db.user, password: db.password,
    database: db.database, multipleStatements: true,
  });
  try {
    await conn.query(sql);
    console.log('Seed data loaded (A-12 = 10 units of CAP-100 / BATCH-001).');
  } finally {
    await conn.end();
  }
}

run().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
