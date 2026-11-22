import React, { useState } from 'react';
import { api, setToken } from '../api.js';
import { startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import Icon from '../icons.jsx';
import PhoneLink from './PhoneLink.jsx';

const DEMO = ['owner', 'manager', 'captain.sneha', 'chef.suresh', 'cashier.anita', 'store.mahesh'];

export default function Login({ onLogin }) {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [error, setError] = useState('');

  const [busy, setBusy] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const canFinger = browserSupportsWebAuthn() && window.isSecureContext;   // fingerprint needs https or localhost

  // Fingerprint login: the server sends a one-time challenge, the device's
  // sensor (Touch ID / Windows Hello / phone) signs it, the server checks it.
  async function fingerprint() {
    setError(''); setBusy(true);
    try {
      const { challengeId, options } = await api('/auth/fingerprint/options', { method: 'POST', body: { username } });
      const response = await startAuthentication({ optionsJSON: options });
      const { token, user } = await api('/auth/fingerprint/verify', { method: 'POST', body: { challengeId, response } });
      setToken(token);
      onLogin(user);
    } catch (err) {
      setError(err.name === 'NotAllowedError' ? 'Fingerprint cancelled or not recognised - try again or use your password' : err.message);
    }
    setBusy(false);
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const { token, user } = await api('/auth/login', { method: 'POST', body: { username, password } });
      setToken(token);
      onLogin(user);
    } catch (err) { setError(err.message); }
  }

  return (
    <div className="login">
      <section className="login-art">
        <div className="brand"><span className="brand-mark" aria-hidden="true" />TallyTable</div>
        <div>
          <h2>Every order, from kitchen ticket to bill.</h2>
          <p>Each role sees only its own work. Every KOT is matched to a bill, and every cancellation, void and discount is approved and logged.</p>
        </div>
      </section>
      <section className="login-form">
        <form className="card" onSubmit={submit}>
          <div>
            <h1>Welcome back</h1>
            <p className="lead" style={{ margin: 0 }}>Log in with your staff account.</p>
          </div>
          <label className="field">Username<input value={username} onChange={(e) => setU(e.target.value)} autoFocus autoComplete="username" /></label>
          <label className="field">Password<input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" /></label>
          {error && <div className="formerr" role="alert">{error}</div>}
          <button className="btn big" type="submit">Log in</button>
          {canFinger && (<>
            <div className="or"><span>or</span></div>
            <button type="button" className="btn big ghost fingerbtn" disabled={busy} onClick={fingerprint}>
              <Icon name="fingerprint" /> {busy ? 'Waiting for your fingerprint…' : 'Log in with fingerprint'}
            </button>
            <p className="meta" style={{ margin: 0, textAlign: 'center' }}>Touch ID, Windows Hello or your phone's sensor. Type your username first, or leave it empty to pick your account.</p>
          </>)}
          {['localhost', '127.0.0.1'].includes(window.location.hostname) && (
            <button type="button" className="btn ghost small" style={{ justifySelf: 'center' }} onClick={() => setShowPhone(true)}>
              📱 Open on a phone (QR code)</button>)}
          {showPhone && <PhoneLink onClose={() => setShowPhone(false)} />}
          <div className="demo">
            Demo staff (password <b>password123</b>)<br />
            {DEMO.map((u) => <button type="button" key={u} onClick={() => { setU(u); setP('password123'); }}>{u}</button>)}
          </div>
        </form>
      </section>
    </div>
  );
}
