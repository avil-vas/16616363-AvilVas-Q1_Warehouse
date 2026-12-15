import { useEffect, useMemo, useRef, useState } from 'react';

// Bin ids known from the seed; merged with whatever the SSE stream has seen.
const DEFAULT_BINS = ['A-12', 'B-05', 'C-01', 'C-02'];

export default function App() {
  const [bins, setBins] = useState({});          // bin_id -> {product,batch,qty}
  const [connected, setConnected] = useState(false);
  const [selected, setSelected] = useState('A-12');
  const [customBin, setCustomBin] = useState('');
  const [ledger, setLedger] = useState([]);
  const [flash, setFlash] = useState({});        // bin_id -> 'up' | 'down' animation
  const [lastResult, setLastResult] = useState(null);

  // --- scanner simulator form state -----------------------------------------
  const [op, setOp] = useState('pick');
  const [product, setProduct] = useState('CAP-100');
  const [batch, setBatch] = useState('BATCH-001');
  const [qty, setQty] = useState('5');
  const [operator, setOperator] = useState('OP-11');
  const [orderId, setOrderId] = useState('');

  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // --- SSE subscription ------------------------------------------------------
  useEffect(() => {
    const es = new EventSource('/stream/inventory');

    es.addEventListener('initial', (e) => {
      const { bins: list } = JSON.parse(e.data);
      setBins(Object.fromEntries(
        list.map((b) => [b.bin_id, { product: b.product_id, batch: b.batch_id, qty: b.quantity }])
      ));
      setConnected(true);
    });

    es.addEventListener('inventory_changed', (e) => {
      const ev = JSON.parse(e.data);
      setBins((prev) => ({
        ...prev,
        [ev.bin_id]: { product: ev.product_id, batch: ev.batch_id, qty: ev.quantity },
      }));
      setFlash((prev) => ({ ...prev, [ev.bin_id]: ev.quantity }));
      setTimeout(() => {
        setFlash((prev) => (prev[ev.bin_id] === ev.quantity ? { ...prev, [ev.bin_id]: null } : prev));
      }, 900);
      // Keep the ledger panel current without a manual refresh.
      if (ev.bin_id === selectedRef.current) loadLedger(ev.bin_id);
    });

    es.onerror = () => setConnected(false);
    es.onopen = () => setConnected(true);

    return () => es.close();
  }, []);

  const loadLedger = (bin) => {
    if (!bin) return;
    fetch(`/transactions/${encodeURIComponent(bin)}`)
      .then((r) => r.json())
      .then((d) => setLedger(d.transactions || []))
      .catch(() => {});
  };

  useEffect(() => { loadLedger(selected); }, [selected]);

  const binIds = useMemo(() => {
    const set = new Set([...DEFAULT_BINS, ...Object.keys(bins)]);
    return [...set];
  }, [bins]);

  // --- submit a simulated scan -----------------------------------------------
  const submit = async (e) => {
    e.preventDefault();
    const txn = `SIM-${Date.now()}`;
    const body = {
      transaction_id: txn,
      product_id: product,
      batch_id: batch,
      quantity: Number(qty),
      operator_id: operator,
      client_ts: new Date().toISOString(),
    };
    if (op === 'receive') body.bin = selected;
    if (op === 'pick') { body.bin = selected; if (orderId) body.order_id = orderId; }
    if (op === 'move') { body.from_bin = selected; body.to_bin = customBin || 'B-05'; }

    const res = await fetch(`/inventory/${op}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    setLastResult({ txn, ...json });
    if (json.replayed) loadLedger(selected); // replay changed nothing; refresh manually
  };

  const sel = bins[selected];

  return (
    <div className="app">
      <header>
        <h1>Warehouse Live Inventory</h1>
        <span className={`pill ${connected ? 'ok' : 'down'}`}>
          {connected ? '● live' : '○ reconnecting'}
        </span>
      </header>

      <main>
        <section className="bins">
          <div className="row">
            <select value={selected} onChange={(e) => setSelected(e.target.value)}>
              {binIds.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <input
              placeholder="custom bin…"
              value={customBin}
              onChange={(e) => setCustomBin(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && e.target.value.trim()) setSelected(e.target.value.trim()); }}
            />
          </div>

          {sel ? (
            <div className={`card big ${flash[selected] ? 'flash' : ''}`}>
              <div className="qty">{sel.qty}</div>
              <div className="meta">{sel.product} / {sel.batch}</div>
              <div className="bin">{selected}</div>
            </div>
          ) : (
            <div className="card big empty">
              <div className="qty">0</div>
              <div className="meta">empty bin</div>
              <div className="bin">{selected}</div>
            </div>
          )}

          <div className="grid">
            {Object.entries(bins)
              .filter(([id]) => id !== selected)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([id, b]) => (
                <button
                  key={id}
                  className={`card small ${flash[id] ? 'flash' : ''}`}
                  onClick={() => setSelected(id)}
                >
                  <div className="qty">{b.qty}</div>
                  <div className="bin">{id}</div>
                  <div className="meta">{b.product}/{b.batch}</div>
                </button>
              ))}
          </div>
        </section>

        <section className="side">
          <form className="panel" onSubmit={submit}>
            <h2>Scanner simulator</h2>
            <div className="row">
              <select value={op} onChange={(e) => setOp(e.target.value)}>
                <option value="pick">PICK</option>
                <option value="receive">RECEIVE</option>
                <option value="move">MOVE</option>
              </select>
              <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            {op !== 'move' && (
              <div className="row">
                <input value={product} onChange={(e) => setProduct(e.target.value)} title="product_id" />
                <input value={batch} onChange={(e) => setBatch(e.target.value)} title="batch_id" />
              </div>
            )}
            <div className="row">
              <input value={operator} onChange={(e) => setOperator(e.target.value)} title="operator_id" />
              {op === 'pick' && (
                <input placeholder="order_id (opt)" value={orderId} onChange={(e) => setOrderId(e.target.value)} />
              )}
            </div>
            {op === 'move' && (
              <div className="row">
                <span className="note">from {selected} →</span>
                <input value={customBin} onChange={(e) => setCustomBin(e.target.value)} placeholder="to bin" />
              </div>
            )}
            <button type="submit">Submit ({op.toUpperCase()} {qty})</button>
            {lastResult && (
              <div className={`result ${lastResult.status === 'APPLIED' ? 'ok' : 'rej'}`}>
                {lastResult.txn}: {lastResult.status}
                {lastResult.replayed ? ' (replayed, no double-apply)' : ''}
                {lastResult.reason ? ` — ${lastResult.reason}` : ''}
              </div>
            )}
          </form>

          <div className="panel ledger">
            <h2>Ledger — {selected}</h2>
            {ledger.length === 0 && <p className="note">No transactions yet.</p>}
            <ul>
              {ledger.slice().reverse().map((t) => (
                <li key={t.transaction_id + t.status} className={t.status === 'APPLIED' ? 'ok' : 'rej'}>
                  <span className="op">{t.operation}</span>
                  <span>{t.quantity} × {t.product_id}/{t.batch_id}</span>
                  <span className="route">
                    {t.from_bin || '—'} → {t.to_bin || '—'}
                  </span>
                  <span className={`status ${t.status === 'APPLIED' ? 'ok' : 'rej'}`}>
                    {t.status}{t.reject_reason ? ` (${t.reject_reason})` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}
