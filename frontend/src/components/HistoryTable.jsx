import { ArrowRightIcon } from './icons.jsx';
import { fmtTime } from '../api.js';

/** Transaction table used by the dashboard footer and the Transactions view. */
export default function HistoryTable({ transactions, compact = false, onViewAll }) {
  const rows = compact ? transactions.slice(0, 5) : transactions;
  return (
    <section className="card">
      <div className="card-head">
        <h3 className="card-title plain">Transaction History</h3>
        {compact && (
          <button className="btn btn-ghost" onClick={onViewAll}>
            View All <ArrowRightIcon width={15} height={15} />
          </button>
        )}
      </div>
      <div className="table-scroll">
        <table className="table wide">
          <thead>
            <tr>
              <th>Transaction ID</th><th>Operation</th><th>Product ID</th><th>Batch ID</th>
              <th>From Bin</th><th>To Bin</th><th>Quantity</th><th>Operator</th>
              <th>Timestamp</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const applied = t.status === 'APPLIED';
              return (
                <tr key={`${t.transaction_id}-${t.status}-${t.server_ts}`}>
                  <td className="strong">{t.transaction_id}</td>
                  <td className="cap">{t.operation.toLowerCase()}</td>
                  <td>{t.product_id}</td>
                  <td>{t.batch_id}</td>
                  <td>{t.from_bin || '—'}</td>
                  <td>{t.to_bin || '—'}</td>
                  <td className="strong">{t.quantity}</td>
                  <td>{t.operator_id}</td>
                  <td>{fmtTime(t.server_ts)}</td>
                  <td>
                    <span className={`chip ${applied ? 'chip-green' : 'chip-red'}`}>
                      {applied ? 'Success' : 'Rejected'}
                    </span>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={10} className="muted center">No transactions yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
