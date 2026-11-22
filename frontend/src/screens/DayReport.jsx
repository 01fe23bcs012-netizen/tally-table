import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const hm = (h) => (h ? `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m` : '—');
const mins = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`) : '—');
const secs = (s) => (!s ? '—' : s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`);
const kg = (g) => `${(g / 1000).toFixed(2)} kg`;

/** Owner / Manager: everything about one day on a single printable page. */
export default function DayReport({ notify }) {
  const [day, setDay] = useState(today());
  const [r, setR] = useState(null);
  useEffect(() => { setR(null); api(`/reports/day?day=${day}`).then(setR).catch((e) => notify(e.message, true)); }, [day]);

  function print() {
    document.body.classList.add('print-report');
    const done = () => { document.body.classList.remove('print-report'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 2000);
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
        <h1 style={{ margin: 0 }}>Day report</h1>
        <div className="row">
          <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
          <button className="btn" disabled={!r} onClick={print}>Print / save as PDF</button>
        </div>
      </div>
      <p className="lead">Everything that happened on one day. A reminder arrives every evening when today's report is ready.</p>
      {!r ? <div className="empty">Building the report…</div> : (
        <div className="report">
          <div className="report-head">
            <b>TallyTable · Day report</b>
            <span>{new Date(`${r.day}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
          </div>

          <div className={`chain ${r.flags.length ? 'bad' : 'ok'}`} style={{ display: 'block' }}>
            {r.flags.length ? (<><div style={{ marginBottom: 6 }}>{r.flags.length} thing(s) to check</div>
              <ul style={{ margin: 0, paddingLeft: 20, fontWeight: 500 }}>{r.flags.map((f) => <li key={f}>{f}</li>)}</ul></>)
              : 'Nothing flagged today.'}
          </div>

          <h2>Money</h2>
          <div className="stats">
            <div className="stat"><b className="num">{rupees(r.money.revenue)}</b><span>Revenue</span></div>
            <div className="stat"><b className="num">{r.money.paidBills}</b><span>Bills paid</span></div>
            <div className="stat"><b className="num">{rupees(Math.round(r.money.avgBill))}</b><span>Average bill</span></div>
            <div className="stat"><b className="num">{rupees(r.money.tax)}</b><span>GST collected</span></div>
            {r.money.methods.map((m) => <div key={m.method} className="stat"><b className="num">{rupees(m.total)}</b><span>{m.method.toUpperCase()} ({m.n})</span></div>)}
          </div>

          <h2>Orders and tables</h2>
          <div className="stats">
            <div className="stat"><b className="num">{r.orders.total}</b><span>Orders</span></div>
            <div className="stat"><b className="num">{r.orders.dineIn}</b><span>Dine-in tables</span></div>
            <div className="stat"><b className="num">{r.orders.takeaway}</b><span>Takeaway</span></div>
            <div className="stat"><b className="num">{r.orders.delivery}</b><span>Delivery</span></div>
          </div>
          {r.topDishes.length > 0 && (<table className="rtable"><thead><tr><th>Top dishes</th><th className="right">Sold</th><th className="right">Revenue</th></tr></thead>
            <tbody>{r.topDishes.map((t, i) => <tr key={i}><td>{t.name.replace(/^The /, '')} ({t.size})</td><td className="right num">{t.qty}</td><td className="right num">{rupees(t.revenue)}</td></tr>)}</tbody></table>)}

          <h2>Staff</h2>
          <div className="tablewrap"><table className="rtable">
            <thead><tr><th>Name</th><th>Role</th><th className="right">Clocked</th><th className="right">Seen on camera</th><th className="right">Phone use</th><th className="right">Work done</th></tr></thead>
            <tbody>{r.staff.map((s) => (
              <tr key={s.id}>
                <td>{s.name}{s.unverified ? <span className="chip flag" style={{ marginLeft: 6 }}>unverified</span> : null}</td><td>{s.role}</td>
                <td className="right num">{hm(s.hours)}{s.first_in ? <div className="meta">from {s.first_in.slice(11, 16)}</div> : null}</td>
                <td className="right num">{mins(s.seen_minutes)}</td>
                <td className="right num">{s.phone_times ? `${s.phone_times}× · ${secs(s.phone_seconds)}` : '—'}</td>
                <td className="right">{[s.orders_taken && `${s.orders_taken} orders`, s.cancellations && `${s.cancellations} cancels`,
                  s.bills_made && `${s.bills_made} bills`, s.discount_given && `${rupees(s.discount_given)} discount`].filter(Boolean).join(' · ') || '—'}</td>
              </tr>))}
            </tbody></table></div>

          <h2>Discounts, voids and cancellations</h2>
          {r.discounts.length + r.voids.length + r.cancels.length === 0 ? <p className="meta">None today.</p> : (
            <table className="rtable"><tbody>
              {r.discounts.map((x) => <tr key={`d${x.id}`}><td>Discount · bill {x.id}</td><td>{x.cashier}</td><td>{x.discount_reason}</td><td className="right num">{rupees(x.discount)}</td></tr>)}
              {r.voids.map((x) => <tr key={`v${x.id}`}><td>Void · bill {x.id}{x.voided_after_payment ? ' (after payment)' : ''}</td><td>{x.cashier}</td><td /><td className="right num">{rupees(x.total)}</td></tr>)}
              {r.cancels.map((x) => <tr key={`c${x.id}`}><td>Cancel · {x.item} ({x.status_at_request})</td><td>{x.captain}</td><td>{x.reason}</td><td className="right num">{rupees(x.value)}</td></tr>)}
            </tbody></table>)}

          <h2>Cash, stock and camera</h2>
          <table className="rtable"><tbody>
            {r.cash.map((c, i) => <tr key={i}><td>Cash closing · {c.cashier}</td><td className="num">expected {rupees(c.expected_cash)}, counted {rupees(c.counted_cash)}</td>
              <td className="right">{Number(c.difference) === 0 ? <span className="chip ready">matched</span> : <span className="chip flag">{rupees(c.difference)}</span>}</td></tr>)}
            {!r.cash.length && <tr><td>Cash closing</td><td className="meta">No cashier closed a shift</td><td /></tr>}
            <tr><td>Stock</td><td className="num">received {kg(r.stock.received)} · used by bills {kg(r.stock.sold)} · wasted {kg(r.stock.wasted)}</td>
              <td className="right">{r.stock.low.length ? <span className="chip flag">{r.stock.low.length} low</span> : <span className="chip ready">OK</span>}</td></tr>
            <tr><td>Kitchen pass camera</td><td className="num">{r.camera.foodOut} plates seen leaving · {r.camera.served} items marked served</td>
              <td className="right">{r.camera.foodOut - r.camera.served >= 2 ? <span className="chip flag">check</span> : <span className="chip ready">OK</span>}</td></tr>
            <tr><td>Served but not billed</td><td className="num">{r.unbilled.lines} line(s) · {rupees(r.unbilled.value)}</td>
              <td className="right">{r.unbilled.lines ? <span className="chip flag">check</span> : <span className="chip ready">OK</span>}</td></tr>
          </tbody></table>
          <p className="meta report-foot">Generated {new Date(r.generatedAt).toLocaleString('en-IN')} · camera figures are leads to check, not proof.</p>
        </div>)}
    </>
  );
}
