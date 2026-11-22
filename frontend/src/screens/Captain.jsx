import React, { useEffect, useMemo, useState } from 'react';
import { api, rupees } from '../api.js';

const MAX_PER_LINE = 10;   // same limit as the server (MAX_QTY_PER_LINE)

// Live menu: re-read every 8 s so dishes switched off by the chef, or out of
// stock in the store, turn grey on the captain's screen by themselves.
function useLiveMenu(notify) {
  const [menu, setMenu] = useState([]);
  const load = React.useCallback(() => api('/menu').then(setMenu).catch((e) => notify(e.message, true)), [notify]);
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, [load]);
  return [menu, load];
}

/** How many more of a dish the captain may add (store plates, per-line limit). */
const roomFor = (m, inCart) => (!m.available ? 0
  : Math.min(MAX_PER_LINE, m.plates === null ? Infinity : m.plates) - inCart);

function DishStatus({ m }) {
  if (!m.available) return <div className="na-note">Not available · {m.reason === 'Switched off by the chef' ? 'chef switched it off' : 'out of stock in the store'}</div>;
  if (m.low) return <div className="lowleft">Only {m.plates} left</div>;
  return null;
}

/** Remove dishes the server says can't be made, and tell the captain why. */
function dropUnavailable(err, setCart, reload, notify) {
  notify(err.message, true);
  if (err.unavailable) setCart((c) => { const n = { ...c }; for (const u of err.unavailable) delete n[u.id]; return n; });
  reload();
}

export function NewOrder({ notify }) {
  const [menu, reloadMenu] = useLiveMenu(notify);
  const [tables, setTables] = useState([]);
  const [type, setType] = useState('dine_in');
  const [tableId, setTableId] = useState('');
  const [cart, setCart] = useState({});           // menuItemId -> qty
  const [q, setQ] = useState('');

  useEffect(() => { api('/tables').then(setTables).catch(() => {}); }, []);

  const byCat = useMemo(() => menu.reduce((m, x) => ((m[x.category] ||= []).push(x), m), {}), [menu]);
  const lines = Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => ({ item: menu.find((m) => m.id === +id), qty })).filter((l) => l.item);
  const total = lines.reduce((s, l) => s + l.qty * l.item.price, 0);
  const add = (id, d) => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) }));
  const blocked = lines.filter((l) => !l.item.available);

  async function send() {
    try {
      const r = await api('/orders', { method: 'POST', body: {
        orderType: type, tableId: type === 'dine_in' ? +tableId : null,
        items: lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty })) } });
      notify(`KOT #${r.kotId} sent to the kitchen`);
      setCart({}); reloadMenu();
    } catch (e) { dropUnavailable(e, setCart, reloadMenu, notify); }
  }

  return (
    <>
      <h1>New order</h1>
      <p className="lead">Pick the items, then send the KOT. The kitchen sees it straight away.</p>
      <div className="grid2 orderlayout">
        <div className="panel">
          <input className="menusearch" placeholder="Search dishes…" value={q} onChange={(e) => setQ(e.target.value)} />
          {Object.entries(byCat).map(([cat, all]) => {
            const items = all.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));
            return items.length ? (
            <div key={cat}>
              <h2 style={{ marginTop: 6 }}>{cat}</h2>
              <table className="menutable"><tbody>
                {items.map((m) => (
                  <tr key={m.id} className={m.available ? '' : 'dish-off'}>
                    <td>{m.name} <span className="chip">{m.size}</span><DishStatus m={m} /></td>
                    <td className="right num">{rupees(m.price)}</td>
                    <td className="right" style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn ghost small" onClick={() => add(m.id, -1)} aria-label={`Remove one ${m.name}`}>−</button>
                      <span className="num" style={{ display: 'inline-block', width: 28, textAlign: 'center' }}>{cart[m.id] || 0}</span>
                      <button className="btn ghost small" disabled={roomFor(m, cart[m.id] || 0) <= 0} onClick={() => add(m.id, 1)} aria-label={`Add one ${m.name}`}>+</button>
                    </td>
                  </tr>
                ))}
              </tbody></table>
            </div>) : null;
          })}
        </div>
        <div className="panel cartpanel">
          <div className="row">
            <label className="field">Order type
              <select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="dine_in">Dine-in</option><option value="takeaway">Takeaway</option><option value="delivery">Delivery</option>
              </select>
            </label>
            {type === 'dine_in' && (
              <label className="field">Table
                <select value={tableId} onChange={(e) => setTableId(e.target.value)}>
                  <option value="">Choose…</option>
                  {tables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </label>
            )}
          </div>
          <h2>This KOT</h2>
          {lines.length ? (
            <table><tbody>
              {lines.map((l) => <tr key={l.item.id}><td>{l.qty} × {l.item.name} ({l.item.size})</td><td className="right num">{rupees(l.qty * l.item.price)}</td></tr>)}
              <tr><th>Total before tax</th><th className="right num">{rupees(total)}</th></tr>
            </tbody></table>
          ) : <div className="empty">No items yet</div>}
          {blocked.length > 0 && <p className="na-note">Remove {blocked.map((l) => l.item.name).join(', ')} - no longer available.</p>}
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn" disabled={!lines.length || blocked.length > 0 || (type === 'dine_in' && !tableId)} onClick={send}>Send KOT to kitchen</button>
          </div>
        </div>
      </div>
      {lines.length > 0 && (
        <div className="sendbar">
          <span><b>{lines.reduce((n, l) => n + l.qty, 0)} item(s)</b> · <span className="num">{rupees(total)}</span>
            {type === 'dine_in' && !tableId && <span className="sendwarn"> · choose a table above</span>}</span>
          <button className="btn" disabled={blocked.length > 0 || (type === 'dine_in' && !tableId)} onClick={send}>Send KOT</button>
        </div>)}
    </>
  );
}

export function MyOrders({ notify }) {
  const [orders, setOrders] = useState([]);
  const load = () => api('/orders?status=open&mine=1').then(setOrders).catch((e) => notify(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);

  async function serve(id) {
    try { await api(`/items/${id}/status`, { method: 'PATCH', body: { to: 'served' } }); notify('Marked as served'); load(); }
    catch (e) { notify(e.message, true); }
  }
  async function cancel(it) {
    const reason = window.prompt(`Why cancel ${it.qty} × ${it.name}?`);
    if (!reason) return;
    try {
      const r = await api(`/items/${it.id}/cancel`, { method: 'POST', body: { reason } });
      notify(r.result === 'cancelled' ? 'Item cancelled' : 'Sent to the Manager for approval');
      load();
    } catch (e) { notify(e.message, true); }
  }

  return (
    <>
      <h1>My orders</h1>
      <p className="lead">Serve items when the kitchen marks them ready. Cancelling after cooking has started needs the Manager.</p>
      {!orders.length && <div className="empty">No open orders. Start one from “New order”.</div>}
      {orders.map((o) => (
        <div className="panel" key={o.id} style={{ marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>Order {o.id} · {o.table_label || o.order_type.replace('_', ' ')}</b>
            <span className="meta num">{o.created_at.slice(11, 16)}</span>
          </div>
          <table style={{ marginTop: 8 }}><tbody>
            {o.items.map((it) => (
              <tr key={it.id}>
                <td>{it.qty} × {it.name} ({it.size})</td>
                <td><span className={`chip ${it.status}`}>{it.status}</span>{it.cancel_decision === 'pending' && <span className="chip preparing" style={{ marginLeft: 6 }}>cancel pending</span>}</td>
                <td className="right">
                  {it.status === 'ready' && <button className="btn small" onClick={() => serve(it.id)}>Serve</button>}{' '}
                  {it.status !== 'cancelled' && it.cancel_decision !== 'pending' && <button className="btn ghost small" onClick={() => cancel(it)}>Cancel…</button>}
                </td>
              </tr>
            ))}
          </tbody></table>
        </div>
      ))}
    </>
  );
}


// ---------------------------------------------------------------------
// Tables: the floor at a glance. Free tables start a new order; occupied
// tables can get more items (a new KOT round on the same order).
// ---------------------------------------------------------------------
const TSTATUS = { free: ['Free', 'ready'], occupied: ['Occupied', 'preparing'], billed: ['Waiting to pay', 'placed'] };

function Composer({ table, notify, onDone }) {
  const [menu, reloadMenu] = useLiveMenu(notify);
  const [cart, setCart] = useState({});
  const [q, setQ] = useState('');
  const shown = menu.filter((m) => !q || `${m.name} ${m.category}`.toLowerCase().includes(q.toLowerCase()));
  const lines = Object.entries(cart).filter(([, n]) => n > 0).map(([id, qty]) => ({ item: menu.find((m) => m.id === +id), qty })).filter((l) => l.item);
  const blocked = lines.filter((l) => !l.item.available);
  const overdue = table.session === 'overdue';
  const total = lines.reduce((s, l) => s + l.qty * l.item.price, 0);
  const add = (id, d) => setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) }));
  const adding = !!table.orderId;

  async function send() {
    const items = lines.map((l) => ({ menuItemId: l.item.id, qty: l.qty }));
    try {
      const r = adding
        ? await api(`/orders/${table.orderId}/kots`, { method: 'POST', body: { items } })
        : await api('/orders', { method: 'POST', body: { orderType: 'dine_in', tableId: table.id, items } });
      notify(`KOT #${r.kotId} sent for table ${table.label}`);
      onDone();
    } catch (e) { dropUnavailable(e, setCart, reloadMenu, notify); }
  }

  return (
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b style={{ fontSize: 17 }}>{adding ? `Add items · Table ${table.label} · order ${table.orderId}` : `New order · Table ${table.label}`}</b>
        <button className="btn ghost small" onClick={onDone}>Close</button>
      </div>
      {adding && table.minutesLeft !== null && (
        <p className={overdue ? 'na-note' : 'meta'} style={{ margin: '8px 0 0' }}>
          {overdue ? `Over the time limit by ${-table.minutesLeft} min - no new KOTs until the Manager extends the session.`
                   : `Table session: ${table.minutesUsed} min used · ${table.minutesLeft} min left`}
        </p>)}
      <input placeholder="Search dishes…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', margin: '12px 0' }} />
      <div className="tablewrap" style={{ maxHeight: 300 }}><table><tbody>
        {shown.map((m) => (
          <tr key={m.id} className={m.available ? '' : 'dish-off'}>
            <td>{m.name} <span className="chip">{m.size}</span><DishStatus m={m} /></td>
            <td className="right num">{rupees(m.price)}</td>
            <td className="right" style={{ whiteSpace: 'nowrap' }}>
              <button className="btn ghost small" onClick={() => add(m.id, -1)} aria-label={`Remove one ${m.name}`}>−</button>
              <span className="num" style={{ display: 'inline-block', width: 26, textAlign: 'center' }}>{cart[m.id] || 0}</span>
              <button className="btn ghost small" disabled={roomFor(m, cart[m.id] || 0) <= 0} onClick={() => add(m.id, 1)} aria-label={`Add one ${m.name}`}>+</button>
            </td>
          </tr>))}
      </tbody></table></div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
        <span className="meta">{lines.reduce((s, l) => s + l.qty, 0)} item(s) · <b className="num">{rupees(total)}</b></span>
        <button className="btn" disabled={!lines.length || blocked.length > 0 || overdue} onClick={send}>{adding ? 'Send extra KOT' : 'Send KOT'}</button>
      </div>
    </div>
  );
}

export function Tables({ notify }) {
  const [tables, setTables] = useState([]);
  const [sel, setSel] = useState(null);
  const load = () => api('/tables/status').then(setTables).catch((e) => notify(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 8000); return () => clearInterval(t); }, []);
  const count = (st) => tables.filter((t) => t.status === st).length;

  return (
    <>
      <h1>Tables</h1>
      <p className="lead">{count('free')} free · {count('occupied')} occupied · {count('billed')} waiting to pay. Tap a free table to start an order, or an occupied one to add items. Each table session has a time limit from seating to payment - the card shows the minutes left.</p>
      <div className="floor-wrap">
        <div className="floor">
          {tables.map((t) => (
            <button key={t.id} className={`tablecard ${t.status} ${t.session === 'overdue' ? 'overdue' : ''} ${sel && sel.id === t.id ? 'on' : ''}`}
              disabled={t.status === 'billed'} onClick={() => setSel(t)}>
              <span className="tlabel">{t.label}</span>
              <span className={`chip ${TSTATUS[t.status][1]}`}>{TSTATUS[t.status][0]}</span>
              {t.status !== 'free' && <>
                <span className="tamt num">{rupees(t.amount)}</span>
                <span className="meta">{t.since ? t.since.slice(11, 16) : ''}{t.ready ? ` · ${t.ready} ready` : t.inKitchen ? ` · ${t.inKitchen} cooking` : ''}</span>
                {t.session && <span className={`chip ${t.session === 'ok' ? 'served' : t.session}`}>
                  {t.session === 'overdue' ? `Over by ${-t.minutesLeft} min` : `${t.minutesUsed} min · ${t.minutesLeft} left`}</span>}
              </>}
            </button>))}
        </div>
        <div>{sel ? <Composer key={sel.id} table={tables.find((t) => t.id === sel.id) || sel} notify={notify} onDone={() => { setSel(null); load(); }} />
          : <div className="empty">Choose a table</div>}</div>
      </div>
    </>
  );
}
