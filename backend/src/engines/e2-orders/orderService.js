// =====================================================================
// E2 ORDER LIFECYCLE - orders, KOTs, status changes, cancellations
//
// OS link - race condition & critical section:
//   Captain, Chef and Cashier can touch the same order line at the same
//   moment. Every "read status -> check rule -> write status" sequence is
//   a CRITICAL SECTION. We protect it with a database row lock:
//       SELECT ... FOR UPDATE   (inside a transaction)
//   The first transaction to lock the row wins; the second one WAITS
//   (like a mutex) and then re-reads the fresh status before deciding.
//   `lock:false` exists ONLY for scripts/raceDemo.js to show what goes
//   wrong without the lock.
// =====================================================================
const { pool, withTransaction } = require('../../config/db');
const { canTransition, cancellationPolicy } = require('./stateMachine');
const { can, assertSeparationOfDuties } = require('../e1-access/rbac');
const { checkLowStock } = require('../e5-audit/stockAlerts');
const { checkKotLimits, reserveForKot } = require('./availability');
const L = require('../../config/limits');
const KOT_TX = { isolation: 'READ COMMITTED' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const httpError = (status, msg) => Object.assign(new Error(msg), { status });

async function createOrder({ user, orderType, tableId, items }) {
  if (!['dine_in', 'takeaway', 'delivery'].includes(orderType)) throw httpError(400, 'Unknown order type');
  if (orderType === 'dine_in' && !tableId) throw httpError(400, 'Choose a table for a dine-in order');
  const limitError = checkKotLimits(items);
  if (limitError) throw httpError(400, limitError);

  return withTransaction(user.id, async (conn) => {
    let sessionEnds = null;
    if (orderType === 'dine_in') {
      // TABLE SESSION: one running session per table. Lock the table row so two
      // captains can't both seat guests at the same table.
      const [[t]] = await conn.query('SELECT id, label FROM dining_tables WHERE id=? FOR UPDATE', [tableId]);
      if (!t) throw httpError(404, 'Table not found');
      const [[busy]] = await conn.query(
        `SELECT id FROM orders WHERE table_id=? AND status IN ('open','billed') LIMIT 1`, [tableId]);
      if (busy) throw httpError(409, `Table ${t.label} already has a running session (order ${busy.id}) - add items to it instead`);
      sessionEnds = L.sessionMaxMin();
    }
    await reserveForKot(conn, items);           // chef slider + store stock check, ingredients locked
    const [o] = await conn.query(
      `INSERT INTO orders (order_type, table_id, captain_id, session_ends_at)
       VALUES (?,?,?, IF(? IS NULL, NULL, NOW() + INTERVAL ? MINUTE))`,
      [orderType, orderType === 'dine_in' ? tableId : null, user.id, sessionEnds, sessionEnds || 0]);
    const kotId = await insertKot(conn, o.insertId, user.id, items);
    return { orderId: o.insertId, kotId };
  }, KOT_TX);
}

/** Add another round of items to an open order -> a new KOT. */
async function addKot({ user, orderId, items }) {
  return withTransaction(user.id, async (conn) => {
    const [[o]] = await conn.query(
      `SELECT status, order_type, session_ends_at IS NOT NULL AND session_ends_at < NOW() AS overdue,
              (SELECT IFNULL(SUM(qty),0) FROM order_items WHERE order_id=orders.id AND status<>'cancelled') AS portions
         FROM orders WHERE id=? FOR UPDATE`, [orderId]);
    if (!o) throw httpError(404, 'Order not found');
    if (o.status !== 'open') throw httpError(409, 'This order is already billed');
    if (o.overdue) throw httpError(409, `This table has passed the ${L.sessionMaxMin()}-minute session limit - ask the Manager to extend it`);
    const limitError = checkKotLimits(items, Number(o.portions));
    if (limitError) throw httpError(400, limitError);
    await reserveForKot(conn, items);
    return { orderId, kotId: await insertKot(conn, orderId, user.id, items) };
  }, KOT_TX);
}

async function insertKot(conn, orderId, userId, items) {
  const [k] = await conn.query('INSERT INTO kots (order_id, created_by) VALUES (?,?)', [orderId, userId]);
  for (const { menuItemId, qty } of items) {
    const [[mi]] = await conn.query('SELECT price, active FROM menu_items WHERE id=?', [menuItemId]);
    if (!mi || !mi.active) throw httpError(400, `Menu item ${menuItemId} is not available`);
    if (!(qty > 0)) throw httpError(400, 'Quantity must be at least 1');
    await conn.query(
      'INSERT INTO order_items (order_id, kot_id, menu_item_id, qty, unit_price) VALUES (?,?,?,?,?)',
      [orderId, k.insertId, menuItemId, qty, mi.price]);
  }
  return k.insertId;
}

async function listOrders({ status = 'open', captainId } = {}) {
  const params = [status];
  let sql = `SELECT o.id, o.order_type, o.status, o.created_at, t.label AS table_label, u.full_name AS captain
               FROM orders o LEFT JOIN dining_tables t ON t.id=o.table_id JOIN users u ON u.id=o.captain_id
              WHERE o.status = ?`;
  if (captainId) { sql += ' AND o.captain_id = ?'; params.push(captainId); }
  sql += ' ORDER BY o.created_at DESC LIMIT 100';
  const [orders] = await pool.query(sql, params);
  if (!orders.length) return [];
  const [lines] = await pool.query(
    `SELECT oi.id, oi.order_id, oi.kot_id, oi.qty, oi.unit_price, oi.status, mi.name, mi.size,
            (SELECT cr.decision FROM cancellation_requests cr WHERE cr.order_item_id=oi.id
              ORDER BY cr.id DESC LIMIT 1) AS cancel_decision
       FROM order_items oi JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE oi.order_id IN (?) ORDER BY oi.id`, [orders.map((o) => o.id)]);
  const byOrder = new Map(orders.map((o) => [o.id, { ...o, items: [] }]));
  for (const l of lines) byOrder.get(l.order_id).items.push(l);
  return [...byOrder.values()];
}

/** Chef: placed->preparing->ready.  Captain: ready->served. */
async function updateItemStatus({ itemId, to, user, lock = true, delayMs = 0 }) {
  return withTransaction(user.id, async (conn) => {
    const [[item]] = await conn.query(
      `SELECT id, status FROM order_items WHERE id=? ${lock ? 'FOR UPDATE' : ''}`, [itemId]);
    if (!item) throw httpError(404, 'Item not found');
    if (delayMs) await sleep(delayMs);              // widens the race window in the demo only
    const t = canTransition(item.status, to);
    if (!t.ok) throw httpError(409, `Cannot move an item from '${item.status}' to '${to}'`);
    if (!can(user.role, t.permission)) throw httpError(403, `Your role cannot mark items '${to}'`);
    await conn.query('UPDATE order_items SET status=? WHERE id=?', [to, itemId]);
    return { itemId, from: item.status, to };
  });
}

/** Captain asks to cancel a line. What happens depends on the kitchen status. */
async function requestCancellation({ itemId, user, reason, lock = true, delayMs = 0 }) {
  if (!reason || reason.trim().length < 3) throw httpError(400, 'Give a reason for the cancellation');
  return withTransaction(user.id, async (conn) => {
    const [[item]] = await conn.query(
      `SELECT id, status FROM order_items WHERE id=? ${lock ? 'FOR UPDATE' : ''}`, [itemId]);
    if (!item) throw httpError(404, 'Item not found');
    if (delayMs) await sleep(delayMs);
    const policy = cancellationPolicy(item.status);
    if (!policy.allowed) throw httpError(409, `An item that is '${item.status}' cannot be cancelled`);
    const [[pending]] = await conn.query(
      `SELECT id FROM cancellation_requests WHERE order_item_id=? AND decision='pending'`, [itemId]);
    if (pending) throw httpError(409, 'A cancellation for this item is already waiting for approval');

    const [r] = await conn.query(
      `INSERT INTO cancellation_requests (order_item_id, requested_by, reason, status_at_request, decision, flagged)
       VALUES (?,?,?,?,?,?)`,
      [itemId, user.id, reason.trim(), item.status, policy.needsApproval ? 'pending' : 'auto_approved', policy.flagged]);
    if (!policy.needsApproval) {
      await conn.query(`UPDATE order_items SET status='cancelled' WHERE id=?`, [itemId]);
    }
    return { requestId: r.insertId, statusAtRequest: item.status,
             result: policy.needsApproval ? 'waiting_for_manager' : 'cancelled', flagged: policy.flagged };
  });
}

/** Manager approves/rejects. `cooked` = food was already made (counts as wastage). */
async function decideCancellation({ requestId, approve, cooked, user }) {
  return withTransaction(user.id, async (conn) => {
    const [[cr]] = await conn.query(
      'SELECT * FROM cancellation_requests WHERE id=? FOR UPDATE', [requestId]);
    if (!cr) throw httpError(404, 'Request not found');
    if (cr.decision !== 'pending') throw httpError(409, 'This request was already decided');
    assertSeparationOfDuties({ requesterId: cr.requested_by, approverId: user.id,
                               approverRole: user.role, permission: 'cancel.approve' });
    await conn.query(
      `UPDATE cancellation_requests SET decision=?, decided_by=?, decided_at=NOW() WHERE id=?`,
      [approve ? 'approved' : 'rejected', user.id, requestId]);
    if (approve) {
      const [[item]] = await conn.query('SELECT status, cooked FROM order_items WHERE id=? FOR UPDATE', [cr.order_item_id]);
      if (item.status === 'cancelled') throw httpError(409, 'Item is already cancelled');
      await conn.query(`UPDATE order_items SET status='cancelled', cooked = cooked OR ? WHERE id=?`,
        [cooked ? 1 : 0, cr.order_item_id]);
      // Food that was already made is gone from stock even though it is not billed:
      // record it automatically as wastage, using the recipe.
      if (item.cooked || cooked) {
        await conn.query(
          `INSERT INTO stock_movements (ingredient_id, kind, qty, recorded_by, auto, note)
           SELECT r.ingredient_id, 'wastage', oi.qty * r.qty_per_unit, ?, TRUE, CONCAT('Cooked then cancelled, item ', oi.id)
             FROM order_items oi JOIN recipes r ON r.menu_item_id = oi.menu_item_id WHERE oi.id = ?`,
          [user.id, cr.order_item_id]);
        await checkLowStock(conn);
      }
    }
    return { requestId, decision: approve ? 'approved' : 'rejected' };
  });
}

async function listCancellationRequests({ decision = 'pending' } = {}) {
  const [rows] = await pool.query(
    `SELECT cr.*, u.full_name AS requested_by_name, mi.name AS item_name, mi.size, oi.qty,
            oi.qty*oi.unit_price AS value, oi.order_id, oi.status AS item_status
       FROM cancellation_requests cr
       JOIN users u ON u.id=cr.requested_by
       JOIN order_items oi ON oi.id=cr.order_item_id
       JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE cr.decision = ? ORDER BY cr.created_at DESC LIMIT 100`, [decision]);
  return rows;
}

module.exports = { createOrder, addKot, listOrders, updateItemStatus, requestCancellation,
  decideCancellation, listCancellationRequests };
