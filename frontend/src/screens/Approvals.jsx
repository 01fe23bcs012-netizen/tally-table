import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

export default function Approvals({ notify }) {
  const [cancels, setCancels] = useState([]);
  const [bills, setBills] = useState([]);
  const [cooked, setCooked] = useState({});
  const load = () => {
    api('/cancellations').then(setCancels).catch((e) => notify(e.message, true));
    api('/approvals').then(setBills).catch((e) => notify(e.message, true));
  };
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);

  async function decideCancel(c, approve) {
    try {
      await api(`/cancellations/${c.id}/decide`, { method: 'POST', body: { approve, cooked: !!cooked[c.id] } });
      notify(approve ? 'Cancellation approved' : 'Cancellation rejected'); load();
    } catch (e) { notify(e.message, true); }
  }
  async function decideBill(a, approve) {
    try {
      await api(`/approvals/${a.id}/decide`, { method: 'POST', body: { approve } });
      notify(`${a.kind === 'void' ? 'Void' : 'Discount'} ${approve ? 'approved' : 'rejected'}`); load();
    } catch (e) { notify(e.message, true); }
  }

  return (
    <>
      <h1>Approvals</h1>
      <p className="lead">You cannot approve your own requests. Every decision is written to the audit log.</p>
      <h2>Item cancellations</h2>
      {cancels.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>Item</th><th>Asked by</th><th>Kitchen status when asked</th><th>Reason</th><th>Food already made?</th><th /></tr></thead>
          <tbody>{cancels.map((c) => (
            <tr key={c.id}>
              <td>{c.qty} × {c.item_name} ({c.size})<br /><span className="num">{rupees(c.value)}</span> · order {c.order_id}</td>
              <td>{c.requested_by_name}</td>
              <td><span className={`chip ${c.status_at_request}`}>{c.status_at_request}</span>{c.flagged ? <span className="chip flag" style={{ marginLeft: 6 }}>after cooking</span> : null}</td>
              <td>{c.reason}</td>
              <td>{c.status_at_request === 'preparing'
                ? <label><input type="checkbox" checked={!!cooked[c.id]} onChange={(e) => setCooked({ ...cooked, [c.id]: e.target.checked })} /> yes, wasted</label>
                : c.flagged ? 'yes' : 'no'}</td>
              <td className="right" style={{ whiteSpace: 'nowrap' }}>
                <button className="btn small" onClick={() => decideCancel(c, true)}>Approve</button>{' '}
                <button className="btn small ghost" onClick={() => decideCancel(c, false)}>Reject</button>
              </td>
            </tr>))}
          </tbody></table></div>
      ) : <div className="empty">No cancellations waiting</div>}

      <h2>Voids and discounts</h2>
      {bills.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>Bill</th><th>Request</th><th>Asked by</th><th>Reason</th><th>Bill status</th><th /></tr></thead>
          <tbody>{bills.map((a) => (
            <tr key={a.id}>
              <td>{a.bill_id} · <span className="num">{rupees(a.total)}</span></td>
              <td>{a.kind === 'void' ? 'Void bill' : `${a.amount}% discount`}</td>
              <td>{a.requested_by_name}</td><td>{a.reason}</td>
              <td><span className={`chip ${a.bill_status === 'paid' ? 'flag' : ''}`}>{a.bill_status}{a.kind === 'void' && a.bill_status === 'paid' ? ' - already paid' : ''}</span></td>
              <td className="right" style={{ whiteSpace: 'nowrap' }}>
                <button className="btn small" onClick={() => decideBill(a, true)}>Approve</button>{' '}
                <button className="btn small ghost" onClick={() => decideBill(a, false)}>Reject</button>
              </td>
            </tr>))}
          </tbody></table></div>
      ) : <div className="empty">No voids or discounts waiting</div>}
    </>
  );
}
