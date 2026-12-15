// Applies src/migrations/schema.sql to MySQL. Idempotent (CREATE TABLE IF NOT EXISTS).
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { db } = require('../config');

async function run() {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migrations', 'schema.sql'), 'utf8'
  );
  const conn = await mysql.createConnection({
    host: db.host, port: db.port, user: db.user, password: db.password,
    multipleStatements: true, // schema file contains several statements
  });
  try {
    await conn.query(sql);
    console.log('Migration applied.');
  } finally {
    await conn.end();
  }
}

run().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
