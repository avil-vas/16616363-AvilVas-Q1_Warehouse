// Entry point: start HTTP server, verify DB connectivity.
const { createApp } = require('./app');
const { pool } = require('./db');
const { port } = require('./config');

// Last-resort handlers: log and keep serving instead of dying silently.
// (node --watch would otherwise restart us with no visible trace — for the
// slice, log-and-continue beats crash-and-restart for shop-floor availability.)
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

const app = createApp();

pool
  .query('SELECT 1')
  .then(() => console.log('MySQL pool ready.'))
  .catch((err) => {
    console.error('MySQL not reachable:', err.message);
    console.error('Start it with: docker compose up -d  (then: npm run migrate && npm run seed)');
  });

app.listen(port, () => {
  console.log(`Warehouse API listening on http://localhost:${port}`);
});
