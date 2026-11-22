// Small wrapper around fetch: adds the JWT and turns errors into messages.
let token = sessionStorage.getItem('tt_token');

// Idle tracking for auto log-out: only real taps / keys / scrolling count as
// activity - the screens' own auto-refresh timers do not.
let lastActivity = Date.now();
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(ev, () => { lastActivity = Date.now(); }, { passive: true, capture: true });
  }
}
export const idleSeconds = () => Math.floor((Date.now() - lastActivity) / 1000);

export function setToken(t) {
  token = t;
  if (t) sessionStorage.setItem('tt_token', t); else sessionStorage.removeItem('tt_token');
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Idle-Seconds': String(idleSeconds()),
               ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The server ended the login session (logged out elsewhere, idle, shift over, disabled)
    if (res.status === 401 && data.code === 'SESSION_ENDED' && token) {
      setToken(null);
      window.dispatchEvent(new CustomEvent('tt-session-ended', { detail: data.error }));
    }
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.unavailable = data.unavailable;
    throw err;
  }
  return data;
}

/** Log out on the server too (ends the session row), then forget the token. */
export async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* already ended */ }
  setToken(null);
}

export const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const hasToken = () => !!token;
