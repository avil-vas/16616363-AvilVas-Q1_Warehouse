import { BoltIcon } from './icons.jsx';
import { fmtTime } from '../api.js';

const OP_LABEL = { RECEIVE: 'Received', PICK: 'Picked', MOVE: 'Moved' };

export default function LiveFeed({ feed, connected, expanded = false }) {
  const items = expanded ? feed : feed.slice(0, 8);
  return (
    <section className={`card feed-card ${expanded ? 'expanded' : ''}`}>
      <div className="card-head">
        <h3 className="card-title accent"><BoltIcon width={18} height={18} /> Real-Time Updates</h3>
        {!expanded && <span className={`chip ${connected ? 'chip-green' : 'chip-red'}`}>{connected ? 'Live' : 'Offline'}</span>}
      </div>
      <ul className={`feed ${expanded ? 'tall' : ''}`}>
        {items.map((it) => (
          <li key={it.id}>
            <span className={`dot ${it.operation.toLowerCase()}`} />
            <span className="feed-ts">{fmtTime(it.ts)}</span>
            <span className="feed-text">{it.text}</span>
          </li>
        ))}
        {items.length === 0 && <li className="muted">Waiting for the first transaction…</li>}
      </ul>
      {expanded && <p className="feed-note">{OP_LABEL[feed[0]?.operation] || ''} stream — events appear the moment they are committed.</p>}
    </section>
  );
}
