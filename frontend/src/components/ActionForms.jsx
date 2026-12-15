import { useState } from 'react';
import { submitOperation } from '../api.js';
import { DownArrowIcon, PickArrowIcon, MoveIcon } from './icons.jsx';

function Field({ label, value, onChange, type = 'text' }) {
  return (
    <>
      <label className="field-label">{label}</label>
      <input
        className="field-input"
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </>
  );
}

function ResultBanner({ result }) {
  if (!result) return null;
  const ok = result.status === 'APPLIED';
  return (
    <div className={`banner ${ok ? 'banner-green' : 'banner-red'}`}>
      {result.transaction_id}: {result.status}
      {result.replayed ? ' — retry acknowledged, applied exactly once' : ''}
      {result.reason ? ` — ${String(result.reason).toLowerCase().replaceAll('_', ' ')}` : ''}
    </div>
  );
}

function useForm(opKind, buildBody) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = buildBody();
      if (body.error) { setResult({ transaction_id: 'validation', status: 'REJECTED', reason: body.error }); return; }
      setResult(await submitOperation(opKind, body));
    } finally {
      setBusy(false);
    }
  };
  return { result, busy, submit };
}

function useFieldSync(bin, setBin, binState, setProduct, setBatch) {
  // When the selected bin changes, prefill bin code and its current batch.
  return { bin, setBin, binState, setProduct, setBatch };
}

export default function ActionForms({ bin, setBin, binState, onApplied }) {
  const [recv, setRecv] = useState({ product: 'CAP-100', batch: 'BATCH-001', qty: '50', operator: 'OP-01' });
  const [pick, setPick] = useState({ qty: '30', operator: 'OP-01', order: 'SO-10045' });
  const [mv, setMv] = useState({ to: 'B-06', qty: '20', operator: 'OP-01' });

  const recvForm = useForm('receive', () => ({
    transaction_id: `UI-R-${Date.now()}`,
    bin,
    product_id: recv.product,
    batch_id: recv.batch,
    quantity: Number(recv.qty),
    operator_id: recv.operator,
    client_ts: new Date().toISOString(),
  }));

  const pickForm = useForm('pick', () => {
    if (!binState || binState.empty) {
      return { error: `bin ${bin} is empty — nothing to pick` };
    }
    return {
      transaction_id: `UI-P-${Date.now()}`,
      bin,
      product_id: binState.product_id,
      batch_id: binState.batch_id,
      quantity: Number(pick.qty),
      order_id: pick.order || undefined,
      operator_id: pick.operator,
      client_ts: new Date().toISOString(),
    };
  });

  const moveForm = useForm('move', () => {
    if (!binState || binState.empty) {
      return { error: `bin ${bin} is empty — nothing to move` };
    }
    return {
      transaction_id: `UI-M-${Date.now()}`,
      from_bin: bin,
      to_bin: mv.to,
      product_id: binState.product_id,
      batch_id: binState.batch_id,
      quantity: Number(mv.qty),
      operator_id: mv.operator,
      client_ts: new Date().toISOString(),
    };
  });

  return (
    <div className="action-grid">
      <section className="card action-card">
        <div className="action-head">
          <div className="stat-icon tint-green"><DownArrowIcon width={20} height={20} /></div>
          <div>
            <h3 className="card-title plain">Receive Inventory</h3>
            <p className="card-sub">Add new stock to a bin</p>
          </div>
        </div>
        <form className="action-form" onSubmit={recvForm.submit}>
          <Field label="Bin Code" value={bin} onChange={setBin} />
          <Field label="Product ID" value={recv.product} onChange={(v) => setRecv({ ...recv, product: v })} />
          <Field label="Batch ID" value={recv.batch} onChange={(v) => setRecv({ ...recv, batch: v })} />
          <Field label="Quantity" type="number" min="1" value={recv.qty} onChange={(v) => setRecv({ ...recv, qty: v })} />
          <Field label="Operator ID" value={recv.operator} onChange={(v) => setRecv({ ...recv, operator: v })} />
          <button className="btn btn-green" disabled={recvForm.busy}>
            <DownArrowIcon width={16} height={16} /> Receive
          </button>
          <ResultBanner result={recvForm.result} />
        </form>
      </section>

      <section className="card action-card">
        <div className="action-head">
          <div className="stat-icon tint-blue"><PickArrowIcon width={20} height={20} /></div>
          <div>
            <h3 className="card-title plain">Pick Inventory</h3>
            <p className="card-sub">Remove stock from a bin</p>
          </div>
        </div>
        <form className="action-form" onSubmit={pickForm.submit}>
          <Field label="Bin Code" value={bin} onChange={setBin} />
          {binState && !binState.empty ? (
            <p className="field-hint">
              Picking <b>{binState.product_id} / {binState.batch_id}</b> (single-batch bin)
            </p>
          ) : (
            <p className="field-hint">Bin is empty — nothing to pick.</p>
          )}
          <Field label="Quantity" type="number" min="1" value={pick.qty} onChange={(v) => setPick({ ...pick, qty: v })} />
          <Field label="Operator ID" value={pick.operator} onChange={(v) => setPick({ ...pick, operator: v })} />
          <Field label="Order ID (optional)" value={pick.order} onChange={(v) => setPick({ ...pick, order: v })} />
          <button className="btn btn-blue" disabled={pickForm.busy}>
            <PickArrowIcon width={16} height={16} /> Pick
          </button>
          <ResultBanner result={pickForm.result} />
        </form>
      </section>

      <section className="card action-card">
        <div className="action-head">
          <div className="stat-icon tint-purple"><MoveIcon width={20} height={20} /></div>
          <div>
            <h3 className="card-title plain">Move Inventory</h3>
            <p className="card-sub">Transfer stock between bins</p>
          </div>
        </div>
        <form className="action-form" onSubmit={moveForm.submit}>
          <Field label="From Bin" value={bin} onChange={setBin} />
          <Field label="To Bin" value={mv.to} onChange={(v) => setMv({ ...mv, to: v })} />
          {binState && !binState.empty ? (
            <p className="field-hint">
              Moving <b>{binState.product_id} / {binState.batch_id}</b>
            </p>
          ) : (
            <p className="field-hint">From-bin is empty — nothing to move.</p>
          )}
          <Field label="Quantity" type="number" min="1" value={mv.qty} onChange={(v) => setMv({ ...mv, qty: v })} />
          <Field label="Operator ID" value={mv.operator} onChange={(v) => setMv({ ...mv, operator: v })} />
          <button className="btn btn-purple" disabled={moveForm.busy}>
            <MoveIcon width={16} height={16} /> Move
          </button>
          <ResultBanner result={moveForm.result} />
        </form>
      </section>
    </div>
  );
}
