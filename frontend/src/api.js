// Thin fetch helpers over the API (proxied by Vite in dev).
export async function getInventoryList() {
  const res = await fetch('/inventory');
  if (!res.ok) throw new Error(`GET /inventory ${res.status}`);
  return res.json();
}

export async function getRecentTransactions(limit = 8) {
  const res = await fetch(`/transactions?limit=${limit}`);
  if (!res.ok) throw new Error(`GET /transactions ${res.status}`);
  return res.json();
}

export async function getBinLedger(bin, limit = 200) {
  const res = await fetch(`/transactions/${encodeURIComponent(bin)}?limit=${limit}`);
  if (!res.ok) throw new Error(`GET /transactions/${bin} ${res.status}`);
  return res.json();
}

/** Submit a receive/pick/move. Returns the parsed API response. */
export async function submitOperation(kind, body) {
  const res = await fetch(`/inventory/${kind}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (res.status === 400) return { status: 'INVALID', reason: json.error };
  return json;
}

export function fmtTime(value) {
  if (!value) return '--:--:--';
  return new Date(value).toLocaleTimeString('en-GB', { hour12: false });
}
