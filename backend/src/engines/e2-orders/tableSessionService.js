// =====================================================================
// E2 TABLE SESSIONS - guests seated -> bill paid, with a time limit
//
//   FREE --seat guests--> OCCUPIED --(SESSION_MAX_MIN, default 180 min)--> OVERDUE
//   OCCUPIED/OVERDUE --bill created--> WAITING TO PAY --paid--> FREE
//   OVERDUE --Manager extends (+30 min, logged)--> OCCUPIED
//
// While a table is OVERDUE no new KOT is accepted (orderService.addKot).
// OS link: a periodic timer job (every 60 s, like a timer interrupt) sends
// the "30 minutes left" and "overdue" alerts once each. The index
// (status, session_ends_at) lets it find those tables without scanning
// every order.
// =====================================================================
const { pool, withTransaction } = require('../../config/db');
const { notifyRoles } = require('../e5-audit/notifyService');
const L = require('../../config/limits');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });

/** Running dine-in sessions with minutes used / left (Manager view and Tables screen). */
async function listSessions() {
  const [rows] = await pool.query(
    `SELECT o.id AS order_id, o.status, t.label AS table_label, u.full_name AS captain, o.created_at,
            o.session_ends_at, TIMESTAMPDIFF(MINUTE, o.created_at, NOW()) AS minutes_used,
            TIMESTAMPDIFF(MINUTE, NOW(), o.session_ends_at) AS minutes_left, e.full_name AS extended_by
       FROM orders o JOIN dining_tables t ON t.id = o.table_id JOIN users u ON u.id = o.captain_id
       LEFT JOIN users e ON e.id = o.extended_by
      WHERE o.order_type = 'dine_in' AND o.status IN ('open','billed')
      ORDER BY o.session_ends_at`);
  return {
    maxMin: L.sessionMaxMin(), warnMin: L.sessionWarnMin(), extendMin: L.sessionExtendMin(),
    sessions: rows.map((r) => ({ ...r, minutes_used: Number(r.minutes_used), minutes_left: r.minutes_left === null ? null : Number(r.minutes_left),
      state: r.status === 'billed' ? 'billed' : r.minutes_left !== null && Number(r.minutes_left) < 0 ? 'overdue'
           : r.minutes_left !== null && Number(r.minutes_left) <= L.sessionWarnMin() ? 'ending' : 'ok' })),
  };
}

/** Manager gives an overdue (or nearly overdue) table more time. */
async function extend({ orderId, user, minutes }) {
  const m = Math.min(120, Math.max(5, Number(minutes) || L.sessionExtendMin()));
  return withTransaction(user.id, async (conn) => {
    const [[o]] = await conn.query(
      `SELECT o.status, o.order_type, t.label FROM orders o LEFT JOIN dining_tables t ON t.id=o.table_id WHERE o.id=? FOR UPDATE`, [orderId]);
    if (!o) throw httpError(404, 'Order not found');
    if (o.order_type !== 'dine_in' || o.status === 'paid') throw httpError(409, 'Only a running table session can be extended');
    await conn.query(
      `UPDATE orders SET session_ends_at = GREATEST(IFNULL(session_ends_at, NOW()), NOW()) + INTERVAL ? MINUTE,
              session_warned = FALSE, session_overdue_alerted = FALSE, extended_by = ? WHERE id = ?`, [m, user.id, orderId]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['SESSION_EXTENDED', 'order', orderId, `table ${o.label}: +${m} min`]);
    return { orderId, extendedMin: m };
  });
}

/** Timer job: one alert at "warn" time and one when overdue. */
async function checkSessions() {
  return withTransaction(0, async (conn) => {
    const [ending] = await conn.query(
      `SELECT o.id, t.label, TIMESTAMPDIFF(MINUTE, NOW(), o.session_ends_at) AS left_min FROM orders o JOIN dining_tables t ON t.id=o.table_id
        WHERE o.status='open' AND o.session_ends_at IS NOT NULL AND NOT o.session_warned
          AND o.session_ends_at > NOW() AND o.session_ends_at <= NOW() + INTERVAL ? MINUTE FOR UPDATE`, [L.sessionWarnMin()]);
    for (const s of ending) {
      await conn.query('UPDATE orders SET session_warned=TRUE WHERE id=?', [s.id]);
      await notifyRoles(conn, ['Manager', 'Captain'], { kind: 'SESSION_ENDING', entity: 'order', entityId: s.id,
        title: `Table ${s.label}: ${s.left_min} min left`, body: `The table session (order ${s.id}) reaches the ${L.sessionMaxMin()}-minute limit soon.` });
    }
    const [over] = await conn.query(
      `SELECT o.id, t.label FROM orders o JOIN dining_tables t ON t.id=o.table_id
        WHERE o.status='open' AND o.session_ends_at IS NOT NULL AND o.session_ends_at <= NOW() AND NOT o.session_overdue_alerted FOR UPDATE`);
    for (const s of over) {
      await conn.query('UPDATE orders SET session_overdue_alerted=TRUE, session_warned=TRUE WHERE id=?', [s.id]);
      await conn.query('CALL sp_audit(?,?,?,?)', ['SESSION_OVERDUE', 'order', s.id, `table ${s.label}`]);
      await notifyRoles(conn, ['Manager', 'Captain'], { kind: 'SESSION_OVERDUE', entity: 'order', entityId: s.id,
        title: `Table ${s.label} is over the time limit`, body: `No new KOTs until the bill is closed or the Manager extends the session (Today → Table sessions).` });
    }
    return { warned: ending.length, overdue: over.length };
  });
}

function startScheduler() {
  const run = () => checkSessions().catch((e) => console.error('table session check failed:', e.message));
  run();
  setInterval(run, 60 * 1000).unref();
}

module.exports = { listSessions, extend, checkSessions, startScheduler };
