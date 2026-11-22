// =====================================================================
// End-of-day report: one page with everything that happened in a day -
// money, orders, tables, leakage signs, stock, and every staff member's
// hours, camera presence, phone use and activity.
// A reminder is sent to the Owner and Manager at DAY_REPORT_TIME (22:30).
// =====================================================================
const { pool } = require('../../config/db');
const { notifyRoles } = require('./notifyService');

const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const n = (x) => Number(x || 0);

async function build(day) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? day : localDay();
  const q = async (sql, p = []) => (await pool.query(sql, p))[0];
  const one = async (sql, p = []) => (await q(sql, p))[0];

  const money = await one(
    `SELECT COUNT(*) AS paid, IFNULL(SUM(total),0) AS revenue, IFNULL(AVG(total),0) AS avg_bill, IFNULL(SUM(tax),0) AS tax
       FROM bills WHERE status='paid' AND DATE(paid_at)=?`, [d]);
  const orders = await one(
    `SELECT COUNT(*) AS total, SUM(order_type='dine_in') AS dine_in, SUM(order_type='takeaway') AS takeaway,
            SUM(order_type='delivery') AS delivery FROM orders WHERE DATE(created_at)=?`, [d]);
  const methods = await q(
    `SELECT p.method, COUNT(*) AS n, SUM(p.amount) AS total FROM payments p JOIN bills b ON b.id=p.bill_id
      WHERE DATE(p.created_at)=? AND b.status='paid' GROUP BY p.method`, [d]);
  const topDishes = await q(
    `SELECT mi.name, mi.size, SUM(bi.qty) AS qty, SUM(bi.qty*bi.unit_price) AS revenue
       FROM bill_items bi JOIN bills b ON b.id=bi.bill_id JOIN order_items oi ON oi.id=bi.order_item_id
       JOIN menu_items mi ON mi.id=oi.menu_item_id WHERE b.status<>'voided' AND DATE(b.created_at)=?
      GROUP BY mi.id ORDER BY qty DESC LIMIT 5`, [d]);
  const discounts = await q(
    `SELECT b.id, b.discount, b.discount_reason, u.full_name AS cashier FROM bills b JOIN users u ON u.id=b.cashier_id
      WHERE b.discount > 0 AND DATE(b.created_at)=? ORDER BY b.discount DESC`, [d]);
  const voids = await q(
    `SELECT b.id, b.total, b.voided_after_payment, u.full_name AS cashier FROM bills b JOIN users u ON u.id=b.cashier_id
      WHERE b.status='voided' AND DATE(b.voided_at)=?`, [d]);
  const cancels = await q(
    `SELECT cr.id, cr.status_at_request, cr.decision, cr.reason, u.full_name AS captain, mi.name AS item, oi.qty*oi.unit_price AS value
       FROM cancellation_requests cr JOIN users u ON u.id=cr.requested_by JOIN order_items oi ON oi.id=cr.order_item_id
       JOIN menu_items mi ON mi.id=oi.menu_item_id WHERE DATE(cr.created_at)=?`, [d]);
  const unbilled = await one(
    `SELECT COUNT(*) AS line_count, IFNULL(SUM(line_value),0) AS value FROM v_unbilled_kot_lines
      WHERE DATE(created_at)=? AND created_at < NOW() - INTERVAL 2 HOUR`, [d]);
  const cash = await q(
    `SELECT c.expected_cash, c.counted_cash, c.difference, c.note, u.full_name AS cashier FROM cash_closings c
       JOIN users u ON u.id=c.cashier_id WHERE DATE(c.created_at)=?`, [d]);
  const stock = await one(
    `SELECT IFNULL(SUM(CASE WHEN kind='sale' THEN qty END),0) AS sold, IFNULL(SUM(CASE WHEN kind='wastage' THEN qty END),0) AS wasted,
            IFNULL(SUM(CASE WHEN kind='receive' THEN qty END),0) AS received FROM stock_movements WHERE DATE(created_at)=?`, [d]);
  const lowStock = await q(`SELECT name, stock_qty, reorder_level FROM ingredients WHERE stock_qty < reorder_level ORDER BY name`);
  const food = await one(
    `SELECT IFNULL(SUM(CASE WHEN event_type='FOOD_OUT' THEN qty END),0) AS camera_out,
            SUM(event_type='PRESENCE' AND user_id IS NULL) AS unknown_minutes FROM camera_events WHERE DATE(occurred_at)=?`, [d]);
  const served = await one(`SELECT IFNULL(SUM(qty),0) AS served FROM order_items WHERE status='served' AND DATE(updated_at)=?`, [d]);

  // ---- staff: one row per active person ----
  const staff = await q(
    `SELECT u.id, u.full_name AS name, r.name AS role,
       (SELECT IFNULL(SUM(TIMESTAMPDIFF(SECOND, GREATEST(s.clock_in, ?), LEAST(IFNULL(s.clock_out, NOW()), ? + INTERVAL 1 DAY))),0)
          FROM staff_shifts s WHERE s.user_id=u.id AND s.clock_in < ? + INTERVAL 1 DAY AND IFNULL(s.clock_out, NOW()) > ?) AS shift_seconds,
       (SELECT MIN(s.clock_in) FROM staff_shifts s WHERE s.user_id=u.id AND DATE(s.clock_in)=?) AS first_in,
       (SELECT COUNT(*) FROM staff_shifts s WHERE s.user_id=u.id AND DATE(s.clock_in)=? AND s.method='no_fingerprint') AS unverified,
       (SELECT COUNT(*) FROM camera_events c WHERE c.user_id=u.id AND c.event_type='PRESENCE' AND DATE(c.occurred_at)=?) AS seen_minutes,
       (SELECT COUNT(*) FROM camera_events c WHERE c.user_id=u.id AND c.event_type='PHONE_USE' AND DATE(c.occurred_at)=?) AS phone_times,
       (SELECT IFNULL(SUM(duration_s),0) FROM camera_events c WHERE c.user_id=u.id AND c.event_type='PHONE_USE' AND DATE(c.occurred_at)=?) AS phone_seconds,
       (SELECT COUNT(*) FROM orders o WHERE o.captain_id=u.id AND DATE(o.created_at)=?) AS orders_taken,
       (SELECT COUNT(*) FROM cancellation_requests cr WHERE cr.requested_by=u.id AND DATE(cr.created_at)=?) AS cancellations,
       (SELECT COUNT(*) FROM bills b WHERE b.cashier_id=u.id AND DATE(b.created_at)=?) AS bills_made,
       (SELECT IFNULL(SUM(b.discount),0) FROM bills b WHERE b.cashier_id=u.id AND DATE(b.created_at)=?) AS discount_given
     FROM users u JOIN roles r ON r.id=u.role_id WHERE u.active ORDER BY r.id, u.full_name`,
    [d, d, d, d, d, d, d, d, d, d, d, d, d]);

  const flags = [];
  if (n(unbilled.line_count)) flags.push(`${n(unbilled.line_count)} served item(s) never billed (₹${n(unbilled.value).toFixed(0)})`);
  const late = cancels.filter((c) => ['ready', 'served'].includes(c.status_at_request));
  if (late.length) flags.push(`${late.length} cancellation(s) after the food was cooked`);
  const vap = voids.filter((v) => v.voided_after_payment);
  if (vap.length) flags.push(`${vap.length} bill(s) voided after payment`);
  const cashShort = cash.filter((c) => n(c.difference) !== 0);
  if (cashShort.length) flags.push(`${cashShort.length} cash closing(s) did not match`);
  if (n(food.camera_out) - n(served.served) >= 2) flags.push(`Camera saw ${n(food.camera_out)} plates leave, system served ${n(served.served)}`);
  if (n(food.unknown_minutes)) flags.push(`Unrecognised person on camera for ${n(food.unknown_minutes)} min`);
  const phoneHeavy = staff.filter((s) => n(s.phone_seconds) >= 600);
  if (phoneHeavy.length) flags.push(`${phoneHeavy.map((s) => s.name).join(', ')}: 10+ minutes on the phone`);

  return {
    day: d, generatedAt: new Date().toISOString(),
    money: { revenue: n(money.revenue), paidBills: n(money.paid), avgBill: n(money.avg_bill), tax: n(money.tax),
             methods: methods.map((m) => ({ method: m.method, n: n(m.n), total: n(m.total) })) },
    orders: { total: n(orders.total), dineIn: n(orders.dine_in), takeaway: n(orders.takeaway), delivery: n(orders.delivery) },
    topDishes: topDishes.map((t) => ({ ...t, qty: n(t.qty), revenue: n(t.revenue) })),
    discounts, voids, cancels, unbilled: { lines: n(unbilled.line_count), value: n(unbilled.value) }, cash,
    stock: { sold: n(stock.sold), wasted: n(stock.wasted), received: n(stock.received), low: lowStock },
    camera: { foodOut: n(food.camera_out), served: n(served.served), unknownMinutes: n(food.unknown_minutes) },
    staff: staff.map((s) => ({ ...s, hours: Math.round(n(s.shift_seconds) / 36) / 100, seen_minutes: n(s.seen_minutes),
      phone_times: n(s.phone_times), phone_seconds: n(s.phone_seconds), orders_taken: n(s.orders_taken),
      cancellations: n(s.cancellations), bills_made: n(s.bills_made), discount_given: n(s.discount_given), unverified: n(s.unverified) })),
    flags,
  };
}

/** Once a day, at DAY_REPORT_TIME, tell the Owner and Manager the report is ready. */
function startScheduler() {
  const check = async () => {
    const [hh, mm] = (process.env.DAY_REPORT_TIME || '22:30').split(':').map(Number);
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) return;
    const conn = await pool.getConnection();
    try {
      const [[done]] = await conn.query(`SELECT COUNT(*) AS c FROM notifications WHERE kind='DAY_REPORT' AND DATE(created_at)=CURDATE()`);
      if (Number(done.c)) return;
      const r = await build(localDay());
      await notifyRoles(conn, ['Owner', 'Manager'], {
        kind: 'DAY_REPORT', title: `Today's report is ready`,
        body: `Revenue ₹${r.money.revenue.toFixed(0)} from ${r.money.paidBills} bills. ${r.flags.length ? `${r.flags.length} thing(s) to check.` : 'Nothing flagged.'} Open "Day report".`,
      });
    } catch (e) { console.error('day report reminder failed:', e.message); }
    finally { conn.release(); }
  };
  setInterval(check, 60 * 1000);
  check();
}

module.exports = { build, startScheduler };
