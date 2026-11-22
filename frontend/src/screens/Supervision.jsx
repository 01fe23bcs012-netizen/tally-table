import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

const hh = (h) => `${h % 12 || 12}${h < 12 ? ' am' : ' pm'}`;
const dur = (sec) => (sec < 60 ? `${sec} sec` : `${Math.round(sec / 60)} min`);
const hrs = (x) => `${Math.floor(x)}h ${String(Math.round((x % 1) * 60)).padStart(2, '0')}m`;
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Owner / Manager: staff hours, what the cameras noticed, and tables served. */
export default function Supervision({ notify }) {
  const [tab, setTab] = useState('hours');
  const [hours, setHours] = useState([]);
  const [cam, setCam] = useState(null);
  const [tables, setTables] = useState(null);
  const load = () => {
    api('/reports/hours?days=7').then(setHours).catch((e) => notify(e.message, true));
    api(`/reports/camera?day=${key(new Date())}`).then(setCam).catch(() => {});
    api(`/reports/tables?day=${key(new Date())}`).then(setTables).catch(() => {});
  };
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, []);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i)); return d; });

  return (
    <>
      <h1>Staff and floor</h1>
      <p className="lead">Hours come from fingerprint clock-in. Camera numbers come from the camera supervisor devices and are leads to check, not proof.</p>
      <div className="tabs" style={{ marginBottom: 16 }}>
        {[['hours', 'Staff hours'], ['camera', 'Camera'], ['tables', 'Tables served']].map(([k, l]) => (
          <button key={k} className={`btn small ${tab === k ? '' : 'ghost'}`} onClick={() => setTab(k)}>{l}</button>))}
      </div>

      {tab === 'hours' && (hours.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>Staff</th><th>Role</th>{days.map((d) => <th key={key(d)} className="right">{d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</th>)}<th className="right">7 days</th><th>Now</th></tr></thead>
          <tbody>{hours.map((p) => (
            <tr key={p.userId}><td>{p.name}{p.unverified ? <span className="chip flag" style={{ marginLeft: 6 }} title="Clocked without fingerprint">{p.unverified} unverified</span> : null}</td><td>{p.role}</td>
              {days.map((d) => <td key={key(d)} className="right num">{p.days[key(d)] ? hrs(p.days[key(d)]) : '—'}</td>)}
              <td className="right num"><b>{hrs(p.total)}</b></td>
              <td>{p.clockedIn ? <span className="chip ready">on shift</span> : <span className="meta">off</span>}</td></tr>))}
          </tbody></table></div>) : <div className="empty">No one has clocked in yet. Staff use the “Clock in” button at the top of their screen.</div>)}

      {tab === 'camera' && cam && (<>
        <div className="stats">
          <div className="stat"><b className="num">{cam.cameras.length}</b><span>Cameras active today</span></div>
          <div className={`stat ${cam.totals.phoneTimes ? 'alert' : ''}`}><b className="num">{cam.totals.phoneTimes}</b><span>Phone-use events{cam.totals.phoneTimes ? ` (${cam.totals.phoneMinutes ? `${cam.totals.phoneMinutes} min` : 'under 1 min'})` : ''}</span></div>
          <div className="stat"><b className="num">{cam.totals.cameraOut}</b><span>Food seen leaving the pass</span></div>
          <div className="stat"><b className="num">{cam.totals.systemServed}</b><span>Items marked served</span></div>
        </div>
        <div className="grid2" style={{ marginTop: 18 }}>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Food out vs served, by hour</h2>
            {cam.foodCheck.length ? (<table><thead><tr><th>Hour</th><th className="right">Camera saw</th><th className="right">System served</th><th /></tr></thead>
              <tbody>{cam.foodCheck.map((f) => (
                <tr key={f.hour}><td>{hh(f.hour)}</td><td className="right num">{f.cameraOut}</td><td className="right num">{f.systemServed}</td>
                  <td>{f.flag ? <span className="chip flag">{f.gap} more went out</span> : <span className="chip ready">OK</span>}</td></tr>))}
              </tbody></table>) : <div className="meta">No kitchen-pass camera data today.</div>}
            <p className="meta" style={{ marginBottom: 0 }}>More food leaving the kitchen than was marked served can mean food went out without being entered — or the camera miscounted. Check the KOTs for that hour.</p>
          </div>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>Phone use, by hour</h2>
            {cam.phone.length ? (<table><tbody>{cam.phone.map((x, i) => (
              <tr key={i}><td>{hh(Number(x.hour))}</td><td>{x.camera_name}</td><td className="right num">{x.times}×</td><td className="right num">{dur(Number(x.seconds))}</td></tr>))}
            </tbody></table>) : <div className="meta">No phone use noticed today.</div>}
            <h2>Recognised on camera</h2>
            {cam.perPerson && cam.perPerson.length ? (<table><tbody>{cam.perPerson.map((x, i) => (
              <tr key={i}><td>{x.name}</td><td className="right num">{Number(x.minutes_seen)} min seen</td>
                <td className="right num">{Number(x.phone_times) ? `${x.phone_times}× phone` : ''}</td>
                <td className="meta num">{x.first_seen ? `${x.first_seen.slice(11, 16)}–${x.last_seen.slice(11, 16)}` : ''}</td></tr>))}
            </tbody></table>) : <div className="meta">No one recognised today.</div>}
            <h2>People on the floor</h2>
            {cam.people.length ? (<table><tbody>{cam.people.map((x, i) => (
              <tr key={i}><td>{hh(Number(x.hour))}</td><td>{x.camera_name}</td><td className="right num">avg {x.avg_people}</td><td className="right num">max {x.max_people}</td></tr>))}
            </tbody></table>) : <div className="meta">No camera data yet.</div>}
          </div>
        </div>
      </>)}

      {tab === 'tables' && tables && (<>
        <div className="stats">
          <div className="stat"><b className="num">{tables.tablesServed}</b><span>Tables served today</span></div>
          <div className="stat"><b className="num">{tables.byType.dineIn}</b><span>Dine-in orders</span></div>
          <div className="stat"><b className="num">{tables.byType.takeaway}</b><span>Takeaway</span></div>
          <div className="stat"><b className="num">{tables.byType.delivery}</b><span>Delivery</span></div>
        </div>
        <div className="grid2" style={{ marginTop: 18 }}>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>By table</h2>
            <table><thead><tr><th>Table</th><th className="right">Turns</th><th className="right">Revenue</th><th className="right">Avg stay</th></tr></thead>
              <tbody>{tables.perTable.map((t) => (
                <tr key={t.label}><td>{t.label}</td><td className="right num">{t.turns}</td><td className="right num">{rupees(t.revenue)}</td>
                  <td className="right num">{t.avg_minutes ? `${t.avg_minutes} min` : '—'}</td></tr>))}
              </tbody></table>
          </div>
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>By captain</h2>
            {tables.perCaptain.length ? (<table><thead><tr><th>Captain</th><th className="right">Tables</th><th className="right">Orders</th><th className="right">Revenue</th></tr></thead>
              <tbody>{tables.perCaptain.map((c) => (
                <tr key={c.captain}><td>{c.captain}</td><td className="right num">{c.tables_served}</td><td className="right num">{c.orders}</td><td className="right num">{rupees(c.revenue)}</td></tr>))}
              </tbody></table>) : <div className="meta">No orders yet today.</div>}
          </div>
        </div>
      </>)}
    </>
  );
}
