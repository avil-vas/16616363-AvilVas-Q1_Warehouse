import { BoxIcon, SearchIcon } from './icons.jsx';

export default function BinTable({ bins, search, onSearch, onSelect }) {
  const q = search.trim().toLowerCase();
  const rows = bins.filter((b) =>
    !q || b.bin_id.toLowerCase().includes(q)
    || (b.product_id || '').toLowerCase().includes(q)
    || (b.batch_id || '').toLowerCase().includes(q)
  );

  return (
    <section className="card">
      <div className="card-head">
        <h3 className="card-title"><BoxIcon width={18} height={18} /> Bin Details</h3>
        <div className="search">
          <SearchIcon width={15} height={15} />
          <input
            placeholder="Search bin (e.g. A-12)..."
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
        </div>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Bin</th><th>Product ID</th><th>Batch ID</th><th>Quantity</th><th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.bin_id} onClick={() => onSelect(b.bin_id)} className="clickable">
              <td className="strong">{b.bin_id}</td>
              <td>{b.product_id || '—'}</td>
              <td>{b.batch_id || '—'}</td>
              <td className="strong">{b.quantity ?? 0}</td>
              <td><span className={`chip ${b.empty ? 'chip-red' : 'chip-green'}`}>
                {b.empty ? 'Empty' : 'OK'}
              </span></td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={5} className="muted center">No bins match “{search}”.</td></tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
