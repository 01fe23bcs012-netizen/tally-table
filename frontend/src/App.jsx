import React, { useEffect, useState, useCallback, useRef } from 'react';
import { api, setToken, hasToken, logout, idleSeconds } from './api.js';
import Login from './screens/Login.jsx';
import { NewOrder, MyOrders } from './screens/Captain.jsx';
import Kitchen, { TodayMenu } from './screens/Kitchen.jsx';
import { BillDesk } from './screens/Cashier.jsx';
import Approvals from './screens/Approvals.jsx';
import Stock from './screens/Stock.jsx';
import { Leakage, Sales, Audit, Staff } from './screens/Owner.jsx';
import StoreReports, { StoreRequestPopup } from './screens/StoreReports.jsx';
import Icon from './icons.jsx';
import { Tables } from './screens/Captain.jsx';
import Dashboard from './screens/Dashboard.jsx';
import MenuAdmin from './screens/MenuAdmin.jsx';
import CashClose from './screens/CashClose.jsx';
import FingerprintModal from './screens/Fingerprint.jsx';
import Camera from './screens/Camera.jsx';
import Supervision from './screens/Supervision.jsx';
import ClockButton from './ClockButton.jsx';
import FaceEnroll from './screens/FaceEnroll.jsx';
import DayReport from './screens/DayReport.jsx';
import PhoneLink from './screens/PhoneLink.jsx';

// Which screens each role sees. The server enforces the same rules (RBAC);
// hiding menu items here is only for convenience.
const SCREENS = {
  Captain: [['tables', 'Tables', Tables], ['new', 'New order', NewOrder], ['orders', 'My orders', MyOrders]],
  Chef: [['kitchen', 'Kitchen queue', Kitchen], ['todaymenu', "Today's menu", TodayMenu]],
  Cashier: [['desk', 'Billing counter', BillDesk], ['cash', 'Close my shift', CashClose]],
  Manager: [['dashboard', 'Today', Dashboard], ['dayreport', 'Day report', DayReport], ['approvals', 'Approvals', Approvals], ['storereports', 'Store reports', StoreReports],
            ['menu', 'Menu', MenuAdmin], ['sales', 'Sales and staff', Sales], ['leak', 'Leakage report', Leakage],
            ['stock', 'Stock levels', Stock], ['supervision', 'Staff and floor', Supervision], ['camera', 'Camera supervisor', Camera],
            ['kitchen', 'Kitchen queue', Kitchen], ['todaymenu', "Today's menu", TodayMenu]],
  Storekeeper: [['stock', 'Stock', Stock], ['storereports', 'Sent reports', StoreReports]],
  Owner: [['dashboard', 'Today', Dashboard], ['dayreport', 'Day report', DayReport], ['leak', 'Leakage report', Leakage], ['storereports', 'Store reports', StoreReports],
          ['sales', 'Sales and staff', Sales], ['menu', 'Menu', MenuAdmin], ['stock', 'Stock levels', Stock],
          ['supervision', 'Staff and floor', Supervision], ['camera', 'Camera supervisor', Camera],
          ['audit', 'Audit log', Audit], ['staff', 'Staff and roles', Staff]],
};

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);
  return (
    <div className="clock"><span className="dot" />
      {now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
    </div>
  );
}

function Bell({ notify }) {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {   // close when clicking anywhere else
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  useEffect(() => {
    let last = null;
    const poll = () => api('/notifications').then((d) => {
      if (last !== null && d.unread > last && d.items[0]) notify(`${d.items[0].title} - ${d.items[0].body}`);
      last = d.unread; setData(d);
    }).catch(() => {});
    poll();
    const t = setInterval(poll, 8000);
    return () => clearInterval(t);
  }, [notify]);
  async function readAll() {
    await api('/notifications/read', { method: 'POST' }).catch(() => {});
    setData((d) => ({ ...d, unread: 0, items: d.items.map((x) => ({ ...x, read_at: x.read_at || 'now' })) }));
  }
  return (
    <div className="bellwrap" ref={ref}>
      <button className="bellbtn" aria-label={`Alerts, ${data.unread} unread`} onClick={() => setOpen(!open)}>
        <Icon name="bell" />{data.unread > 0 && <span className="badge">{data.unread}</span>}
      </button>
      {open && (
        <div className="bellpanel" role="dialog" aria-label="Alerts">
          <div className="bellhead"><b>Alerts</b>{data.unread > 0 && <button className="btn ghost small" onClick={readAll}>Mark all as read</button>}</div>
          {data.items.length ? data.items.map((n) => (
            <div key={n.id} className={`note-item ${n.read_at ? '' : 'unread'}`}>
              <div className="nt">{n.title}</div><div className="nb">{n.body}</div><div className="meta">{n.created_at.slice(11, 16)} · {n.created_at.slice(0, 10)}</div>
            </div>)) : <div className="empty" style={{ margin: 12 }}>No alerts yet</div>}
        </div>)}
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState(null);
  const [toast, setToast] = useState(null);
  const [unread, setUnread] = useState(0);
  const [showFinger, setShowFinger] = useState(false);
  const [showFace, setShowFace] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const notify = useCallback((msg, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    if (hasToken()) api('/me').then(setUser).catch(() => setToken(null));
  }, []);
  useEffect(() => { if (user) setTab(SCREENS[user.role][0][0]); }, [user]);

  // Session ended by the server (idle, shift over, logged out elsewhere)
  useEffect(() => {
    const ended = (e) => { setUser(null); notify(e.detail || 'Please log in again', true); };
    window.addEventListener('tt-session-ended', ended);
    return () => window.removeEventListener('tt-session-ended', ended);
  }, [notify]);

  // Auto log-out after IDLE_LOGOUT_MIN minutes with no taps or keys
  // (the kitchen display role is exempt: idleLimitMin = null).
  useEffect(() => {
    if (!user || !user.idleLimitMin) return undefined;
    const t = setInterval(() => {
      if (idleSeconds() > user.idleLimitMin * 60) {
        logout().finally(() => { setUser(null); notify(`Logged out after ${user.idleLimitMin} minutes with no activity`, true); });
      }
    }, 20000);
    return () => clearInterval(t);
  }, [user, notify]);
  const doLogout = () => { logout().finally(() => setUser(null)); };

  // Manager / Owner: badge + message when a store report arrives
  useEffect(() => {
    if (!user || !user.permissions.includes('report.view')) return undefined;
    let last = null;
    const poll = () => api('/store-reports/unread').then(({ unread: n }) => {
      if (last !== null && n > last) notify('The Storekeeper sent today\'s store report');
      last = n; setUnread(n);
    }).catch(() => {});
    poll();
    const t = setInterval(poll, 8000);
    window.addEventListener('tt-unread-refresh', poll);
    return () => { clearInterval(t); window.removeEventListener('tt-unread-refresh', poll); };
  }, [user, notify, tab]);

  if (!user) return <Login onLogin={setUser} />;
  const screens = SCREENS[user.role] || [];
  const current = screens.find((s) => s[0] === tab) || screens[0];
  const Screen = current ? current[2] : () => null;

  const initials = user.name.split(' ').map((w) => w[0]).slice(0, 2).join('');
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><span className="brand-mark" aria-hidden="true" />TallyTable</div>
        <div className="nav-label">{user.role} workspace</div>
        {screens.map(([key, label]) => (
          <button key={key} className={`nav ${current && current[0] === key ? 'on' : ''}`} onClick={() => setTab(key)}>
            <Icon name={key} />
            <span>{label}</span>{key === 'storereports' && unread > 0 && <span className="badge">{unread}</span>}
          </button>
        ))}
        <div className="grow" />
        <div className="usercard">
          <span className="avatar">{initials}</span>
          <span><div className="nm">{user.name}</div><div className="rl">{user.role}</div></span>
          <button className="iconbtn" style={{ marginLeft: 'auto' }} title="Open on a phone" aria-label="Open on a phone" onClick={() => setShowPhone(true)}><Icon name="phone" /></button>
          <button className="iconbtn" style={{ marginLeft: 0 }} title="Record my face" aria-label="Record my face" onClick={() => setShowFace(true)}><Icon name="face" /></button>
          <button className="iconbtn" style={{ marginLeft: 0 }} title="Fingerprint login" aria-label="Fingerprint login" onClick={() => setShowFinger(true)}><Icon name="fingerprint" /></button>
          <button className="iconbtn" style={{ marginLeft: 0 }} title="Log out" aria-label="Log out" onClick={doLogout}><Icon name="logout" /></button>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <div className="crumb"><span className="m-brand"><span className="brand-mark" aria-hidden="true" /></span>{user.role} · <b>{current ? current[1] : ''}</b></div>
          <div className="row" style={{ gap: 14 }}>
            <ClockButton notify={notify} />
            <Clock />
            {(user.permissions.includes('report.view') || user.permissions.includes('stock.record')) && <Bell notify={notify} />}
          </div>
        </div>
        <div className="screen" key={current ? current[0] : 'none'}>
          <Screen user={user} notify={notify} />
        </div>
      </main>
      {user.permissions.includes('store_report.send') && <StoreRequestPopup notify={notify} />}
      {showFinger && <FingerprintModal notify={notify} onClose={() => setShowFinger(false)} />}
      {showFace && <FaceEnroll notify={notify} onClose={() => setShowFace(false)} />}
      {showPhone && <PhoneLink onClose={() => setShowPhone(false)} />}

      {/* ---------- phone layout: bottom tab bar + "More" sheet ---------- */}
      <nav className="mobilebar" aria-label="Main">
        {screens.slice(0, screens.length > 4 ? 3 : 4).map(([key, label]) => (
          <button key={key} className={current && current[0] === key ? 'on' : ''} onClick={() => { setTab(key); setMoreOpen(false); }}>
            <Icon name={key} /><span>{label}</span>
          </button>))}
        <button className={moreOpen ? 'on' : ''} onClick={() => setMoreOpen(!moreOpen)}><Icon name="more" /><span>More</span></button>
      </nav>
      {moreOpen && (
        <div className="sheet-back" onClick={() => setMoreOpen(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="usercard light"><span className="avatar">{initials}</span>
              <span><div className="nm">{user.name}</div><div className="rl">{user.role}</div></span></div>
            {screens.slice(screens.length > 4 ? 3 : 4).map(([key, label]) => (
              <button key={key} className={`sheet-item ${current && current[0] === key ? 'on' : ''}`} onClick={() => { setTab(key); setMoreOpen(false); }}>
                <Icon name={key} />{label}</button>))}
            <button className="sheet-item" onClick={() => { setShowFinger(true); setMoreOpen(false); }}><Icon name="fingerprint" />Fingerprint login</button>
            <button className="sheet-item" onClick={() => { setShowFace(true); setMoreOpen(false); }}><Icon name="face" />Record my face</button>
            <button className="sheet-item" onClick={() => { setShowPhone(true); setMoreOpen(false); }}><Icon name="phone" />Open on another phone</button>
            <button className="sheet-item danger" onClick={() => { setMoreOpen(false); doLogout(); }}><Icon name="logout" />Log out</button>
          </div>
        </div>)}
      {toast && <div className={`toast ${toast.err ? 'err' : ''}`} role="status">{toast.msg}</div>}
    </div>
  );
}
