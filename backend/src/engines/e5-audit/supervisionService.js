// =====================================================================
// E5 SUPERVISION - staff hours, camera events, tables served
//
// Hours worked   : fingerprint clock in / out (exact, per person, no faces)
// Camera         : the browser on the camera device runs an AI model and
//                  sends only EVENTS here - phone use, food leaving the
//                  kitchen pass, people count. No video is ever uploaded.
// Food check     : food the camera saw leave the pass vs items the system
//                  marked served, hour by hour. More food out than served
//                  is a lead worth checking (food served but never entered).
// Tables         : computed from orders and bills - no camera needed.
// =====================================================================
const { pool, withTransaction } = require('../../config/db');
const finger = require('../e1-access/fingerprintService');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const EVENT_TYPES = new Set(['PHONE_USE', 'FOOD_OUT', 'PEOPLE_COUNT', 'PRESENCE']);
const MODES = new Set(['staff_area', 'kitchen_pass']);
const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------- attendance ----------
async function myShift(userId) {
  const [[open]] = await pool.query(
    'SELECT id, clock_in, method FROM staff_shifts WHERE user_id=? AND clock_out IS NULL ORDER BY id DESC LIMIT 1', [userId]);
  const [[hasFp]] = await pool.query('SELECT COUNT(*) AS n FROM webauthn_credentials WHERE user_id=?', [userId]);
  const [[today]] = await pool.query(
    `SELECT IFNULL(SUM(TIMESTAMPDIFF(SECOND, GREATEST(clock_in, CURDATE()), IFNULL(clock_out, NOW()))),0) AS secs
       FROM staff_shifts WHERE user_id=? AND IFNULL(clock_out, NOW()) >= CURDATE()`, [userId]);
  return { clockedIn: !!open, since: open ? open.clock_in : null, hasFingerprint: Number(hasFp.n) > 0,
           todayHours: Math.round(Number(today.secs) / 36) / 100 };
}

/** Clock in or out. If the user has a fingerprint set up, it must be checked first. */
async function clock(user, { challengeId, response } = {}) {
  const status = await myShift(user.id);
  let method = 'no_fingerprint';
  if (status.hasFingerprint) {
    if (!challengeId || !response) throw httpError(400, 'Touch the fingerprint sensor to clock in or out');
    const cred = await finger.verifyAssertion({ challengeId, response });
    if (cred.user_id !== user.id) throw httpError(403, 'That fingerprint belongs to someone else');
    method = 'fingerprint';
  }
  return withTransaction(user.id, async (conn) => {
    const [[open]] = await conn.query(
      'SELECT id FROM staff_shifts WHERE user_id=? AND clock_out IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE', [user.id]);
    if (open) {
      await conn.query('UPDATE staff_shifts SET clock_out=NOW() WHERE id=?', [open.id]);
      await conn.query('CALL sp_audit(?,?,?,?)', ['CLOCK_OUT', 'user', user.id, method]);
      return { clockedIn: false };
    }
    await conn.query('INSERT INTO staff_shifts (user_id, clock_in, method) VALUES (?, NOW(), ?)', [user.id, method]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['CLOCK_IN', 'user', user.id, method]);
    return { clockedIn: true, method };
  });
}

/** Hours per person per day for the last N days (a shift crossing midnight is split between days). */
async function hoursReport(days = 7) {
  const [shifts] = await pool.query(
    `SELECT s.user_id, u.full_name, r.name AS role, s.clock_in, s.clock_out, s.method,
            IFNULL(s.clock_out, NOW()) AS clock_end
       FROM staff_shifts s JOIN users u ON u.id=s.user_id JOIN roles r ON r.id=u.role_id
      WHERE IFNULL(s.clock_out, NOW()) >= CURDATE() - INTERVAL ? DAY ORDER BY s.clock_in`, [days - 1]);
  const people = new Map();
  const toDate = (s) => new Date(s.replace(' ', 'T'));
  for (const s of shifts) {
    const p = people.get(s.user_id) || { userId: s.user_id, name: s.full_name, role: s.role, days: {}, total: 0,
      clockedIn: false, unverified: 0 };
    let a = toDate(s.clock_in); const b = toDate(s.clock_end);   // open shift ends at MySQL NOW(), same clock as clock_in (D-07)
    if (!s.clock_out) p.clockedIn = true;
    if (s.method === 'no_fingerprint') p.unverified += 1;
    while (a < b) {                                     // split at midnight
      const next = new Date(a); next.setHours(24, 0, 0, 0);
      const end = next < b ? next : b;
      const h = (end - a) / 3600000;
      const k = localDay(a);
      p.days[k] = Math.round(((p.days[k] || 0) + h) * 100) / 100;
      p.total = Math.round((p.total + h) * 100) / 100;
      a = end;
    }
    people.set(s.user_id, p);
  }
  return [...people.values()].sort((x, y) => y.total - x.total);
}

// ---------- camera ----------
async function recordCameraEvents(user, { cameraName, mode, events }) {
  if (!MODES.has(mode)) throw httpError(400, 'Unknown camera mode');
  if (!Array.isArray(events) || !events.length) return { saved: 0 };
  if (events.length > 500) throw httpError(400, 'Too many events in one batch');
  const rows = events.filter((e) => EVENT_TYPES.has(e.type)).map((e) => [
    String(cameraName || 'Camera').slice(0, 40), mode, e.type, e.label ? String(e.label).slice(0, 30) : null,
    Math.max(1, Math.min(50, Number(e.qty) || 1)), e.durationS ? Math.round(e.durationS) : null,
    e.people !== undefined ? Math.min(255, Math.round(e.people)) : null,
    e.confidence ? Math.round(e.confidence * 1000) / 1000 : null,
    new Date(e.at || Date.now()), user.id, Number.isInteger(e.userId) ? e.userId : null]);
  if (rows.length) {
    await pool.query(
      `INSERT INTO camera_events (camera_name, mode, event_type, label, qty, duration_s, people, confidence, occurred_at, reported_by, user_id)
       VALUES ?`, [rows]);
  }
  return { saved: rows.length };
}

async function cameraReport(day) {
  const d = day || localDay();
  const q = async (sql, p) => (await pool.query(sql, p))[0];
  const phone = await q(
    `SELECT camera_name, HOUR(occurred_at) AS hour, COUNT(*) AS times, SUM(duration_s) AS seconds
       FROM camera_events WHERE event_type='PHONE_USE' AND DATE(occurred_at)=? GROUP BY camera_name, HOUR(occurred_at) ORDER BY hour`, [d]);
  const foodOut = await q(
    `SELECT HOUR(occurred_at) AS hour, SUM(qty) AS qty FROM camera_events
      WHERE event_type='FOOD_OUT' AND DATE(occurred_at)=? GROUP BY HOUR(occurred_at)`, [d]);
  const served = await q(
    `SELECT HOUR(updated_at) AS hour, SUM(qty) AS qty FROM order_items
      WHERE status='served' AND DATE(updated_at)=? GROUP BY HOUR(updated_at)`, [d]);
  const people = await q(
    `SELECT camera_name, HOUR(occurred_at) AS hour, ROUND(AVG(people),1) AS avg_people, MAX(people) AS max_people
       FROM camera_events WHERE event_type='PEOPLE_COUNT' AND DATE(occurred_at)=? GROUP BY camera_name, HOUR(occurred_at) ORDER BY hour`, [d]);
  const cams = await q(
    `SELECT camera_name, mode, MAX(occurred_at) AS last_seen FROM camera_events WHERE DATE(occurred_at)=? GROUP BY camera_name, mode`, [d]);
  const hours = [...new Set([...foodOut, ...served].map((x) => Number(x.hour)))].sort((a, b) => a - b);
  const fo = new Map(foodOut.map((x) => [Number(x.hour), Number(x.qty)]));
  const sv = new Map(served.map((x) => [Number(x.hour), Number(x.qty)]));
  const foodCheck = hours.map((h) => {
    const out = fo.get(h) || 0, srv = sv.get(h) || 0;
    return { hour: h, cameraOut: out, systemServed: srv, gap: out - srv, flag: out - srv >= 2 };
  });
  const perPerson = await q(
    `SELECT IFNULL(u.full_name, 'Unrecognised person') AS name, ce.user_id,
            SUM(ce.event_type='PRESENCE') AS minutes_seen,
            SUM(ce.event_type='PHONE_USE') AS phone_times, IFNULL(SUM(CASE WHEN ce.event_type='PHONE_USE' THEN ce.duration_s END),0) AS phone_seconds,
            MIN(CASE WHEN ce.event_type='PRESENCE' THEN ce.occurred_at END) AS first_seen,
            MAX(CASE WHEN ce.event_type='PRESENCE' THEN ce.occurred_at END) AS last_seen
       FROM camera_events ce LEFT JOIN users u ON u.id=ce.user_id
      WHERE DATE(ce.occurred_at)=? AND ce.event_type IN ('PRESENCE','PHONE_USE')
      GROUP BY ce.user_id, u.full_name ORDER BY minutes_seen DESC`, [d]);
  return { day: d, cameras: cams, phone, people, foodCheck, perPerson,
           totals: { phoneTimes: phone.reduce((s, x) => s + Number(x.times), 0),
                     phoneMinutes: Math.round(phone.reduce((s, x) => s + Number(x.seconds || 0), 0) / 60),
                     cameraOut: [...fo.values()].reduce((a, b) => a + b, 0),
                     systemServed: [...sv.values()].reduce((a, b) => a + b, 0) } };
}

// ---------- tables served (from orders and bills) ----------
async function tablesReport(day) {
  const d = day || localDay();
  const perTable = (await pool.query(
    `SELECT t.label, COUNT(DISTINCT o.id) AS turns, IFNULL(SUM(b.total),0) AS revenue,
            ROUND(AVG(TIMESTAMPDIFF(MINUTE, o.created_at, b.paid_at))) AS avg_minutes
       FROM dining_tables t
       LEFT JOIN orders o ON o.table_id=t.id AND DATE(o.created_at)=? AND o.status='paid'
       LEFT JOIN bills b ON b.order_id=o.id AND b.status='paid'
      GROUP BY t.id ORDER BY t.id`, [d]))[0];
  const perCaptain = (await pool.query(
    `SELECT u.full_name AS captain, COUNT(DISTINCT o.id) AS orders,
            COUNT(DISTINCT CASE WHEN o.order_type='dine_in' THEN o.id END) AS tables_served,
            IFNULL(SUM(CASE WHEN b.status='paid' THEN b.total END),0) AS revenue
       FROM orders o JOIN users u ON u.id=o.captain_id LEFT JOIN bills b ON b.order_id=o.id
      WHERE DATE(o.created_at)=? GROUP BY u.id ORDER BY tables_served DESC`, [d]))[0];
  const [[byType]] = await pool.query(
    `SELECT SUM(order_type='dine_in') AS dine_in, SUM(order_type='takeaway') AS takeaway, SUM(order_type='delivery') AS delivery
       FROM orders WHERE DATE(created_at)=?`, [d]);
  return { day: d, perTable, perCaptain,
           byType: { dineIn: Number(byType.dine_in || 0), takeaway: Number(byType.takeaway || 0), delivery: Number(byType.delivery || 0) },
           tablesServed: perTable.reduce((s, t) => s + Number(t.turns), 0) };
}

module.exports = { myShift, clock, hoursReport, recordCameraEvents, cameraReport, tablesReport };
