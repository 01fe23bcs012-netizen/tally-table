import React, { useEffect, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { api } from './api.js';

/** Top-bar attendance button for every role. Uses the fingerprint when one is set up. */
export default function ClockButton({ notify }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api('/me/shift').then(setS).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, []);
  if (!s) return null;

  async function toggle() {
    setBusy(true);
    try {
      let body = {};
      if (s.hasFingerprint && !window.isSecureContext) {
        notify('Your fingerprint is needed to clock in, and that only works on the main computer (not over Wi-Fi).', true);
        setBusy(false); return;
      }
      if (s.hasFingerprint) {
        const { challengeId, options } = await api('/me/shift/options', { method: 'POST' });
        body = { challengeId, response: await startAuthentication({ optionsJSON: options }) };
      } else if (!window.confirm('You have no fingerprint set up, so this will be marked "unverified". Continue?')) {
        setBusy(false); return;
      }
      const r = await api('/me/shift/clock', { method: 'POST', body });
      notify(r.clockedIn ? 'Clocked in - have a good shift' : 'Clocked out');
      load();
    } catch (e) { notify(e.name === 'NotAllowedError' ? 'Fingerprint cancelled' : e.message, true); }
    setBusy(false);
  }

  return (
    <button className={`clockbtn ${s.clockedIn ? 'on' : ''}`} disabled={busy} onClick={toggle} title={s.clockedIn ? 'Clock out' : 'Clock in'}>
      <i />{busy ? 'Checking…' : s.clockedIn ? `On shift since ${s.since.slice(11, 16)} · ${s.todayHours.toFixed(1)} h` : 'Clock in'}
    </button>
  );
}
