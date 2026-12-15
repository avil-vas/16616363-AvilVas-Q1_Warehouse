// Single SSE subscription shared by every view. Loads the full bin list once,
// then keeps it (and the live feed) current from pushed events.
import { useEffect, useRef, useState } from 'react';
import { getInventoryList } from './api';

function eventText(ev) {
  const delta = Math.abs(ev.change ?? ev.quantity);
  switch (ev.operation) {
    case 'RECEIVE': return `Received ${delta} units in ${ev.bin_id}`;
    case 'PICK': return `Picked ${delta} units from ${ev.bin_id}`;
    case 'MOVE': return `Moved ${delta} units from ${ev.from_bin} to ${ev.to_bin}`;
    default: return `${ev.operation} on ${ev.bin_id}`;
  }
}

export function useInventoryStream(onApplied) {
  const [bins, setBins] = useState({});        // bin_id -> state row
  const [connected, setConnected] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [feed, setFeed] = useState([]);        // newest first
  const appliedRef = useRef(onApplied);
  appliedRef.current = onApplied;

  useEffect(() => {
    getInventoryList()
      .then((d) => setBins(Object.fromEntries(d.bins.map((b) => [b.bin_id, { ...b, empty: !!b.is_empty }]))))
      .catch(() => {});

    const es = new EventSource('/stream/inventory');

    es.addEventListener('initial', (e) => {
      const { bins: list } = JSON.parse(e.data);
      setBins((prev) => {
        const next = { ...prev };
        for (const b of list) {
          next[b.bin_id] = { ...(next[b.bin_id] || {}), bin_id: b.bin_id, product_id: b.product_id, batch_id: b.batch_id, quantity: b.quantity, empty: b.quantity === 0 };
        }
        return next;
      });
      setConnected(true);
    });

    es.addEventListener('inventory_changed', (e) => {
      const ev = JSON.parse(e.data);
      setBins((prev) => ({
        ...prev,
        [ev.bin_id]: {
          ...(prev[ev.bin_id] || { bin_id: ev.bin_id }),
          bin_id: ev.bin_id,
          product_id: ev.product_id,
          batch_id: ev.batch_id,
          quantity: ev.quantity,
          empty: ev.quantity === 0,
        },
      }));
      setLastUpdated(ev.server_ts);
      // A MOVE publishes two events (source + dest) under one transaction id:
      // show it once, still update both bins above.
      setFeed((f) => {
        if (ev.operation === 'MOVE' && f.some((x) => x.txn === ev.transaction_id)) return f;
        return [{
          id: `${ev.transaction_id}-${ev.bin_id}`,
          txn: ev.transaction_id,
          ts: ev.server_ts,
          operation: ev.operation,
          text: eventText(ev),
        }, ...f].slice(0, 60);
      });
      if (appliedRef.current) appliedRef.current(ev);
    });

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    return () => es.close();
  }, []);

  return { bins, connected, lastUpdated, feed };
}
