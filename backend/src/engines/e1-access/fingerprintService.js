// =====================================================================
// E1 ACCESS CONTROL - fingerprint login (WebAuthn / passkeys)
//
// Browsers cannot read a fingerprint sensor directly. Instead, WebAuthn
// asks the device's own sensor (Touch ID, Windows Hello, Android/iPhone
// fingerprint) to unlock a private key that never leaves the device.
//
//  Register (once, while logged in with the password):
//    server -> random challenge -> device creates a key pair after the
//    finger is scanned -> server stores only the PUBLIC key.
//  Log in:
//    server -> new random challenge -> device signs it after the finger is
//    scanned -> server verifies the signature with the stored public key.
//
// A stolen database therefore contains no fingerprints and no passwords
// that work: public keys cannot sign anything.
// =====================================================================
const crypto = require('crypto');
const {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const { pool, withTransaction } = require('../../config/db');
const { issueSession } = require('./auth');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const RP_ID = () => process.env.RP_ID || 'localhost';
const ORIGINS = () => (process.env.ORIGINS || 'http://localhost:5173,http://localhost:4000').split(',').map((s) => s.trim());
const RP_NAME = () => process.env.RESTAURANT_NAME || 'TallyTable';

// Challenges are single-use and expire after 5 minutes (kept in memory).
const challenges = new Map();
function putChallenge(key, value) {
  challenges.set(key, { ...value, expires: Date.now() + 5 * 60 * 1000 });
  for (const [k, v] of challenges) if (v.expires < Date.now()) challenges.delete(k);
}
function takeChallenge(key) {
  const v = challenges.get(key);
  challenges.delete(key);                      // single use: replaying an old answer fails
  if (!v || v.expires < Date.now()) throw httpError(400, 'The fingerprint request expired - please try again');
  return v;
}

async function audit(conn, actorId, action, entityId, details) {
  await conn.query('SET @actor_id = ?', [actorId]);
  await conn.query('CALL sp_audit(?,?,?,?)', [action, 'user', entityId, details]);
}

// ---------- registration (user is already logged in) ----------
async function registerOptions(user) {
  const [[u]] = await pool.query('SELECT id, username, full_name FROM users WHERE id=?', [user.id]);
  const [creds] = await pool.query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id=?', [user.id]);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME(), rpID: RP_ID(), userName: u.username, userDisplayName: u.full_name,
    userID: new TextEncoder().encode(String(u.id)), attestationType: 'none',
    excludeCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports ? c.transports.split(',') : undefined })),
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
  });
  putChallenge(`reg:${u.id}`, { challenge: options.challenge });
  return options;
}

async function registerVerify(user, { response, deviceName }) {
  const { challenge } = takeChallenge(`reg:${user.id}`);
  let v;
  try {
    v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: ORIGINS(),
                                           expectedRPID: RP_ID(), requireUserVerification: true });
  } catch (e) { throw httpError(400, `Fingerprint could not be registered: ${e.message}`); }
  if (!v.verified) throw httpError(400, 'Fingerprint could not be verified');
  const { credential } = v.registrationInfo;
  return withTransaction(user.id, async (conn) => {
    const name = (deviceName || 'This device').trim().slice(0, 60);
    const [r] = await conn.query(
      `INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter, transports, device_name)
       VALUES (?,?,?,?,?,?)`,
      [user.id, credential.id, Buffer.from(credential.publicKey).toString('base64url'), credential.counter,
       (credential.transports || []).join(',') || null, name]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['FINGERPRINT_ADDED', 'user', user.id, `device: ${name}`]);
    return { id: r.insertId, deviceName: name };
  });
}

// ---------- login (no session yet) ----------
async function loginOptions({ username }) {
  let userId = null;
  let allow = [];
  if (username) {
    const [[u]] = await pool.query('SELECT id, active FROM users WHERE username=?', [username]);
    if (!u || !u.active) throw httpError(404, 'No active user with that username');
    const [creds] = await pool.query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id=?', [u.id]);
    if (!creds.length) throw httpError(404, 'No fingerprint set up for this user yet. Log in with your password, then add it from your profile.');
    userId = u.id;
    allow = creds.map((c) => ({ id: c.credential_id, transports: c.transports ? c.transports.split(',') : undefined }));
  }
  // With no username the device offers every fingerprint login saved for this site.
  const options = await generateAuthenticationOptions({ rpID: RP_ID(), allowCredentials: allow, userVerification: 'required' });
  const challengeId = crypto.randomUUID();
  putChallenge(`login:${challengeId}`, { challenge: options.challenge, userId });
  return { challengeId, options };
}

/** Check a fingerprint answer; returns the matching credential row. Used by login and clock-in. */
async function verifyAssertion({ challengeId, response }) {
  const { challenge, userId } = takeChallenge(`login:${challengeId}`);
  const [[cred]] = await pool.query(
    `SELECT c.*, u.active FROM webauthn_credentials c JOIN users u ON u.id = c.user_id WHERE c.credential_id=?`, [response && response.id]);
  if (!cred) throw httpError(401, 'This fingerprint is not registered here');
  if (userId && cred.user_id !== userId) throw httpError(401, 'This fingerprint belongs to a different user');
  if (!cred.active) throw httpError(401, 'This account is disabled');
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: ORIGINS(), expectedRPID: RP_ID(),
      requireUserVerification: true,
      credential: { id: cred.credential_id, publicKey: new Uint8Array(Buffer.from(cred.public_key, 'base64url')),
                    counter: Number(cred.counter), transports: cred.transports ? cred.transports.split(',') : undefined },
    });
  } catch (e) { throw httpError(401, `Fingerprint check failed: ${e.message}`); }
  if (!v.verified) throw httpError(401, 'Fingerprint not recognised');
  await pool.query('UPDATE webauthn_credentials SET counter=?, last_used_at=NOW() WHERE id=?', [v.authenticationInfo.newCounter, cred.id]);
  return cred;
}

async function loginVerify({ challengeId, response }) {
  const cred = await verifyAssertion({ challengeId, response });
  const conn = await pool.getConnection();
  try { await audit(conn, cred.user_id, 'LOGIN', cred.user_id, `fingerprint · ${cred.device_name}`); }
  finally { await conn.query('SET @actor_id = NULL'); conn.release(); }
  return issueSession(cred.user_id, 'fingerprint');
}

/** A logged-in user proves it is really them (e.g. before clocking in). */
async function checkOptionsFor(userId) {
  const [[u]] = await pool.query('SELECT username FROM users WHERE id=?', [userId]);
  return loginOptions({ username: u.username });
}

// ---------- manage ----------
async function listMine(userId) {
  const [rows] = await pool.query(
    'SELECT id, device_name, created_at, last_used_at FROM webauthn_credentials WHERE user_id=? ORDER BY id', [userId]);
  return rows;
}

async function removeMine(user, id) {
  return withTransaction(user.id, async (conn) => {
    const [r] = await conn.query('DELETE FROM webauthn_credentials WHERE id=? AND user_id=?', [id, user.id]);
    if (!r.affectedRows) throw httpError(404, 'Not found');
    await conn.query('CALL sp_audit(?,?,?,?)', ['FINGERPRINT_REMOVED', 'user', user.id, `credential ${id}`]);
    return { ok: true };
  });
}

/** Owner: remove every fingerprint of a staff member (lost phone, left the job). */
async function resetForUser(owner, userId) {
  return withTransaction(owner.id, async (conn) => {
    const [r] = await conn.query('DELETE FROM webauthn_credentials WHERE user_id=?', [userId]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['FINGERPRINT_RESET', 'user', userId, `${r.affectedRows} removed by owner`]);
    return { removed: r.affectedRows };
  });
}

module.exports = { registerOptions, registerVerify, loginOptions, loginVerify, verifyAssertion, checkOptionsFor, listMine, removeMine, resetForUser };
