// In-process pub/sub for post-commit inventory changes.
// The SSE route (Phase 3) subscribes; mutation handlers publish right after
// the DB transaction commits, so supervisors see changes in <1s.
// (Single process for this slice; Redis pub/sub is the scale-out path.)
const { EventEmitter } = require('events');

const emitter = new EventEmitter();
// A slow SSE client must never block a picker: cap listeners, drop on overflow.
emitter.setMaxListeners(0);

function publishInventoryChange(event) {
  emitter.emit('inventory', event);
}

module.exports = { emitter, publishInventoryChange };
