import React, { useEffect, useState } from 'react';
import { api, rupees } from '../api.js';

const FLAG_INFO = {
  UNBILLED_KOT: ['Cooked but never billed', 'A KOT line exists with no bill line (KOT lines − billed lines).'],
  LATE_CANCELLATION: ['Cancelled after cooking', 'Cancellation asked for after the food was ready or served.'],
  VOID_AFTER_PAYMENT: ['Voided after payment', 'The customer paid, then the bill was voided.'],
  HIGH_CANCEL_RATE: ['Unusual cancellation rate', 'This captain cancels far more often than the others (z-score).'],
  HIGH_VOID_RATE: ['Unusual void rate', 'This cashier voids far more often than the others (z-score).'],
  STOCK_VARIANCE: ['Stock missing', 'More was issued to the kitchen than the recipes of sold dishes explain.'],
};

export function Leakage({ user, notify }) {
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState('UNBILLED_KOT');
  const load = () => api('/recon/latest').then(setRun).catch((e) => notify(e.message, true));
  useEffect(() => { load(); }, []);

  async function runNow() {
    setBusy(true);
    try { const r = await api('/recon/run', { method: 'POST', body: {} }); notify(`Reconciliation finished: ${r.flags.length} flags`); load(); }
    catch (e) { notify(e.message, true); }
    setBusy(false);
  }

  const flags = run ? run.flags : [];
  const byType = flags.reduce((m, f) => ((m[f.flag_type] ||= []).push(f), m), {});

  return (
    <>
      <h1>Leakage report</h1>
      <p className="lead">Reconciliation matches every kitchen ticket against the bills, checks cancellations and voids, and compares stock used with what was sold. Each flag is a lead to check, not proof.</p>
      <div className="row" style={{ marginBottom: 16 }}>
        {user.permissions.includes('recon.run') && <button className="btn" disabled={busy} onClick={runNow}>{busy ? 'Reconciling…' : 'Run reconciliation now'}</button>}
        {run && <span className="meta">Last run #{run.id} finished {run.finished_at}</span>}
      </div>
      {!run ? <div className="empty">No reconciliation has been run yet.</div> : (
        <>
          <div className="stats">
            <div className="stat alert"><b className="num">{rupees(run.summary.estimatedLoss)}</b><span>Estimated leakage found</span></div>
            {Object.keys(FLAG_INFO).map((t) => (
              <button key={t} className="stat" style={{ textAlign: 'left', cursor: 'pointer', outline: open === t ? '2px solid var(--turmeric)' : 'none' }} onClick={() => setOpen(t)}>
                <b className="num">{(byType[t] || []).length}</b><span>{FLAG_INFO[t][0]}</span>
              </button>))}
          </div>
          <h2>{FLAG_INFO[open][0]}</h2>
          <p className="lead">{FLAG_INFO[open][1]}</p>
          {(byType[open] || []).length ? (
            <div className="tablewrap"><table>
              <thead><tr><th>What</th><th>Staff</th><th className="right">Value</th></tr></thead>
              <tbody>{byType[open].map((f) => (
                <tr key={f.id}><td>{f.ingredient_name ? `${f.ingredient_name}: ` : ''}{f.details}</td><td>{f.user_name || '—'}</td>
                  <td className="right num">{f.amount ? rupees(f.amount) : '—'}</td></tr>))}
              </tbody></table></div>
          ) : <div className="empty">Nothing flagged here</div>}
        </>
      )}
    </>
  );
}

export function Sales({ notify }) {
  const [rows, setRows] = useState([]);
  const [staff, setStaff] = useState([]);
  const [unbilled, setUnbilled] = useState([]);
  useEffect(() => {
    api('/reports/sales?days=30').then(setRows).catch((e) => notify(e.message, true));
    api('/reports/staff-cancellations').then(setStaff).catch(() => {});
    api('/reports/unbilled').then(setUnbilled).catch(() => {});
  }, []);
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <>
      <h1>Sales and staff</h1>
      <p className="lead">Paid revenue per day. Voided bills are counted separately.</p>
      <div className="tablewrap"><table>
        <thead><tr><th>Day</th><th className="right">Bills</th><th className="right">Voided</th><th className="right">Revenue</th><th style={{ width: '38%' }} /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.day}><td className="num">{r.day}</td><td className="right num">{r.bills}</td>
            <td className="right num">{r.voided_bills > 0 ? <span className="chip flag">{r.voided_bills}</span> : 0}</td>
            <td className="right num">{rupees(r.revenue)}</td>
            <td><div style={{ height: 10, background: 'var(--ink)', borderRadius: 3, width: `${(r.revenue / max) * 100}%` }} /></td></tr>))}
        </tbody></table></div>
      {!rows.length && <div className="empty">No bills yet.</div>}

      <h2>Cancellations by captain</h2>
      <div className="tablewrap"><table>
        <thead><tr><th>Captain</th><th className="right">Cancellations</th><th className="right">After cooking</th></tr></thead>
        <tbody>{staff.map((s) => (
          <tr key={s.user_id}><td>{s.full_name}</td><td className="right num">{s.cancellations}</td>
            <td className="right num">{Number(s.late_cancellations) > 0 ? <span className="chip flag">{s.late_cancellations}</span> : 0}</td></tr>))}
        </tbody></table></div>

      <h2>Served more than 2 hours ago, still not billed</h2>
      {unbilled.length ? (
        <div className="tablewrap"><table>
          <thead><tr><th>Order</th><th>Item</th><th>Status</th><th className="right">Value</th></tr></thead>
          <tbody>{unbilled.map((u) => (
            <tr key={u.order_item_id}><td>{u.order_id}</td><td>{u.qty} × {u.item_name}</td>
              <td><span className={`chip ${u.status}`}>{u.status}</span></td><td className="right num">{rupees(u.line_value)}</td></tr>))}
          </tbody></table></div>
      ) : <div className="empty">Nothing waiting - every older order has been billed.</div>}
    </>
  );
}

export function Audit({ notify }) {
  const [rows, setRows] = useState([]);
  const [check, setCheck] = useState(null);
  const load = () => api('/audit?limit=150').then(setRows).catch((e) => notify(e.message, true));
  useEffect(() => { load(); }, []);
  async function verify() {
    try { setCheck(await api('/audit/verify')); } catch (e) { notify(e.message, true); }
  }
  return (
    <>
      <h1>Audit log</h1>
      <p className="lead">Every sensitive action is chained to the one before it with a SHA-256 hash. If anyone edits or deletes an entry in the database, verification points to the exact entry.</p>
      <div className="row" style={{ marginBottom: 12 }}><button className="btn" onClick={verify}>Verify the chain</button></div>
      {check && (check.ok
        ? <div className="chain ok">Chain intact: all {check.checked} entries match their hashes.</div>
        : <div className="chain bad">Tampering detected at entry #{check.brokenAt}: {check.reason}</div>)}
      <div className="tablewrap"><table>
        <thead><tr><th>#</th><th>Time</th><th>Who</th><th>Action</th><th>Details</th><th>Hash</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} style={check && !check.ok && check.brokenAt === r.id ? { background: 'var(--chili-soft)' } : null}>
            <td className="num">{r.id}</td><td className="num">{r.ts}</td><td>{r.actor}</td>
            <td><span className={`chip ${/VOID|CANCEL|DENIED/.test(r.action) ? 'flag' : ''}`}>{r.action}</span></td>
            <td>{r.entity} {r.entity_id || ''} · {r.details}</td><td className="num" title={r.hash}>{r.hash.slice(0, 10)}…</td></tr>))}
        </tbody></table></div>
    </>
  );
}

export function Staff({ user, notify }) {
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const load = () => api('/users').then(setUsers).catch((e) => notify(e.message, true));
  useEffect(() => { load(); api('/roles').then(setRoles); }, []);
  async function deleteFace(u) {
    if (!window.confirm(`Delete ${u.full_name}'s face data? Cameras will stop recognising them.`)) return;
    try { await api(`/users/${u.id}/face`, { method: 'DELETE' }); notify('Face data deleted'); load(); } catch (e) { notify(e.message, true); }
  }
  async function resetFinger(u) {
    if (!window.confirm(`Remove all fingerprint logins for ${u.full_name}? They can still log in with their password.`)) return;
    try { const r = await api(`/users/${u.id}/fingerprints`, { method: 'DELETE' }); notify(`${r.removed} fingerprint login(s) removed`); load(); }
    catch (e) { notify(e.message, true); }
  }
  async function update(u, body) {
    try { await api(`/users/${u.id}`, { method: 'PATCH', body }); notify(`Updated ${u.full_name}`); load(); }
    catch (e) { notify(e.message, true); }
  }
  return (
    <>
      <h1>Staff and roles</h1>
      <p className="lead">Each person has exactly one role. Role changes take effect at their next login and are recorded in the audit log.</p>
      <div className="tablewrap"><table>
        <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Active</th><th>Fingerprint login</th><th>Face</th></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}><td>{u.full_name}</td><td>{u.username}</td>
            <td><select value={roles.find((r) => r.name === u.role)?.id || ''} disabled={u.id === user.id}
              onChange={(e) => update(u, { roleId: +e.target.value })}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
            <td><input type="checkbox" checked={!!u.active} disabled={u.id === user.id} onChange={(e) => update(u, { active: e.target.checked })} aria-label={`${u.full_name} active`} /></td>
            <td>{Number(u.fingerprints) ? (<span className="row" style={{ gap: 8 }}><span className="chip ready">{u.fingerprints} device(s)</span>
              <button className="btn ghost small" onClick={() => resetFinger(u)}>Reset</button></span>) : <span className="meta">not set up</span>}</td>
            <td>{Number(u.face_enrolled) ? (<span className="row" style={{ gap: 8 }}><span className="chip ready">recorded</span>
              <button className="btn ghost small" onClick={() => deleteFace(u)}>Delete</button></span>) : <span className="meta">not recorded</span>}</td></tr>))}
        </tbody></table></div>
    </>
  );
}
