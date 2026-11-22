// =====================================================================
// E5 REPORTING - daily store report
//
// Flow:  Manager presses "Request today's store report"
//        -> a 'pending' request is stored
//        -> the Storekeeper's screen shows a pop-up
//        -> Storekeeper presses "Send today's report"
//        -> the numbers are calculated and FROZEN as a JSON snapshot
//        -> the Manager gets it (unread badge until opened)
//
// For every store item, for the report day:
//   sold     = automatic deductions when bills were created (qty × recipe)
//   wasted   = spoiled stock (typed in) + cooked-then-cancelled food (automatic)
//   closing  = stock at the end of the day
//   opening  = closing − received + sold + wasted
// Kitchen check (issue is a hand-over record, it does not change stock):
//   cooked   = Σ over cooked order lines of (qty × recipe grams)
//   variance = issued − manual wastage − cooked   (positive = unexplained)
// =====================================================================
const { pool, withTransaction } = require('../../config/db');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const VARIANCE_ALERT = 0.08; // same 8% threshold as reconciliation (E4)
const r2 = (x) => Math.round(Number(x) * 100) / 100;

async function buildReport(day) {
  const [items] = await pool.query('SELECT id, name, unit, stock_qty FROM ingredients ORDER BY name');
  const [moves] = await pool.query(
    `SELECT ingredient_id, IF(kind='wastage' AND auto, 'autowaste', kind) AS k, SUM(qty) AS qty FROM stock_movements
      WHERE created_at >= ? AND created_at < ? + INTERVAL 1 DAY GROUP BY ingredient_id, k`, [day, day]);
  const [laterMoves] = await pool.query(
    `SELECT ingredient_id, SUM(CASE kind WHEN 'receive' THEN qty WHEN 'issue' THEN 0 ELSE -qty END) AS net
       FROM stock_movements WHERE created_at >= ? + INTERVAL 1 DAY GROUP BY ingredient_id`, [day]);
  const [expected] = await pool.query(
    `SELECT r.ingredient_id, SUM(oi.qty * r.qty_per_unit) AS qty
       FROM order_items oi JOIN recipes r ON r.menu_item_id = oi.menu_item_id
      WHERE oi.cooked = TRUE AND oi.created_at >= ? AND oi.created_at < ? + INTERVAL 1 DAY
      GROUP BY r.ingredient_id`, [day, day]);
  const [[sales]] = await pool.query(
    `SELECT COUNT(DISTINCT o.id) AS orders, IFNULL(SUM(oi.qty),0) AS dishes
       FROM orders o JOIN order_items oi ON oi.order_id=o.id
      WHERE oi.cooked = TRUE AND o.created_at >= ? AND o.created_at < ? + INTERVAL 1 DAY`, [day, day]);

  const mv = new Map();       // "id|kind" -> qty   (hash map: O(1) lookups)
  for (const m of moves) mv.set(`${m.ingredient_id}|${m.k}`, Number(m.qty));
  const later = new Map(laterMoves.map((m) => [m.ingredient_id, Number(m.net)]));
  const exp = new Map(expected.map((e) => [e.ingredient_id, Number(e.qty)]));

  const rows = items.map((i) => {
    const received = mv.get(`${i.id}|receive`) || 0;
    const issued = mv.get(`${i.id}|issue`) || 0;
    const sold = mv.get(`${i.id}|sale`) || 0;
    const manualWaste = mv.get(`${i.id}|wastage`) || 0;
    const wasted = manualWaste + (mv.get(`${i.id}|autowaste`) || 0);
    const closing = Number(i.stock_qty) - (later.get(i.id) || 0);   // stock at the end of that day
    const opening = closing - received + sold + wasted;
    const expectedUse = exp.get(i.id) || 0;
    const variance = issued - manualWaste - expectedUse;
    const variancePct = expectedUse > 0 ? variance / expectedUse : null;
    const alert = (variancePct !== null && variancePct > VARIANCE_ALERT) || (expectedUse === 0 && issued - manualWaste > 0);
    return { ingredientId: i.id, name: i.name, unit: i.unit, opening: r2(opening), received: r2(received),
             sold: r2(sold), issued: r2(issued), wasted: r2(wasted), closing: r2(closing), expectedUse: r2(expectedUse),
             variance: r2(variance), variancePct: variancePct === null ? null : Math.round(variancePct * 1000) / 10, alert };
  });
  const sum = (k) => r2(rows.reduce((s, x) => s + x[k], 0));
  return {
    day, generatedAt: new Date().toISOString(),
    totals: { received: sum('received'), sold: sum('sold'), issued: sum('issued'), wasted: sum('wasted'), expectedUse: sum('expectedUse'),
              alerts: rows.filter((x) => x.alert).length, orders: Number(sales.orders), dishes: Number(sales.dishes) },
    rows,
  };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function requestReport({ user, day = today() }) {
  return withTransaction(user.id, async (conn) => {
    const [[open]] = await conn.query(
      `SELECT id FROM store_report_requests WHERE report_date=? AND status='pending' FOR UPDATE`, [day]);
    if (open) throw httpError(409, 'A request for this day is already waiting for the Storekeeper');
    const [r] = await conn.query('INSERT INTO store_report_requests (report_date, requested_by) VALUES (?,?)', [day, user.id]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['STORE_REPORT_REQUESTED', 'store_report', r.insertId, `for ${day}`]);
    return { requestId: r.insertId, day };
  });
}

async function sendReport({ requestId, note, user }) {
  return withTransaction(user.id, async (conn) => {
    const [[req]] = await conn.query('SELECT * FROM store_report_requests WHERE id=? FOR UPDATE', [requestId]);
    if (!req) throw httpError(404, 'Request not found');
    if (req.status === 'sent') throw httpError(409, 'This report was already sent');
    const report = await buildReport(req.report_date);
    await conn.query(
      `UPDATE store_report_requests SET status='sent', sent_by=?, sent_at=NOW(), note=?, report=? WHERE id=?`,
      [user.id, (note || '').slice(0, 300) || null, JSON.stringify(report), requestId]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['STORE_REPORT_SENT', 'store_report', requestId,
      `for ${req.report_date}; ${report.totals.alerts} item(s) with unexplained use`]);
    return { requestId, totals: report.totals };
  });
}

const LIST_SQL = `SELECT s.id, DATE_FORMAT(s.report_date,'%Y-%m-%d') AS report_date, s.status, s.requested_at, s.sent_at,
                         s.seen_at, s.note, rq.full_name AS requested_by_name, sd.full_name AS sent_by_name,
                         JSON_EXTRACT(s.report, '$.totals.alerts') AS alerts
                    FROM store_report_requests s JOIN users rq ON rq.id=s.requested_by
                    LEFT JOIN users sd ON sd.id=s.sent_by`;

async function listReports() {
  const [rows] = await pool.query(`${LIST_SQL} ORDER BY s.id DESC LIMIT 60`);
  return rows;
}

async function pendingRequests() {
  const [rows] = await pool.query(`${LIST_SQL} WHERE s.status='pending' ORDER BY s.id`);
  return rows;
}

async function getReport({ id, markSeen }) {
  const [[row]] = await pool.query(`${LIST_SQL} WHERE s.id=?`, [id]);
  if (!row) throw httpError(404, 'Report not found');
  const [[{ report }]] = await pool.query('SELECT report FROM store_report_requests WHERE id=?', [id]);
  if (markSeen && row.status === 'sent' && !row.seen_at) {
    await pool.query('UPDATE store_report_requests SET seen_at=NOW() WHERE id=?', [id]);
  }
  return { ...row, report: typeof report === 'string' ? JSON.parse(report) : report };
}

async function unreadCount() {
  const [[r]] = await pool.query(`SELECT COUNT(*) AS n FROM store_report_requests WHERE status='sent' AND seen_at IS NULL`);
  return { unread: Number(r.n) };
}

module.exports = { buildReport, requestReport, sendReport, listReports, pendingRequests, getReport, unreadCount, today };
