// Express app assembly (kept separate from server.js so tests could import it).
const express = require('express');

function createApp() {
  const app = express();
  app.use(express.json());

  // Liveness + DB readiness probe.
  app.get('/health', async (req, res) => {
    try {
      const { pool } = require('./db');
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'up' });
    } catch (err) {
      res.status(503).json({ status: 'degraded', db: 'down', error: err.code });
    }
  });

  // Core inventory routes are mounted in Phase 2 (see routes/inventory.js).

  return app;
}

module.exports = { createApp };
