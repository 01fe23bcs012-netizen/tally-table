// Shift cash closing (Cashier). The system knows how much CASH this
// cashier accepted since their last closing; the cashier counts the
// drawer and enters the amount. Any difference is stored, audited, and
// alerted to the Owner and Manager - a classic leakage point.
const { pool, withTransaction } = require('../../config/db');
const { notifyRoles } = require('../e5-audit/notifyService');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const r2 = (x) => Math.round(Number(x) * 100) / 100;

async function periodStart(conn, cashierId) {
  const [[last]] = await conn.query(
    'SELECT MAX(period_end) AS t FROM cash_closings WHERE cashier_id=?', [cashierId]);
  const [[today]] = await conn.query('SELECT CAST(CURDATE() AS DATETIME) AS t');
  return last.t && last.t > today.t ? last.t : today.t;
}

async function summary(cashierId, conn = pool) {
  const since = await periodStart(conn, cashierId);
  const [rows] = await conn.query(
    `SELECT method, COUNT(*) AS n, SUM(amount) AS total FROM payments
      WHERE received_by=? AND created_at > ? GROUP BY method`, [cashierId, since]);
  const by = Object.fromEntries(rows.map((x) => [x.method, { n: Number(x.n), total: r2(x.total) }]));
  const pick = (m) => by[m] || { n: 0, total: 0 };
  return { since, cash: pick('cash'), card: pick('card'), upi: pick('upi'),
           bills: rows.reduce((s, x) => s + Number(x.n), 0) };
}

async function closeShift({ user, counted, note }) {
  counted = Number(counted);
  if (!(counted >= 0)) throw httpError(400, 'Enter the cash you counted in the drawer');
  return withTransaction(user.id, async (conn) => {
    await conn.query('SELECT id FROM users WHERE id=? FOR UPDATE', [user.id]);   // one closing at a time per cashier
    const s = await summary(user.id, conn);
    const [[now]] = await conn.query('SELECT NOW() AS t');
    const difference = r2(counted - s.cash.total);
    if (difference !== 0 && !(note || '').trim()) throw httpError(400, 'The count does not match - add a note explaining the difference');
    const [r] = await conn.query(
      `INSERT INTO cash_closings (cashier_id, period_start, period_end, bills_count, expected_cash, counted_cash,
                                  card_total, upi_total, difference, note) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [user.id, s.since, now.t, s.bills, s.cash.total, counted, s.card.total, s.upi.total, difference, (note || '').trim() || null]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['CASH_CLOSED', 'cash_closing', r.insertId,
      `expected ${s.cash.total}; counted ${counted}; difference ${difference}`]);
    if (difference !== 0) {
      await notifyRoles(conn, ['Owner', 'Manager'], {
        kind: 'CASH_MISMATCH', entity: 'cash_closing', entityId: r.insertId,
        title: `Cash ${difference < 0 ? 'short' : 'over'} by ₹${Math.abs(difference).toFixed(2)}`,
        body: `${user.name} closed the shift: expected ₹${s.cash.total.toFixed(2)} cash, counted ₹${counted.toFixed(2)}. Note: ${(note || '').trim()}`,
      });
    }
    return { id: r.insertId, expected: s.cash.total, counted, difference };
  });
}

async function listClosings({ days = 7, cashierId } = {}) {
  const [rows] = await pool.query(
    `SELECT c.*, u.full_name AS cashier FROM cash_closings c JOIN users u ON u.id=c.cashier_id
      WHERE c.created_at >= CURDATE() - INTERVAL ? DAY ${cashierId ? 'AND c.cashier_id = ?' : ''}
      ORDER BY c.id DESC LIMIT 50`, cashierId ? [days, cashierId] : [days]);
  return rows;
}

module.exports = { summary, closeShift, listClosings };
