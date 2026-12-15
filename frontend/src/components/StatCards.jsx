import { CubeIcon, StockIcon, CheckIcon, ClockIcon } from './icons.jsx';

const CARDS = [
  { key: 'bins', label: 'Total Bins', icon: CubeIcon, tint: 'blue' },
  { key: 'stock', label: 'Total Stock', icon: StockIcon, tint: 'green', suffix: ' units' },
  { key: 'ops', label: 'Successful Ops', icon: CheckIcon, tint: 'purple' },
  { key: 'updated', label: 'Last Updated', icon: ClockIcon, tint: 'orange' },
];

export default function StatCards({ totalBins, totalStock, appliedOps, lastUpdated }) {
  const values = {
    bins: totalBins,
    stock: totalStock.toLocaleString('en-US'),
    ops: appliedOps.toLocaleString('en-US'),
    updated: lastUpdated,
  };
  return (
    <div className="stat-grid">
      {CARDS.map(({ key, label, icon: Icon, tint, suffix }) => (
        <div className="stat-card" key={key}>
          <div className={`stat-icon tint-${tint}`}><Icon width={22} height={22} /></div>
          <div>
            <div className="stat-label">{label}</div>
            <div className="stat-value">
              {values[key]}
              {suffix ? <span className="stat-suffix">{suffix}</span> : null}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
