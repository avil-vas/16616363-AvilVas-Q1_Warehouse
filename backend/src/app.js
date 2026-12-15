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

  // Core inventory routes (Phase 2).
  app.use('/', require('./routes/inventory'));
  // Read endpoints + SSE stream (Phase 3).
  app.use('/', require('./routes/reads'));
  app.use('/', require('./routes/stream'));

  // Central error handler: unexpected DB/engine failures -> 500.
  app.use((err, req, res, next) => {
    console.error(`[error] ${req.method} ${req.path}:`, err.code || '', err.message);
    res.status(500).json({ error: 'internal_error', detail: err.code || err.message });
  });

  return app;
}

module.exports = { createApp };
