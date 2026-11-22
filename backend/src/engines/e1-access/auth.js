// E1 ACCESS CONTROL - login (authentication) and sessions
//
// AUTHENTICATION (who are you?)
//   1. username + password  -> compared with the bcrypt hash (never plain text)
//      5 wrong passwords in a row -> account locked for 15 minutes
//   2. optional fingerprint / face (WebAuthn, see fingerprintService.js)
//   3. a login SESSION row is created (user_sessions) and a signed JWT is
//      returned. The JWT holds {id, name, role, jti}; jti = the session id.
//
// AUTHORISATION (may you do this?) happens on EVERY request:
//   4. authenticate(): token signature OK? session still live (not logged
//      out, not past the 10 h shift, not idle > 15 min, account active)?
//   5. rbac.requirePermission(): (role, permission) ∈ RP ?  else 403 + audit
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../../config/db');
const { permissionsOf } = require('./rbac');
const L = require('../../config/limits');

const SECRET = () => process.env.JWT_SECRET || 'dev-secret';
const httpError = (status, msg, code) => Object.assign(new Error(msg), { status, code });

async function auditAs(userId, action, entityId, detail) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET @actor_id = ?', [userId]);
    await conn.query('CALL sp_audit(?,?,?,?)', [action, 'user', entityId, detail]);
  } finally { await conn.query('SET @actor_id = NULL'); conn.release(); }
}

const idleLimitFor = (role) => (L.idleExemptRoles().includes(role) ? null : L.idleLogoutMin());

/** Create the login session + signed token (after password OR fingerprint). */
async function issueSession(userId, method = 'password') {
  const [[u]] = await pool.query(
    `SELECT u.id, u.full_name, u.active, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`, [userId]);
  if (!u || !u.active) throw httpError(401, 'This account is disabled');
  const jti = crypto.randomUUID();
  const hours = L.loginShiftHours();
  await pool.query(
    `INSERT INTO user_sessions (id, user_id, method, expires_at) VALUES (?,?,?, NOW() + INTERVAL ? HOUR)`,
    [jti, u.id, method, hours]);
  const user = { id: u.id, name: u.full_name, role: u.role };
  const token = jwt.sign({ ...user, jti }, SECRET(), { expiresIn: `${hours}h` });
  return { token, user: { ...user, permissions: permissionsOf(u.role), idleLimitMin: idleLimitFor(u.role) } };
}

async function login(username, password) {
  const [rows] = await pool.query(
    `SELECT id, password_hash, active, failed_logins, locked_until,
            locked_until > NOW() AS is_locked, TIME_FORMAT(locked_until, '%H:%i') AS until
       FROM users WHERE username = ?`, [username]);
  const u = rows[0];
  if (!u || !u.active) throw httpError(401, 'Wrong username or password');      // same message: don't reveal which usernames exist
  if (u.is_locked) {
    await auditAs(u.id, 'LOGIN_BLOCKED', u.id, 'tried while locked');
    throw httpError(423, `Too many wrong passwords. This account is locked until ${u.until}.`, 'LOCKED');
  }
  if (!(await bcrypt.compare(password || '', u.password_hash))) {
    const fails = u.failed_logins + 1;
    if (fails >= L.maxFailedLogins()) {
      await pool.query('UPDATE users SET failed_logins = 0, locked_until = NOW() + INTERVAL ? MINUTE WHERE id = ?', [L.lockMin(), u.id]);
      await auditAs(u.id, 'LOGIN_LOCKED', u.id, `${fails} wrong passwords - locked ${L.lockMin()} min`);
      throw httpError(423, `Too many wrong passwords. This account is locked for ${L.lockMin()} minutes.`, 'LOCKED');
    }
    await pool.query('UPDATE users SET failed_logins = ? WHERE id = ?', [fails, u.id]);
    await auditAs(u.id, 'LOGIN_FAILED', u.id, `wrong password (${fails} of ${L.maxFailedLogins()})`);
    throw httpError(401, `Wrong username or password (${L.maxFailedLogins() - fails} tries left before the account is locked)`);
  }
  await pool.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?', [u.id]);
  await auditAs(u.id, 'LOGIN', u.id, 'password');
  return issueSession(u.id, 'password');
}

async function endSession(jti, reason) {
  await pool.query('UPDATE user_sessions SET ended_at = NOW(), end_reason = ? WHERE id = ? AND ended_at IS NULL', [reason, jti]);
}

async function logout(req) {
  if (req.user && req.user.jti) {
    await endSession(req.user.jti, 'logout');
    await auditAs(req.user.id, 'LOGOUT', req.user.id, 'logged out');
  }
  return { ok: true };
}

/**
 * Middleware run on every request after login.
 * The browser sends X-Idle-Seconds = seconds since the person last tapped or
 * typed (auto-refresh timers do not count as activity).
 */
async function authenticate(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Please log in', code: 'NO_SESSION' });
  let claims;
  try { claims = jwt.verify(token, SECRET()); } catch {
    return res.status(401).json({ error: 'Session expired - please log in again', code: 'SESSION_ENDED' });
  }
  try {
    if (claims.jti) {                     // tokens from before sessions existed have no jti: allowed until they expire
      const [[s]] = await pool.query(
        `SELECT s.ended_at, s.expires_at < NOW() AS expired, u.active,
                TIMESTAMPDIFF(SECOND, s.last_seen_at, NOW()) AS since_seen
           FROM user_sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`, [claims.jti]);
      if (!s || s.ended_at) return res.status(401).json({ error: 'You were logged out - please log in again', code: 'SESSION_ENDED' });
      if (s.expired) { await endSession(claims.jti, 'expired'); return res.status(401).json({ error: 'Your shift login has expired - please log in again', code: 'SESSION_ENDED' }); }
      if (!s.active) { await endSession(claims.jti, 'disabled'); return res.status(401).json({ error: 'This account is disabled', code: 'SESSION_ENDED' }); }
      const limit = idleLimitFor(claims.role);
      const idle = Number(req.headers['x-idle-seconds'] || 0);
      if (limit && idle > limit * 60) {
        await endSession(claims.jti, 'idle');
        return res.status(401).json({ error: `Logged out after ${limit} minutes with no activity`, code: 'SESSION_ENDED' });
      }
      if (Number(s.since_seen) >= 60) pool.query('UPDATE user_sessions SET last_seen_at = NOW() WHERE id = ?', [claims.jti]).catch(() => {});
    }
    req.user = { id: claims.id, name: claims.name, role: claims.role, jti: claims.jti };
    next();
  } catch (e) { next(e); }
}

module.exports = { login, logout, authenticate, issueSession, idleLimitFor, endSession };
