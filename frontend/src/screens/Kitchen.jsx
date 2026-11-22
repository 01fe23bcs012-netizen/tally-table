import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const TYPE = { dine_in: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' };

function Ticket({ t, rank, action, label, cooking }) {
  const late = t.waitedSeconds > 20 * 60;
  const pct = Math.min(100, (t.waitedSeconds / (30 * 60)) * 100);
  return (
    <div className={`kot ${late ? 'late' : ''} ${cooking ? 'cooking' : ''}`}>
      {rank && <span className="rank">#{rank}</span>}
      <div className="type">{TYPE[t.order_type]}{t.table_label ? ` · ${t.table_label}` : ''} · KOT {t.kot_id}</div>
      <div className="item">{t.qty} × {t.item_name}</div>
      <div className="meta">{t.size} · order {t.order_id}</div>
      <div className="wait num">{fmt(t.waitedSeconds)}</div>
      <div className="bar"><i style={{ width: `${pct}%` }} /></div>
      {action && <button className="btn small" onClick={action}>{label}</button>}
    </div>
  );
}

export default function Kitchen({ user, notify }) {
  const [data, setData] = useState({ queue: [], cooking: [] });
  const canCook = user.permissions.includes('item.cook');
  const seen = React.useRef(null);            // ticket ids already shown
  const [sound, setSound] = useState(false);
  const audio = React.useRef(null);
  function chime() {                           // two short beeps + vibration on phones
    try {
      const ctx = audio.current; if (!ctx) return;
      [0, 0.22].forEach((t) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.25, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.18);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
      });
      navigator.vibrate?.([180, 80, 180]);
    } catch { /* ignore */ }
  }
  const soundRef = React.useRef(false); soundRef.current = sound;
  const load = () => api('/kitchen/queue').then((d) => {
    const ids = new Set(d.queue.map((t) => t.order_item_id));
    if (seen.current && [...ids].some((id) => !seen.current.has(id))) { if (soundRef.current) chime(); notify('New KOT in the kitchen'); }
    seen.current = new Set([...ids, ...d.cooking.map((t) => t.order_item_id)]);
    setData(d);
  }).catch((e) => notify(e.message, true));
  function toggleSound() {                     // browsers only allow sound after a tap
    if (!audio.current) audio.current = new (window.AudioContext || window.webkitAudioContext)();
    audio.current.resume(); setSound(!sound);
    if (!sound) chime();
  }
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, []);

  async function move(id, to) {
    try { await api(`/items/${id}/status`, { method: 'PATCH', body: { to } }); load(); }
    catch (e) { notify(e.message, true); load(); }
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Kitchen queue</h1>
        <button className={`btn small ${sound ? '' : 'ghost'}`} onClick={toggleSound}>{sound ? '🔔 Sound on' : '🔕 Turn on sound'}</button>
      </div>
      <p className="lead">Tickets are ordered by priority: dine-in first, but every ticket gains priority while it waits, so no order is forgotten.</p>
      <h2>Cooking now ({data.cooking.length})</h2>
      {data.cooking.length ? (
        <div className="tickets">{data.cooking.map((t) => (
          <Ticket key={t.order_item_id} t={t} cooking action={canCook && (() => move(t.order_item_id, 'ready'))} label="Mark ready" />))}
        </div>) : <div className="empty">Nothing on the stove</div>}
      <h2>Up next ({data.queue.length})</h2>
      {data.queue.length ? (
        <div className="tickets">{data.queue.map((t, i) => (
          <Ticket key={t.order_item_id} t={t} rank={i + 1} action={canCook && (() => move(t.order_item_id, 'preparing'))} label="Start cooking" />))}
        </div>) : <div className="empty">No tickets waiting</div>}
    </>
  );
}

// ---------------------------------------------------------------------
// Today's menu (Chef, Manager): one slider per dish.
//   slider right = ON (serving today), left = OFF.
// "Plates possible" comes from the store stock and each dish's recipe,
// so a dish also goes off by itself when an ingredient runs out.
// Captains see the result on their order screens within a few seconds.
// ---------------------------------------------------------------------
export function TodayMenu({ user, notify }) {
  const [menu, setMenu] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(null);
  const canToggle = user.permissions.includes('menu.toggle');
  const load = () => api('/kitchen/menu').then(setMenu).catch((e) => notify(e.message, true));
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, []);

  async function toggle(m) {
    setBusy(m.id);
    setMenu((all) => all.map((x) => (x.id === m.id ? { ...x, chefOn: !m.chefOn } : x)));   // instant feedback
    try {
      await api(`/menu/${m.id}/toggle`, { method: 'PATCH', body: { on: !m.chefOn } });
      notify(`${m.name} (${m.size}) is now ${m.chefOn ? 'OFF' : 'ON'} for today`);
    } catch (e) { notify(e.message, true); }
    setBusy(null); load();
  }

  const shown = menu.filter((m) => !q || `${m.name} ${m.category}`.toLowerCase().includes(q.toLowerCase()));
  const off = menu.filter((m) => !m.chefOn).length;
  const out = menu.filter((m) => m.chefOn && !m.available).length;
  const low = menu.filter((m) => m.low).length;

  return (
    <>
      <h1>Today's menu</h1>
      <p className="lead">Slide right to serve a dish today, left to switch it off. Plates possible are worked out from the store stock and the recipe, so a dish also turns off by itself when the store runs out. Captains see changes within a few seconds.</p>
      <div className="stats" style={{ marginBottom: 16 }}>
        <div className="stat"><b className="num">{menu.length - off - out}</b><span>Available now</span></div>
        <div className={`stat ${off ? 'alert' : ''}`}><b className="num">{off}</b><span>Switched off by chef</span></div>
        <div className={`stat ${out ? 'alert' : ''}`}><b className="num">{out}</b><span>Out of stock (store)</span></div>
        <div className={`stat ${low ? 'alert' : ''}`}><b className="num">{low}</b><span>Running low</span></div>
      </div>
      <div className="panel">
        <input className="menusearch" placeholder="Search dishes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="tablewrap"><table className="menutoggle"><thead><tr>
          <th>Dish</th><th className="right">Plates possible</th><th>Runs out first</th><th className="right">Serving today</th>
        </tr></thead><tbody>
          {shown.map((m) => (
            <tr key={m.id} className={m.available ? '' : 'dish-off'}>
              <td>{m.name} <span className="chip">{m.size}</span><div className="meta">{m.category}</div></td>
              <td className="right num">
                {m.plates === null ? '–' : m.plates}
                {m.chefOn && m.plates === 0 && <span className="chip cancelled" style={{ marginLeft: 8 }}>out of stock</span>}
                {m.low && <span className="chip preparing" style={{ marginLeft: 8 }}>low</span>}
              </td>
              <td className="meta">{m.limitedBy ? `${m.limitedBy.name}` : 'no recipe'}</td>
              <td className="right">
                <label className={`switch ${m.chefOn ? 'on' : ''}`} title={m.chefOn ? 'ON - slide left to switch off' : 'OFF - slide right to serve'}>
                  <input type="checkbox" role="switch" checked={m.chefOn} disabled={!canToggle || busy === m.id}
                    aria-label={`${m.name} ${m.size} serving today`} onChange={() => toggle(m)} />
                  <span className="track"><span className="knob" /></span>
                  <span className="switch-text">{m.chefOn ? 'ON' : 'OFF'}</span>
                </label>
              </td>
            </tr>))}
        </tbody></table></div>
      </div>
    </>
  );
}
