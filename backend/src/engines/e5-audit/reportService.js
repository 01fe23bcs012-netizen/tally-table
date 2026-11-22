// E5 - Owner / Manager reports
const { pool } = require('../../config/db');

async function salesByDay(days = 14) {
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(day,'%Y-%m-%d') AS day, bills, paid_bills, voided_bills, revenue
       FROM v_daily_sales WHERE day >= CURDATE() - INTERVAL ? DAY ORDER BY day`, [days]);
  return rows;
}

async function staffCancellations() {
  const [rows] = await pool.query(
    `SELECT v.* FROM v_staff_cancellations v JOIN users u ON u.id=v.user_id JOIN roles r ON r.id=u.role_id
      WHERE r.name='Captain' ORDER BY late_cancellations DESC, cancellations DESC`);
  return rows;
}

async function unbilledNow() {
  const [rows] = await pool.query(
    `SELECT * FROM v_unbilled_kot_lines WHERE created_at < NOW() - INTERVAL 2 HOUR ORDER BY created_at DESC LIMIT 200`);
  return rows;
}

module.exports = { salesByDay, staffCancellations, unbilledNow };
