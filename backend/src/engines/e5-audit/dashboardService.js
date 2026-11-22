// Today-at-a-glance dashboard for the Owner and Manager.
const { pool } = require('../../config/db');

async function today() {
  const q = async (sql, p = []) => (await pool.query(sql, p))[0];
  const [[money]] = await pool.query(
    `SELECT COUNT(*) AS paid_bills, IFNULL(SUM(total),0) AS revenue, IFNULL(AVG(total),0) AS avg_bill
       FROM bills WHERE status='paid' AND paid_at >= CURDATE()`);
  const [[disc]] = await pool.query(
    `SELECT COUNT(*) AS n, IFNULL(SUM(discount),0) AS total FROM bills WHERE discount > 0 AND created_at >= CURDATE()`);
  const [[voids]] = await pool.query(`SELECT COUNT(*) AS n FROM bills WHERE status='voided' AND voided_at >= CURDATE()`);
  const [[live]] = await pool.query(
    `SELECT (SELECT COUNT(*) FROM orders WHERE status='open') AS open_orders,
            (SELECT COUNT(*) FROM orders WHERE status='billed') AS awaiting_payment,
            (SELECT COUNT(*) FROM order_items WHERE status IN ('placed','preparing')) AS kitchen_pending,
            (SELECT COUNT(*) FROM cancellation_requests WHERE decision='pending')
              + (SELECT COUNT(*) FROM bill_approvals WHERE decision='pending') AS pending_approvals`);
  const topDishes = await q(
    `SELECT mi.name, mi.size, SUM(bi.qty) AS qty, SUM(bi.qty*bi.unit_price) AS revenue
       FROM bill_items bi JOIN bills b ON b.id=bi.bill_id JOIN order_items oi ON oi.id=bi.order_item_id
       JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE b.status <> 'voided' AND b.created_at >= CURDATE()
      GROUP BY mi.id ORDER BY qty DESC, revenue DESC LIMIT 5`);
  const hourly = await q(
    `SELECT HOUR(paid_at) AS hour, SUM(total) AS revenue, COUNT(*) AS bills
       FROM bills WHERE status='paid' AND paid_at >= CURDATE() GROUP BY HOUR(paid_at) ORDER BY hour`);
  const methods = await q(
    `SELECT p.method, COUNT(*) AS n, SUM(p.amount) AS total FROM payments p JOIN bills b ON b.id=p.bill_id
      WHERE p.created_at >= CURDATE() AND b.status='paid' GROUP BY p.method`);
  const lowStock = await q(
    `SELECT id, name, stock_qty, reorder_level FROM ingredients WHERE stock_qty < reorder_level ORDER BY stock_qty / reorder_level LIMIT 8`);
  const closings = await q(
    `SELECT c.id, u.full_name AS cashier, c.expected_cash, c.counted_cash, c.difference, c.created_at
       FROM cash_closings c JOIN users u ON u.id=c.cashier_id WHERE c.created_at >= CURDATE() ORDER BY c.id DESC`);
  const n = (x) => Number(x || 0);
  return {
    revenue: n(money.revenue), paidBills: n(money.paid_bills), avgBill: n(money.avg_bill),
    discounts: { count: n(disc.n), total: n(disc.total) }, voids: n(voids.n),
    openOrders: n(live.open_orders), awaitingPayment: n(live.awaiting_payment),
    kitchenPending: n(live.kitchen_pending), pendingApprovals: n(live.pending_approvals),
    topDishes: topDishes.map((d) => ({ ...d, qty: n(d.qty), revenue: n(d.revenue) })),
    hourly: hourly.map((h) => ({ hour: n(h.hour), revenue: n(h.revenue), bills: n(h.bills) })),
    methods: methods.map((m) => ({ method: m.method, n: n(m.n), total: n(m.total) })),
    lowStock, closings,
  };
}

/** Captain's floor view: every table with its current order, if any. */
async function tableStatus() {
  const rows = (await pool.query(
    `SELECT t.id, t.label, o.id AS order_id, o.status AS order_status, o.created_at, u.full_name AS captain,
            TIMESTAMPDIFF(MINUTE, o.created_at, NOW()) AS minutes_used,
            TIMESTAMPDIFF(MINUTE, NOW(), o.session_ends_at) AS minutes_left,
            SUM(CASE WHEN oi.status <> 'cancelled' THEN oi.qty*oi.unit_price ELSE 0 END) AS amount,
            SUM(oi.status IN ('placed','preparing')) AS in_kitchen,
            SUM(oi.status = 'ready') AS ready
       FROM dining_tables t
       LEFT JOIN orders o ON o.table_id = t.id AND o.status IN ('open','billed')
       LEFT JOIN users u ON u.id = o.captain_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
      GROUP BY t.id, o.id ORDER BY t.id, o.id`))[0];
  const warn = require('../../config/limits').sessionWarnMin();
  const byTable = new Map();
  for (const r of rows) if (!byTable.has(r.id) || r.order_id) byTable.set(r.id, byTable.get(r.id)?.order_id ? byTable.get(r.id) : r);
  return [...byTable.values()].map((r) => ({
    id: r.id, label: r.label, orderId: r.order_id, captain: r.captain, since: r.created_at,
    amount: Number(r.amount || 0), inKitchen: Number(r.in_kitchen || 0), ready: Number(r.ready || 0),
    status: !r.order_id ? 'free' : r.order_status === 'billed' ? 'billed' : 'occupied',
    minutesUsed: r.order_id ? Number(r.minutes_used) : null,
    minutesLeft: r.order_id && r.minutes_left !== null ? Number(r.minutes_left) : null,
    session: !r.order_id || r.order_status === 'billed' || r.minutes_left === null ? null
      : Number(r.minutes_left) < 0 ? 'overdue' : Number(r.minutes_left) <= warn ? 'ending' : 'ok',
  }));
}

module.exports = { today, tableStatus };
