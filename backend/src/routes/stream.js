// GET /stream/inventory — Server-Sent Events push of inventory changes.
// Mutation handlers publish to the event bus right after commit, so
// supervisors see the new count in well under 1 second, without F5.
// Optional filter: /stream/inventory?bin=A-12
const express = require('express');
const { emitter } = require('../events');
const { pool } = require('../db');

const router = express.Router();

router.get('/stream/inventory', async (req, res, next) => {
  let filterBin = null;
  if (req.query.bin) {
    filterBin = String(req.query.bin);
    const [bins] = await pool.execute(
      'SELECT bin_id FROM bins WHERE bin_id = ?', [filterBin]
    ).catch(() => [[]]);
    if (bins.length === 0) return res.status(404).json({ error: 'BIN_NOT_FOUND' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // disable proxy buffering (nginx et al.)
  });
  res.write(': connected\n\n');

  // Initial snapshot so a freshly opened dashboard is immediately correct,
  // then everything else arrives as pushed events.
  try {
    const [rows] = await pool.query(
      'SELECT bin_id, product_id, batch_id, quantity FROM inventory ORDER BY bin_id'
    );
    const bins = filterBin ? rows.filter((r) => r.bin_id === filterBin) : rows;
    res.write(`event: initial\ndata: ${JSON.stringify({ bins })}\n\n`);
  } catch (e) { next(e); return; }

  const listener = (event) => {
    if (filterBin && event.bin_id !== filterBin) return;
    try {
      res.write(`event: inventory_changed\ndata: ${JSON.stringify(event)}\n\n`);
    } catch {
      // Client disconnected mid-write; 'close' handler cleans up the listener.
    }
  };
  emitter.on('inventory', listener);

  // Comment-only heartbeat keeps proxies from timing out the stream.
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* client gone; close will clean up */ }
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    emitter.off('inventory', listener);
  });
});

module.exports = router;
