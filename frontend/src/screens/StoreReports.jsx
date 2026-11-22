import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

const kg = (g) => (Number(g || 0) / 1000).toFixed(2);

/** The report table, shared by the Manager view and the Storekeeper preview. */
export function StoreReportTable({ report, compact = false }) {
  const [all, setAll] = useState(false);
  const active = report.rows.filter((r) => r.received || r.sold || r.issued || r.wasted || r.expectedUse);
  const rows = all ? report.rows : active;
  return (
    <>
    {!compact && (
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="meta">{all ? `All ${report.rows.length} store items` : `${active.length} items moved or used today`} · quantities in kg</span>
        <button className="btn ghost small" onClick={() => setAll(!all)}>{all ? 'Show only items that moved' : 'Show all items'}</button>
      </div>)}
    <div className="tablewrap" style={compact ? { maxHeight: 260 } : null}>
      <table>
        <thead><tr>
          <th>Store item</th><th className="right">Opening (kg)</th><th className="right">Received</th>
          <th className="right">Sold (recipes)</th><th className="right">Wasted</th><th className="right">Closing</th>
          {!compact && <><th className="right">Issued to kitchen</th><th className="right">Cooked (recipes)</th><th>Kitchen check</th></>}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ingredientId} style={r.alert && !compact ? { background: 'var(--chili-soft)' } : null}>
              <td>{r.name}</td>
              <td className="right num">{kg(r.opening)}</td><td className="right num">{kg(r.received)}</td>
              <td className="right num">{kg(r.sold)}</td><td className="right num">{kg(r.wasted)}</td>
              <td className="right num"><b>{kg(r.closing)}</b></td>
              {!compact && <>
                <td className="right num">{kg(r.issued)}</td>
                <td className="right num">{kg(r.expectedUse)}</td>
                <td>{r.alert
                  ? <span className="chip flag">{r.expectedUse ? `${r.variancePct}% more issued than used` : 'Issued, but no dish used it'}</span>
                  : r.issued && r.variance < 0 ? <span className="chip">Less issued than cooked</span>
                  : r.issued ? <span className="chip ready">Matches</span>
                  : r.expectedUse - r.sold > 0.5 ? <span className="chip preparing">{kg(r.expectedUse - r.sold)} kg cooked, not billed yet</span>
                  : r.sold ? <span className="chip ready">All billed</span> : ''}</td>
              </>}
            </tr>))}
          {!rows.length && <tr><td colSpan={8} className="empty">No stock movement today</td></tr>}
        </tbody>
      </table>
    </div>
    </>
  );
}

/** Manager / Owner: request today's report and read the ones sent back. */
export default function StoreReports({ user, notify }) {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(null);
  const canRequest = user.permissions.includes('store_report.request');
  const load = () => api('/store-reports').then(setList).catch((e) => notify(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);

  async function request() {
    try { await api('/store-reports/request', { method: 'POST' }); notify('Request sent to the Storekeeper'); load(); }
    catch (e) { notify(e.message, true); }
  }
  async function view(id) {
    try {
      setOpen(await api(`/store-reports/${id}`)); load();
      window.dispatchEvent(new Event('tt-unread-refresh'));   // clear the menu badge
    } catch (e) { notify(e.message, true); }
  }
  const waiting = list.find((x) => x.status === 'pending');

  if (open) {
    const t = open.report.totals;
    return (
      <>
        <button className="btn ghost small" onClick={() => setOpen(null)} style={{ marginBottom: 14 }}>Back to all reports</button>
        <h1>Store report · {open.report_date}</h1>
        <p className="lead">Sent by {open.sent_by_name} at {open.sent_at.slice(11, 16)}, requested by {open.requested_by_name}.
          The numbers were frozen when the report was sent.</p>
        {open.note && <div className="panel" style={{ marginBottom: 14 }}><b>Note from the store:</b> {open.note}</div>}
        <div className="stats">
          <div className="stat"><b className="num">{t.orders}</b><span>Orders cooked</span></div>
          <div className="stat"><b className="num">{t.dishes}</b><span>Dishes cooked</span></div>
          <div className="stat"><b className="num">{kg(t.received)} kg</b><span>Received</span></div>
          <div className="stat"><b className="num">{kg(t.sold)} kg</b><span>Used by sold dishes</span></div>
          <div className="stat"><b className="num">{kg(t.issued)} kg</b><span>Issued to kitchen</span></div>
          <div className="stat"><b className="num">{kg(t.wasted)} kg</b><span>Wasted</span></div>
          <div className={`stat ${t.alerts ? 'alert' : ''}`}><b className="num">{t.alerts}</b><span>Items with unexplained use</span></div>
        </div>
        <h2>Item by item</h2>
        <StoreReportTable report={open.report} />
      </>
    );
  }

  return (
    <>
      <h1>Store reports</h1>
      <p className="lead">Ask the Storekeeper for today's stock report. It compares what was issued to the kitchen with what the sold dishes should have used.</p>
      {canRequest && (
        <div className="row" style={{ marginBottom: 18 }}>
          <button className="btn" disabled={!!waiting} onClick={request}>Request today's store report</button>
          {waiting && <span className="chip preparing">Waiting for the Storekeeper since {waiting.requested_at.slice(11, 16)}</span>}
        </div>)}
      {list.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>Day</th><th>Status</th><th>Requested by</th><th>Sent by</th><th>Unexplained items</th><th /></tr></thead>
          <tbody>{list.map((x) => (
            <tr key={x.id} style={x.status === 'sent' && !x.seen_at ? { fontWeight: 600 } : null}>
              <td className="num">{x.report_date}</td>
              <td>{x.status === 'pending' ? <span className="chip preparing">Waiting</span>
                : !x.seen_at ? <span className="chip placed">New</span> : <span className="chip ready">Received</span>}</td>
              <td>{x.requested_by_name}</td><td>{x.sent_by_name || '—'}</td>
              <td>{x.status === 'sent' ? (Number(x.alerts) ? <span className="chip flag">{x.alerts}</span> : '0') : ''}</td>
              <td className="right">{x.status === 'sent' && <button className="btn small" onClick={() => view(x.id)}>Open</button>}</td>
            </tr>))}
          </tbody></table></div>
      ) : <div className="empty">No store reports yet.</div>}
    </>
  );
}

/** Storekeeper: pop-up that appears on any screen when the Manager asks for the report. */
export function StoreRequestPopup({ notify }) {
  const [req, setReq] = useState(null);
  const [preview, setPreview] = useState(null);
  const [note, setNote] = useState('');
  const [later, setLater] = useState(null);     // request id the storekeeper postponed
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const poll = () => api('/store-reports/pending').then((rows) => {
      const next = rows.find((r) => r.id !== later) || null;
      setReq((cur) => (cur && next && cur.id === next.id ? cur : next));
    }).catch(() => {});
    poll();
    const t = setInterval(poll, 8000);
    return () => clearInterval(t);
  }, [later]);
  useEffect(() => { if (req) api('/store-reports/preview').then(setPreview).catch(() => {}); }, [req]);

  // "Later" hides it for 5 minutes, then it comes back
  useEffect(() => { if (later) { const t = setTimeout(() => setLater(null), 5 * 60 * 1000); return () => clearTimeout(t); } }, [later]);

  if (!req) return null;
  async function send() {
    setBusy(true);
    try {
      await api(`/store-reports/${req.id}/send`, { method: 'POST', body: { note } });
      notify(`Today's report sent to ${req.requested_by_name}`);
      setReq(null); setNote(''); setPreview(null);
    } catch (e) { notify(e.message, true); }
    setBusy(false);
  }

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="srq-title">
      <div className="modal">
        <div className="bell" aria-hidden="true" />
        <h2 id="srq-title" style={{ marginTop: 0 }}>{req.requested_by_name} asked for today's store report</h2>
        <p className="lead" style={{ marginBottom: 12 }}>Requested at {req.requested_at.slice(11, 16)}. Check the numbers, add a note if something is off, and send it.</p>
        {preview ? <StoreReportTable report={preview} compact /> : <div className="empty">Preparing today's numbers…</div>}
        <label className="field" style={{ marginTop: 12 }}>Note for the Manager (optional)
          <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 2 kg tomatoes spoiled, recorded as wastage" />
        </label>
        <div className="row" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={() => { setLater(req.id); setReq(null); }}>Later</button>
          <button className="btn" disabled={busy} onClick={send}>Send today's report</button>
        </div>
      </div>
    </div>
  );
}
