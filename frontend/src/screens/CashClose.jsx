import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

/** Cashier: count the drawer and close the shift. Mismatches alert the Owner and Manager. */
export default function CashClose({ notify }) {
  const [s, setS] = useState(null);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [history, setHistory] = useState([]);
  const load = () => {
    api('/cash/summary').then(setS).catch((e) => notify(e.message, true));
    api('/cash/closings?days=7').then(setHistory).catch(() => {});
  };
  useEffect(() => { load(); }, []);
  if (!s) return <div className="empty">Loading…</div>;

  const diff = counted === '' ? null : Math.round((Number(counted) - s.cash.total) * 100) / 100;
  async function close() {
    try {
      const r = await api('/cash/close', { method: 'POST', body: { counted: +counted, note } });
      notify(r.difference === 0 ? 'Shift closed - cash matches' : `Shift closed - difference ${rupees(r.difference)} reported to the Owner and Manager`);
      setCounted(''); setNote(''); load();
    } catch (e) { notify(e.message, true); }
  }

  return (
    <>
      <h1>Close my shift</h1>
      <p className="lead">Count the cash in your drawer and enter it below. The system already knows how much cash you received since {s.since.slice(11, 16) === '00:00' ? 'the start of today' : s.since.slice(11, 16)}. Any difference needs a note and is reported to the Owner and Manager.</p>
      <div className="stats">
        <div className="stat"><b className="num">{rupees(s.cash.total)}</b><span>Cash expected ({s.cash.n} bills)</span></div>
        <div className="stat"><b className="num">{rupees(s.card.total)}</b><span>Card ({s.card.n})</span></div>
        <div className="stat"><b className="num">{rupees(s.upi.total)}</b><span>UPI ({s.upi.n})</span></div>
        <div className="stat"><b className="num">{s.bills}</b><span>Payments this shift</span></div>
      </div>
      <div className="panel" style={{ marginTop: 16, maxWidth: 560 }}>
        <label className="field">Cash counted in the drawer (₹)
          <input type="number" min="0" step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0.00" style={{ fontSize: 20 }} /></label>
        {diff !== null && (diff === 0
          ? <div className="chain ok" style={{ marginTop: 12 }}>Matches exactly.</div>
          : <div className="chain bad" style={{ marginTop: 12 }}>{diff < 0 ? 'Short' : 'Over'} by {rupees(Math.abs(diff))}</div>)}
        {diff !== null && diff !== 0 && (
          <label className="field" style={{ marginTop: 8 }}>What happened? (required)
            <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. gave wrong change to table 4" /></label>)}
        <button className="btn big" style={{ marginTop: 14 }} disabled={counted === '' || (diff !== 0 && !note.trim())} onClick={close}>Close shift</button>
      </div>
      <h2>My recent closings</h2>
      {history.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>When</th><th className="right">Expected</th><th className="right">Counted</th><th>Result</th><th>Note</th></tr></thead>
          <tbody>{history.map((c) => (
            <tr key={c.id}><td className="num">{c.created_at.slice(0, 16)}</td><td className="right num">{rupees(c.expected_cash)}</td>
              <td className="right num">{rupees(c.counted_cash)}</td>
              <td>{Number(c.difference) === 0 ? <span className="chip ready">matched</span> : <span className="chip flag">{rupees(c.difference)}</span>}</td>
              <td>{c.note || ''}</td></tr>))}
          </tbody></table></div>) : <div className="empty">No closings yet.</div>}
    </>
  );
}
