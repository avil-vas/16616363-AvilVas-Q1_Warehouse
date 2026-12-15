import { BoxIcon, ListIcon, BroadcastIcon, BookIcon, HomeIcon } from './icons.jsx';

const NAV = [
  { id: 'inventory', label: 'Inventory', icon: BoxIcon },
  { id: 'transactions', label: 'Transactions', icon: ListIcon },
  { id: 'live', label: 'Live Updates', icon: BroadcastIcon },
  { id: 'docs', label: 'API Docs', icon: BookIcon },
];

export default function Sidebar({ view, onNavigate }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-logo"><HomeIcon width={30} height={30} /></div>
        <div className="brand-name">Q1 Warehouse</div>
        <div className="brand-sub">Material Flow Engine</div>
      </div>
      <nav>
        {NAV.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={`nav-item ${view === id ? 'active' : ''}`}
            onClick={() => onNavigate(id)}
          >
            <Icon width={18} height={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </aside>
  );
}
