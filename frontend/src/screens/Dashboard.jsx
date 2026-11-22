import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

/** Running table sessions with the time limit; Manager / Owner can extend. */
function TableSessions({ user, notify }) {
  const [d, setD] = useState(null);
  const canExtend = user && user.permissions.includes('session.extend');
  const load = () => api('/tables/sessions').then(setD).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  if (!d) return null;
  async function extend(s) {
    try { await api(`/orders/${s.order_id}/extend`, { method: 'POST', body: { minutes: d.extendMin } });
      notify(`Table ${s.table_label}: +${d.extendMin} min`); load(); }
    catch (e) { notify(e.message, true); }
  }
  const label = { overdue: 'Over the limit', ending: 'Ending soon', ok: 'Running', billed: 'Waiting to pay' };
  const chip = { overdue: 'overdue', ending: 'ending', ok: 'served', billed: 'placed' };
  return (
    <div className="panel" style={{ marginTop: 20 }}>
      <h2 style={{ marginTop: 0 }}>Table sessions</h2>
      <p className="meta" style={{ marginTop: -6 }}>A table session runs from seating the guests to payment. Limit {d.maxMin} min; alert {d.warnMin} min before. An over-limit table takes no new KOTs until it is extended (+{d.extendMin} min, logged) or paid.</p>
      {d.sessions.length ? (
        <div className="tablewrap"><table><thead><tr><th>Table</th><th>Captain</th><th>Seated</th><th className="right">Used</th><th className="right">Left</th><th>State</th><th /></tr></thead><tbody>
          {d.sessions.map((s) => (
            <tr key={s.order_id}>
              <td><b>{s.table_label}</b> <span className="meta">order {s.order_id}</span></td>
              <td>{s.captain}</td>
              <td className="num">{s.created_at.slice(11, 16)}</td>
              <td className="right num">{s.minutes_used} min</td>
              <td className="right num">{s.minutes_left === null ? '–' : s.minutes_left < 0 ? `−${-s.minutes_left} min` : `${s.minutes_left} min`}</td>
              <td><span className={`chip ${chip[s.state]}`}>{label[s.state]}</span>{s.extended_by && <span className="meta"> · extended by {s.extended_by}</span>}</td>
              <td className="right">{canExtend && s.state !== 'billed' && (s.state === 'overdue' || s.state === 'ending') &&
                <button className="btn small" onClick={() => extend(s)}>Extend +{d.extendMin} min</button>}</td>
            </tr>))}
        </tbody></table></div>) : <div className="empty">No tables seated right now</div>}
    </div>
  );
}

/** Owner / Manager: today at a glance. Refreshes every 15 seconds. */
export default function Dashboard({ user, notify }) {
  const [d, setD] = useState(null);
  const load = () => api('/dashboard/today').then(setD).catch((e) => notify(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  if (!d) return <div className="empty">Loading today's numbers…</div>;

  const maxHour = Math.max(1, ...d.hourly.map((h) => h.revenue));
  const hours = Array.from({ length: 13 }, (_, i) => i + 11);            // 11:00 - 23:00
  const byHour = new Map(d.hourly.map((h) => [h.hour, h]));
  const payTotal = d.methods.reduce((s, m) => s + m.total, 0) || 1;
  const cashDiff = d.closings.reduce((s, c) => s + Number(c.difference), 0);

  return (
    <>
      <h1>Today</h1>
      <p className="lead">Live numbers for {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}. Updates on its own every few seconds.</p>
      <div className="stats">
        <div className="stat"><b className="num">{rupees(d.revenue)}</b><span>Revenue (paid bills)</span></div>
        <div className="stat"><b className="num">{d.paidBills}</b><span>Bills paid</span></div>
        <div className="stat"><b className="num">{rupees(Math.round(d.avgBill))}</b><span>Average bill</span></div>
        <div className="stat"><b className="num">{d.openOrders + d.awaitingPayment}</b><span>Tables / orders running</span></div>
        <div className="stat"><b className="num">{d.kitchenPending}</b><span>Items in the kitchen</span></div>
        <div className={`stat ${d.pendingApprovals ? 'alert' : ''}`}><b className="num">{d.pendingApprovals}</b><span>Waiting for approval</span></div>
        <div className={`stat ${d.discounts.count ? 'alert' : ''}`}><b className="num">{rupees(d.discounts.total)}</b><span>{d.discounts.count} discount(s) given</span></div>
        <div className={`stat ${d.voids ? 'alert' : ''}`}><b className="num">{d.voids}</b><span>Bills voided</span></div>
      </div>

      <TableSessions user={user} notify={notify} />

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Sales by hour</h2>
          <div className="hours">
            {hours.map((h) => {
              const v = byHour.get(h);
              return (
                <div key={h} className="hbar" title={v ? `${v.bills} bill(s), ${rupees(v.revenue)}` : 'No sales'}>
                  <i style={{ height: `${v ? Math.max(4, (v.revenue / maxHour) * 100) : 0}%` }} />
                  <span>{h > 12 ? h - 12 : h}{h >= 12 ? 'p' : 'a'}</span>
                </div>);
            })}
          </div>
          <h2>Payment methods</h2>
          {d.methods.length ? (
            <>
              <div className="splitbar">{d.methods.map((m) => <i key={m.method} className={m.method} style={{ width: `${(m.total / payTotal) * 100}%` }} />)}</div>
              <div className="row" style={{ marginTop: 8 }}>{d.methods.map((m) => (
                <span key={m.method} className="meta"><span className={`dot ${m.method}`} /> {m.method.toUpperCase()} {rupees(m.total)} ({m.n})</span>))}</div>
            </>) : <div className="meta">No payments yet today.</div>}
        </div>

        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Top dishes today</h2>
          {d.topDishes.length ? (
            <table><tbody>{d.topDishes.map((t, i) => (
              <tr key={i}><td><b>{i + 1}.</b> {t.name.replace(/^The /, '')} <span className="chip">{t.size}</span></td>
                <td className="right num">{t.qty} sold</td><td className="right num">{rupees(t.revenue)}</td></tr>))}
            </tbody></table>) : <div className="meta">Nothing billed yet today.</div>}
        </div>
      </div>

      <div className="grid2" style={{ marginTop: 20 }}>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Low stock</h2>
          {d.lowStock.length ? (
            <table><tbody>{d.lowStock.map((s) => (
              <tr key={s.id}><td>{s.name}</td><td className="right num">{(s.stock_qty / 1000).toFixed(2)} kg left</td>
                <td className="right"><span className="chip flag">reorder at {(s.reorder_level / 1000).toFixed(1)} kg</span></td></tr>))}
            </tbody></table>) : <div className="meta">Every store item is above its reorder level.</div>}
        </div>
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Cash closings today</h2>
          {d.closings.length ? (
            <>
              <table><tbody>{d.closings.map((c) => (
                <tr key={c.id}><td>{c.cashier}</td><td className="meta num">{c.created_at.slice(11, 16)}</td>
                  <td className="right num">expected {rupees(c.expected_cash)}</td>
                  <td className="right">{Number(c.difference) === 0 ? <span className="chip ready">matched</span>
                    : <span className="chip flag">{Number(c.difference) < 0 ? 'short' : 'over'} {rupees(Math.abs(c.difference))}</span>}</td></tr>))}
              </tbody></table>
              {cashDiff !== 0 && <p className="meta" style={{ marginBottom: 0 }}>Net difference today: <b>{rupees(cashDiff)}</b></p>}
            </>) : <div className="meta">No cashier has closed a shift yet today.</div>}
        </div>
      </div>
    </>
  );
}
