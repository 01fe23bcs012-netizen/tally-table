import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Stock({ user, notify }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ ingredientId: '', kind: 'issue', qty: '' });
  const canRecord = user.permissions.includes('stock.record');
  const load = () => api('/stock').then(setRows).catch((e) => notify(e.message, true));
  useEffect(() => { load(); }, []);

  async function setLevel(r) {
    const kgv = window.prompt(`Alert when ${r.name} falls below how many kg?`, (r.reorder_level / 1000).toString());
    if (kgv === null) return;
    try { await api(`/stock/${r.id}/reorder`, { method: 'PATCH', body: { reorderLevel: Math.round(Number(kgv) * 1000) } }); notify('Reorder level saved'); load(); }
    catch (e) { notify(e.message, true); }
  }
  const lowCount = rows.filter((r) => Number(r.stock_qty) < Number(r.reorder_level)).length;
  const sorted = [...rows].sort((a, b) => (a.stock_qty / a.reorder_level) - (b.stock_qty / b.reorder_level));

  async function save(e) {
    e.preventDefault();
    try {
      await api('/stock', { method: 'POST', body: { ingredientId: +form.ingredientId, kind: form.kind, qty: +form.qty } });
      notify('Stock movement recorded'); setForm({ ...form, qty: '' }); load();
    } catch (err) { notify(err.message, true); }
  }

  return (
    <>
      <h1>Stock</h1>
      <p className="lead">Stock goes down automatically when a bill is created, using each dish's recipe. Record deliveries and spoiled stock here. "Issued to kitchen" is only a record of what you handed over; it is checked against what was cooked.</p>
      {canRecord && (
        <form className="panel row" style={{ marginBottom: 16, alignItems: 'end' }} onSubmit={save}>
          <label className="field">Ingredient
            <select value={form.ingredientId} onChange={(e) => setForm({ ...form, ingredientId: e.target.value })} required>
              <option value="">Choose…</option>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></label>
          <label className="field">Movement
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              <option value="receive">Received from supplier (adds stock)</option><option value="wastage">Spoiled / wasted (removes stock)</option><option value="issue">Issued to kitchen (record only)</option>
            </select></label>
          <label className="field">Quantity (g)<input type="number" min="1" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} required style={{ width: 120 }} /></label>
          <button className="btn" type="submit">Record</button>
        </form>)}
      {lowCount > 0 && <div className="chain bad">{lowCount} item(s) below their reorder level - shown first.</div>}
      <div className="tablewrap"><table>
        <thead><tr><th>Store item</th><th className="right">In stock (kg)</th><th className="right">Received today</th>
          <th className="right">Sold today (recipes)</th><th className="right">Wasted today</th><th className="right">Issued today</th><th className="right">Reorder at</th><th /></tr></thead>
        <tbody>{sorted.map((r) => {
          const kg = (g) => (Number(g || 0) / 1000).toFixed(2);
          return (
            <tr key={r.id}><td>{r.name}</td><td className="right num"><b>{kg(r.stock_qty)}</b></td>
              <td className="right num">{kg(r.received_today)}</td><td className="right num">{kg(r.sold_today)}</td>
              <td className="right num">{kg(r.wasted_today)}</td><td className="right num">{kg(r.issued_today)}</td>
              <td className="right num">{canRecord
                ? <button className="btn ghost small" onClick={() => setLevel(r)} title="Change reorder level">{kg(r.reorder_level)}</button>
                : kg(r.reorder_level)}</td>
              <td>{r.stock_qty <= 0 ? <span className="chip flag">Out of stock</span>
                : Number(r.stock_qty) < Number(r.reorder_level) ? <span className="chip flag">Reorder</span> : <span className="chip ready">OK</span>}</td></tr>);
        })}
        </tbody></table></div>
    </>
  );
}
