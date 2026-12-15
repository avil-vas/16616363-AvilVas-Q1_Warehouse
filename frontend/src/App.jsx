import { useCallback, useEffect, useMemo, useState } from 'react';
import Sidebar from './components/Sidebar.jsx';
import StatCards from './components/StatCards.jsx';
import BinTable from './components/BinTable.jsx';
import LiveFeed from './components/LiveFeed.jsx';
import ActionForms from './components/ActionForms.jsx';
import HistoryTable from './components/HistoryTable.jsx';
import { getRecentTransactions, fmtTime } from './api.js';
import { useInventoryStream } from './useInventoryStream.js';
import { BookIcon } from './components/icons.jsx';

const TITLES = {
  inventory: ['Inventory Dashboard', 'Real-time warehouse inventory across all bins'],
  transactions: ['Transaction History', 'Immutable audit ledger — every attempt is recorded, never overwritten'],
  live: ['Live Updates', 'Inventory changes pushed the moment they commit'],
  docs: ['API Reference', 'Every endpoint with its correctness invariant'],
};

const ENDPOINTS = [
  ['POST', '/inventory/receive', 'Receive stock into a bin', 'Idempotent via transaction_id; rejects mixed Product+Batch in an occupied bin', '< 100 ms'],
  ['POST', '/inventory/pick', 'Pick stock for production/dispatch', 'Idempotent; never negative; safe under concurrent picks (single guarded UPDATE)', '< 100 ms'],
  ['POST', '/inventory/move', 'Move stock between two bins', 'One atomic transaction; no partial debit/credit on crash; deadlock-free lock order', '< 100 ms'],
  ['GET', '/inventory', 'All bins with current state', 'Non-locking MVCC reads', '< 50 ms'],
  ['GET', '/inventory/{bin}', 'Current bin snapshot', 'Non-locking MVCC reads', '< 50 ms'],
  ['GET', '/transactions', 'Recent transactions (all bins) + counters', 'Immutable history', '< 100 ms'],
  ['GET', '/transactions/{bin}', 'Full audit ledger for a bin', 'Immutable history: txn, op, product, batch, src, dst, qty, operator, ts, status', '< 100 ms'],
  ['GET', '/stream/inventory', 'SSE live inventory updates (optional ?bin= filter)', 'Push after commit; initial snapshot on connect', '< 1 s'],
  ['GET', '/health', 'Liveness + DB readiness', '—', '—'],
];

const METHOD_CLASS = {
  POST: 'chip chip-blue',
  GET: 'chip chip-orange',
};

export default function App() {
  const [view, setView] = useState('inventory');
  const [selectedBin, setSelectedBin] = useState('A-12');
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState({ total: 0, applied: 0, transactions: [] });

  const loadHistory = useCallback(() => {
    getRecentTransactions(200)
      .then(setHistory)
      .catch(() => {});
  }, []);

  const { bins, connected, lastUpdated, feed } = useInventoryStream(loadHistory);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const binList = useMemo(
    () => Object.values(bins).sort((a, b) => a.bin_id.localeCompare(b.bin_id)),
    [bins]
  );
  const totalStock = binList.reduce((sum, b) => sum + (b.quantity ?? 0), 0);
  const binState = bins[selectedBin];

  const selectBin = (bin) => {
    setSelectedBin(bin);
    setView((v) => (v === 'inventory' ? v : 'inventory'));
  };

  const [title, subtitle] = TITLES[view];

  return (
    <div className="app-shell">
      <Sidebar view={view} onNavigate={setView} />
      <div className="content">
        <header className="page-head">
          <div>
            <h1>{title}</h1>
            <p className="page-sub">{subtitle}</p>
          </div>
          <div className="page-head-right">
            <span className={`chip ${connected ? 'chip-green' : 'chip-red'}`}>
              <span className="dot-sm" /> {connected ? 'Live' : 'Offline'}
            </span>
            <span className="plant-select">Plant: Plant 1</span>
          </div>
        </header>

        {view === 'inventory' && (
          <>
            <StatCards
              totalBins={binList.length}
              totalStock={totalStock}
              appliedOps={history.applied}
              lastUpdated={lastUpdated ? fmtTime(lastUpdated) : '--:--:--'}
            />
            <div className="row-2col">
              <BinTable bins={binList} search={search} onSearch={setSearch} onSelect={selectBin} />
              <LiveFeed feed={feed} connected={connected} />
            </div>
            <ActionForms bin={selectedBin} setBin={setSelectedBin} binState={binState} />
            <HistoryTable compact transactions={history.transactions} onViewAll={() => setView('transactions')} />
          </>
        )}

        {view === 'transactions' && (
          <HistoryTable transactions={history.transactions} onViewAll={() => {}} />
        )}

        {view === 'live' && (
          <>
            <div className="row-2col">
              <LiveFeed feed={feed} connected={connected} expanded />
              <section className="card">
                <div className="card-head">
                  <h3 className="card-title plain">Connection</h3>
                </div>
                <ul className="kv">
                  <li><span>Stream</span><b>/stream/inventory (SSE)</b></li>
                  <li><span>Status</span><b className={connected ? 'text-green' : 'text-red'}>{connected ? 'Connected' : 'Reconnecting…'}</b></li>
                  <li><span>Last update</span><b>{lastUpdated ? fmtTime(lastUpdated) : '—'}</b></li>
                  <li><span>Events buffered</span><b>{feed.length}</b></li>
                </ul>
                <p className="muted small">
                  EventSource reconnects automatically, so supervisors on the shop floor
                  keep receiving updates even through Wi-Fi drops.
                </p>
              </section>
            </div>
          </>
        )}

        {view === 'docs' && (
          <section className="card">
            <div className="card-head">
              <h3 className="card-title plain"><BookIcon width={18} height={18} /> Endpoints</h3>
            </div>
            <div className="table-scroll">
              <table className="table wide">
                <thead>
                  <tr><th>Method</th><th>Path</th><th>Purpose</th><th>Key invariant</th><th>Target p95</th></tr>
                </thead>
                <tbody>
                  {ENDPOINTS.map(([method, path, purpose, invariant, latency]) => (
                    <tr key={path}>
                      <td><span className={METHOD_CLASS[method]}>{method}</span></td>
                      <td className="strong">{path}</td>
                      <td>{purpose}</td>
                      <td className="muted">{invariant}</td>
                      <td>{latency}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
