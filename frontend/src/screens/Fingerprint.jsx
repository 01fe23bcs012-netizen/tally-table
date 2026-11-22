import React, { useEffect, useState } from 'react';
import { startRegistration, browserSupportsWebAuthn, platformAuthenticatorIsAvailable } from '@simplewebauthn/browser';
import { api } from '../api.js';
import Icon from '../icons.jsx';

function guessDevice() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'iPhone / iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Mac/.test(ua)) return 'Mac (Touch ID)';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'This device';
}

/** Pop-up for any logged-in user: set up, list and remove fingerprint logins. */
export default function FingerprintModal({ onClose, notify }) {
  const [list, setList] = useState([]);
  const [hasSensor, setHasSensor] = useState(null);
  const [name, setName] = useState(guessDevice());
  const [busy, setBusy] = useState(false);
  const load = () => api('/me/fingerprints').then(setList).catch((e) => notify(e.message, true));
  useEffect(() => {
    load();
    if (browserSupportsWebAuthn()) platformAuthenticatorIsAvailable().then(setHasSensor); else setHasSensor(false);
  }, []);

  async function add() {
    setBusy(true);
    try {
      const options = await api('/me/fingerprints/options', { method: 'POST' });
      const response = await startRegistration({ optionsJSON: options });
      await api('/me/fingerprints', { method: 'POST', body: { response, deviceName: name } });
      notify('Fingerprint added - you can now log in with it'); load();
    } catch (e) {
      notify(e.name === 'NotAllowedError' ? 'Cancelled - no fingerprint was saved'
        : e.name === 'InvalidStateError' ? 'This device is already set up for your account' : e.message, true);
    }
    setBusy(false);
  }
  async function remove(f) {
    if (!window.confirm(`Remove fingerprint login for "${f.device_name}"?`)) return;
    try { await api(`/me/fingerprints/${f.id}`, { method: 'DELETE' }); notify('Removed'); load(); } catch (e) { notify(e.message, true); }
  }

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="fp-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 id="fp-title" style={{ margin: 0, display: 'flex', gap: 10, alignItems: 'center' }}><span className="fp-badge"><Icon name="fingerprint" /></span>Fingerprint login</h2>
          <button className="btn ghost small" onClick={onClose}>Close</button>
        </div>
        <p className="lead" style={{ margin: '12px 0 16px' }}>Log in with a touch instead of typing your password. Your fingerprint stays on your device — TallyTable only stores a public key that cannot be used to fake it.</p>

        {!window.isSecureContext && <div className="chain bad">Fingerprint login needs a secure (https://) connection, so it cannot be set up on a phone over Wi-Fi. Set it up on the main computer instead.</div>}
        {window.isSecureContext && hasSensor === false && <div className="chain bad">No fingerprint sensor was found on this device or browser. You can still set it up from a phone or a laptop with Touch ID / Windows Hello.</div>}
        {hasSensor && (
          <div className="panel" style={{ marginBottom: 14 }}>
            <label className="field">Name this device
              <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
            <button className="btn big" style={{ marginTop: 12 }} disabled={busy || !name.trim()} onClick={add}>
              {busy ? 'Touch the sensor…' : 'Add this device\'s fingerprint'}</button>
          </div>)}

        <h2 style={{ margin: '6px 0 10px' }}>Devices that can log in as you</h2>
        {list.length ? (
          <div className="tablewrap"><table><tbody>{list.map((f) => (
            <tr key={f.id}><td><b>{f.device_name}</b><br /><span className="meta">added {f.created_at.slice(0, 10)}{f.last_used_at ? ` · last used ${f.last_used_at.slice(0, 16)}` : ' · not used yet'}</span></td>
              <td className="right"><button className="btn ghost small" onClick={() => remove(f)}>Remove</button></td></tr>))}
          </tbody></table></div>) : <div className="empty">No fingerprint set up yet.</div>}
      </div>
    </div>
  );
}
