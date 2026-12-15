// HTTP layer: validation + response mapping. All business rules live in
// services/inventoryService.js; this file never touches SQL.
const express = require('express');
const service = require('../services/inventoryService');

const router = express.Router();

// A processed transaction (applied OR rejected) is 200 with a status field:
// devices get a deterministic ack for both outcomes. Only malformed requests
// (missing/invalid fields) are 400 — they are not ledger-worthy attempts.
// Idempotent replays return the ORIGINAL outcome with replayed: true.

function badRequest(res, msg) {
  res.status(400).json({ error: msg });
}

/** Validate and normalise one request body. Returns error string or null. */
function validate(body, { needsBin = false, needsFromTo = false } = {}) {
  if (!body || typeof body !== 'object') return 'JSON body required';
  const { transaction_id, product_id, batch_id, quantity, operator_id } = body;

  if (!transaction_id || typeof transaction_id !== 'string' || transaction_id.length > 64) {
    return 'transaction_id is required (string, max 64 chars)';
  }
  if (!product_id || typeof product_id !== 'string') return 'product_id is required';
  if (!batch_id || typeof batch_id !== 'string') return 'batch_id is required';
  if (!operator_id || typeof operator_id !== 'string') return 'operator_id is required';

  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 1_000_000_000) {
    return 'quantity must be a positive integer';
  }

  if (needsBin && (!body.bin || typeof body.bin !== 'string')) return 'bin is required';
  if (needsFromTo && (!body.from_bin || !body.to_bin)) return 'from_bin and to_bin are required';

  if (body.client_ts !== undefined && body.client_ts !== null) {
    if (Number.isNaN(Date.parse(body.client_ts))) return 'client_ts is not a valid timestamp';
  }
  return null;
}

function toLedgerFields(body) {
  return {
    transaction_id: body.transaction_id,
    operator_id: body.operator_id,
    order_id: body.order_id ?? null,
    client_ts: body.client_ts ? new Date(body.client_ts) : null,
  };
}

/** Map a service result to the HTTP response. */
function respond(res, result) {
  const payload = {
    status: result.replayed ? result.ledger.status : (result.applied ? 'APPLIED' : 'REJECTED'),
    replayed: result.replayed,
    transaction_id: result.ledger.transaction_id,
    transaction: result.ledger,
  };
  if (result.reason) payload.reason = result.reason;
  if (result.available !== undefined) payload.available = result.available;
  if (result.bins && result.bins.length) payload.bin_state = result.bins;
  res.status(200).json(payload);
}

router.post('/inventory/receive', async (req, res, next) => {
  const err = validate(req.body, { needsBin: true });
  if (err) return badRequest(res, err);
  try {
    const result = await service.receive({
      bin: req.body.bin,
      product_id: req.body.product_id,
      batch_id: req.body.batch_id,
      quantity: Number(req.body.quantity),
      ...toLedgerFields(req.body),
    });
    respond(res, result);
  } catch (e) { next(e); }
});

router.post('/inventory/pick', async (req, res, next) => {
  const err = validate(req.body, { needsBin: true });
  if (err) return badRequest(res, err);
  try {
    const result = await service.pick({
      bin: req.body.bin,
      product_id: req.body.product_id,
      batch_id: req.body.batch_id,
      quantity: Number(req.body.quantity),
      ...toLedgerFields(req.body),
    });
    respond(res, result);
  } catch (e) { next(e); }
});

router.post('/inventory/move', async (req, res, next) => {
  const err = validate(req.body, { needsFromTo: true });
  if (err) return badRequest(res, err);
  try {
    const result = await service.move({
      from_bin: req.body.from_bin,
      to_bin: req.body.to_bin,
      product_id: req.body.product_id,
      batch_id: req.body.batch_id,
      quantity: Number(req.body.quantity),
      ...toLedgerFields(req.body),
    });
    respond(res, result);
  } catch (e) { next(e); }
});

module.exports = router;
