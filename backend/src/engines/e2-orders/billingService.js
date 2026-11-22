// Billing: create bill, pay, discount/void requests and approvals.
// Money changes always run inside ONE transaction (ACID): the bill, its
// lines and the order status are saved together or not at all.
const { pool, withTransaction } = require('../../config/db');
const { assertSeparationOfDuties, discountNeedsApproval } = require('../e1-access/rbac');
const { notifyRoles } = require('../e5-audit/notifyService');
const { checkLowStock } = require('../e5-audit/stockAlerts');

/**
 * Inventory: when a bill is created, every billed dish is taken out of
 * stock using its recipe:  Σ (qty sold × grams per portion)  per ingredient.
 * One INSERT … SELECT does the whole calculation inside MySQL, in the same
 * transaction as the bill - so the bill and the stock change together or
 * not at all (Atomicity).
 */
async function deductStockForBill(conn, billId, orderItemIds, userId) {
  const [r] = await conn.query(
    `INSERT INTO stock_movements (ingredient_id, kind, qty, recorded_by, bill_id, auto, note)
     SELECT r.ingredient_id, 'sale', SUM(oi.qty * r.qty_per_unit), ?, ?, TRUE, CONCAT('Bill ', ?)
       FROM order_items oi JOIN recipes r ON r.menu_item_id = oi.menu_item_id
      WHERE oi.id IN (?) GROUP BY r.ingredient_id`,
    [userId, billId, billId, orderItemIds]);
  return r.affectedRows;
}

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const round2 = (x) => Math.round(x * 100) / 100;
const TAX = () => Number(process.env.TAX_RATE || 0.05);

/** Orders whose every live line has been served -> ready to bill. */
async function billableOrders() {
  const [rows] = await pool.query(
    `SELECT o.id, o.order_type, t.label AS table_label, o.created_at,
            SUM(oi.status='served') AS served, SUM(oi.status IN ('placed','preparing','ready')) AS pending,
            SUM(CASE WHEN oi.status='served' THEN oi.qty*oi.unit_price ELSE 0 END) AS subtotal
       FROM orders o JOIN order_items oi ON oi.order_id=o.id LEFT JOIN dining_tables t ON t.id=o.table_id
      WHERE o.status='open' GROUP BY o.id HAVING served > 0 ORDER BY o.created_at`);
  return rows;
}

async function createBill({ orderId, discountPct = 0, discountReason = '', user }) {
  discountPct = Number(discountPct) || 0;
  discountReason = String(discountReason || '').trim();
  if (discountPct < 0 || discountPct > 100) throw httpError(400, 'Discount must be between 0 and 100%');
  if (discountPct > 0 && discountReason.length < 3) throw httpError(400, 'Give a reason for the discount');
  return withTransaction(user.id, async (conn) => {
    const [[o]] = await conn.query('SELECT id, status FROM orders WHERE id=? FOR UPDATE', [orderId]);
    if (!o) throw httpError(404, 'Order not found');
    if (o.status !== 'open') throw httpError(409, 'This order already has a bill');
    const [lines] = await conn.query(
      `SELECT id, qty, unit_price, status FROM order_items WHERE order_id=? AND status<>'cancelled' FOR UPDATE`, [orderId]);
    if (lines.some((l) => l.status !== 'served')) throw httpError(409, 'Some items are not served yet');
    if (!lines.length) throw httpError(409, 'Nothing to bill - all items were cancelled');

    const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.unit_price, 0));
    const needsApproval = discountPct > 0 && discountNeedsApproval(user.role, discountPct);
    const discount = needsApproval ? 0 : round2(subtotal * discountPct / 100);
    const tax = round2((subtotal - discount) * TAX());
    const [b] = await conn.query(
      'INSERT INTO bills (order_id, cashier_id, subtotal, discount, tax, total, discount_reason) VALUES (?,?,?,?,?,?,?)',
      [orderId, user.id, subtotal, discount, tax, round2(subtotal - discount + tax), discountPct > 0 ? discountReason : null]);
    await conn.query('INSERT INTO bill_items (bill_id, order_item_id, qty, unit_price) VALUES ?',
      [lines.map((l) => [b.insertId, l.id, l.qty, l.unit_price])]);
    await conn.query(`UPDATE orders SET status='billed' WHERE id=?`, [orderId]);
    const stockLines = await deductStockForBill(conn, b.insertId, lines.map((l) => l.id), user.id);
    await checkLowStock(conn);                 // alert Storekeeper + Manager if anything dropped below its reorder level

    let approvalId = null;
    if (needsApproval) {
      const [a] = await conn.query(
        `INSERT INTO bill_approvals (bill_id, kind, amount, reason, requested_by) VALUES (?,?,?,?,?)`,
        [b.insertId, 'discount', discountPct, discountReason, user.id]);
      approvalId = a.insertId;
    }
    if (discountPct > 0) {   // every discount is reported to the Owner and the Manager
      const value = round2(subtotal * discountPct / 100);
      await notifyRoles(conn, ['Owner', 'Manager'], needsApproval ? {
        kind: 'DISCOUNT_APPROVAL', entity: 'bill', entityId: b.insertId,
        title: `${discountPct}% discount needs approval`,
        body: `${user.name} asked for ₹${value} off bill ${b.insertId} (order ${orderId}). Reason: ${discountReason}`,
      } : {
        kind: 'DISCOUNT_GIVEN', entity: 'bill', entityId: b.insertId,
        title: `${discountPct}% discount given`,
        body: `${user.name} gave ₹${value} off bill ${b.insertId} (order ${orderId}). Reason: ${discountReason}`,
      });
    }
    return { billId: b.insertId, subtotal, discount, tax, total: round2(subtotal - discount + tax),
             discountWaitingForApproval: needsApproval, approvalId, stockItemsDeducted: stockLines };
  });
}

async function payBill({ billId, method, user }) {
  if (!['cash', 'card', 'upi'].includes(method)) throw httpError(400, 'Payment method must be cash, card or upi');
  return withTransaction(user.id, async (conn) => {
    const [[b]] = await conn.query('SELECT * FROM bills WHERE id=? FOR UPDATE', [billId]);
    if (!b) throw httpError(404, 'Bill not found');
    if (b.status !== 'open') throw httpError(409, `Bill is already ${b.status}`);
    const [[pending]] = await conn.query(
      `SELECT id FROM bill_approvals WHERE bill_id=? AND kind='discount' AND decision='pending'`, [billId]);
    if (pending) throw httpError(409, 'A discount on this bill is waiting for Manager approval');
    await conn.query(`UPDATE bills SET status='paid' WHERE id=?`, [billId]);
    await conn.query('INSERT INTO payments (bill_id, amount, method, received_by) VALUES (?,?,?,?)',
      [billId, b.total, method, user.id]);
    await conn.query(`UPDATE orders SET status='paid', closed_at=NOW() WHERE id=?`, [b.order_id]);   // table session ends
    return { billId, paid: b.total, method };
  });
}

async function requestVoid({ billId, reason, user }) {
  if (!reason || reason.trim().length < 3) throw httpError(400, 'Give a reason for the void');
  return withTransaction(user.id, async (conn) => {
    const [[b]] = await conn.query('SELECT * FROM bills WHERE id=? FOR UPDATE', [billId]);
    if (!b) throw httpError(404, 'Bill not found');
    if (b.status === 'voided') throw httpError(409, 'Bill is already voided');
    const [a] = await conn.query(
      `INSERT INTO bill_approvals (bill_id, kind, amount, reason, requested_by) VALUES (?,?,?,?,?)`,
      [billId, 'void', b.total, reason.trim(), user.id]);
    await notifyRoles(conn, ['Owner', 'Manager'], {
      kind: 'VOID_REQUESTED', entity: 'bill', entityId: billId,
      title: `Void requested on ${b.status === 'paid' ? 'a PAID' : 'an unpaid'} bill`,
      body: `${user.name} wants to void bill ${billId} (₹${b.total}). Reason: ${reason.trim()}` });
    return { approvalId: a.insertId, billStatus: b.status };
  });
}

async function decideApproval({ approvalId, approve, user }) {
  return withTransaction(user.id, async (conn) => {
    const [[a]] = await conn.query('SELECT * FROM bill_approvals WHERE id=? FOR UPDATE', [approvalId]);
    if (!a) throw httpError(404, 'Approval request not found');
    if (a.decision !== 'pending') throw httpError(409, 'Already decided');
    assertSeparationOfDuties({ requesterId: a.requested_by, approverId: user.id,
                               approverRole: user.role, permission: 'approval.decide' });
    await conn.query('UPDATE bill_approvals SET decision=?, decided_by=?, decided_at=NOW() WHERE id=?',
      [approve ? 'approved' : 'rejected', user.id, approvalId]);
    if (approve) {
      const [[b]] = await conn.query('SELECT * FROM bills WHERE id=? FOR UPDATE', [a.bill_id]);
      if (a.kind === 'void') {
        await conn.query(`UPDATE bills SET status='voided' WHERE id=?`, [a.bill_id]);
      } else {
        if (b.status !== 'open') throw httpError(409, 'Discount can only be added before payment');
        const discount = round2(b.subtotal * a.amount / 100);
        const tax = round2((b.subtotal - discount) * TAX());
        await conn.query('UPDATE bills SET discount=?, tax=?, total=? WHERE id=?',
          [discount, tax, round2(b.subtotal - discount + tax), a.bill_id]);
      }
    }
    return { approvalId, decision: approve ? 'approved' : 'rejected' };
  });
}

async function listBills({ status = 'open' } = {}) {
  const [rows] = await pool.query(
    `SELECT b.*, u.full_name AS cashier, o.order_type,
            (SELECT decision FROM bill_approvals ba WHERE ba.bill_id=b.id ORDER BY ba.id DESC LIMIT 1) AS last_approval
       FROM bills b JOIN users u ON u.id=b.cashier_id JOIN orders o ON o.id=b.order_id
      WHERE b.status=? ORDER BY b.created_at DESC LIMIT 100`, [status]);
  return rows;
}

async function listApprovals({ decision = 'pending' } = {}) {
  const [rows] = await pool.query(
    `SELECT ba.*, u.full_name AS requested_by_name, b.total, b.status AS bill_status
       FROM bill_approvals ba JOIN users u ON u.id=ba.requested_by JOIN bills b ON b.id=ba.bill_id
      WHERE ba.decision=? ORDER BY ba.created_at DESC LIMIT 100`, [decision]);
  return rows;
}

/** Restaurant details printed on the bill (from .env). */
function restaurant() {
  return {
    name: process.env.RESTAURANT_NAME || 'TallyTable Kitchen',
    address: process.env.RESTAURANT_ADDRESS || '',
    phone: process.env.RESTAURANT_PHONE || '',
    gstin: process.env.GSTIN || '',
    taxRate: TAX(),
  };
}

async function orderHeader(orderId) {
  const [[o]] = await pool.query(
    `SELECT o.id, o.order_type, o.status, o.created_at, t.label AS table_label, u.full_name AS captain
       FROM orders o LEFT JOIN dining_tables t ON t.id=o.table_id JOIN users u ON u.id=o.captain_id WHERE o.id=?`, [orderId]);
  return o;
}

/** Draft view of an order before billing: served lines + anything still in the kitchen. */
async function orderForBilling(orderId) {
  const order = await orderHeader(orderId);
  if (!order) throw httpError(404, 'Order not found');
  const [lines] = await pool.query(
    `SELECT oi.id, oi.qty, oi.unit_price, oi.status, mi.name, mi.size
       FROM order_items oi JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE oi.order_id=? AND oi.status<>'cancelled' ORDER BY oi.id`, [orderId]);
  return { restaurant: restaurant(), order, lines };
}

/** Everything needed to print a bill. */
async function getBill(billId) {
  const [[b]] = await pool.query(
    `SELECT b.*, u.full_name AS cashier FROM bills b JOIN users u ON u.id=b.cashier_id WHERE b.id=?`, [billId]);
  if (!b) throw httpError(404, 'Bill not found');
  const [lines] = await pool.query(
    `SELECT bi.qty, bi.unit_price, bi.qty*bi.unit_price AS amount, mi.name, mi.size
       FROM bill_items bi JOIN order_items oi ON oi.id=bi.order_item_id JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE bi.bill_id=? ORDER BY bi.id`, [billId]);
  const [payments] = await pool.query('SELECT method, amount, created_at FROM payments WHERE bill_id=?', [billId]);
  const [approvals] = await pool.query(
    `SELECT kind, amount, decision FROM bill_approvals WHERE bill_id=? ORDER BY id DESC`, [billId]);
  return { restaurant: restaurant(), bill: b, order: await orderHeader(b.order_id), lines, payments,
           pendingApproval: approvals.find((a) => a.decision === 'pending') || null };
}

/**
 * Count every print. The first print is the ORIGINAL; any reprint is marked
 * DUPLICATE COPY and written to the audit log - reprinting a paid bill to
 * collect cash twice is a known restaurant fraud.
 */
async function markPrinted({ billId, user }) {
  return withTransaction(user.id, async (conn) => {
    const [[b]] = await conn.query('SELECT id, status, print_count FROM bills WHERE id=? FOR UPDATE', [billId]);
    if (!b) throw httpError(404, 'Bill not found');
    if (b.status === 'voided') throw httpError(409, 'A voided bill cannot be printed');
    const count = b.print_count + 1;
    await conn.query('UPDATE bills SET print_count=? WHERE id=?', [count, billId]);
    await conn.query('CALL sp_audit(?,?,?,?)', [count === 1 ? 'BILL_PRINTED' : 'BILL_REPRINTED', 'bill', billId,
      `copy ${count}; status ${b.status}`]);
    return { billId, printCount: count, duplicate: count > 1 };
  });
}

module.exports = { orderForBilling, getBill, markPrinted, billableOrders, createBill, payBill, requestVoid, decideApproval, listBills, listApprovals };
