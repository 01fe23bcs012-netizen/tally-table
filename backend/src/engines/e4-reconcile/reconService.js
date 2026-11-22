// E4 RECONCILIATION - loads a snapshot from MySQL, runs the checks in a
// worker thread, and stores the run + flags.
const path = require('path');
const { Worker } = require('worker_threads');
const { pool, withTransaction } = require('../../config/db');

const GRACE_HOURS = 2; // an order younger than this may simply not be billed yet

async function loadSnapshot(from, to) {
  const q = async (sql, p) => (await pool.query(sql, p))[0];
  const kotLines = await q(
    `SELECT oi.id, oi.order_id, oi.qty, oi.unit_price, oi.status, o.captain_id, mi.name AS item_name
       FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN menu_items mi ON mi.id=oi.menu_item_id
      WHERE oi.created_at >= ? AND oi.created_at < LEAST(?, NOW() - INTERVAL ${GRACE_HOURS} HOUR)`, [from, to]);
  const billed = await q(
    `SELECT bi.order_item_id FROM bill_items bi JOIN order_items oi ON oi.id=bi.order_item_id
      WHERE oi.created_at >= ? AND oi.created_at < ?`, [from, to]);
  const cancellations = await q(
    `SELECT cr.id, cr.requested_by, cr.reason, cr.status_at_request, cr.decision, oi.qty*oi.unit_price AS value
       FROM cancellation_requests cr JOIN order_items oi ON oi.id=cr.order_item_id
      WHERE cr.created_at >= ? AND cr.created_at < ?`, [from, to]);
  const bills = await q(
    `SELECT id, cashier_id, total, status, voided_after_payment FROM bills WHERE created_at >= ? AND created_at < ?`, [from, to]);
  const cancelStats = await q(
    `SELECT o.captain_id AS userId, COUNT(oi.id) AS total,
            (SELECT COUNT(*) FROM cancellation_requests cr WHERE cr.requested_by=o.captain_id
               AND cr.created_at >= ? AND cr.created_at < ?) AS events
       FROM orders o JOIN order_items oi ON oi.order_id=o.id
      WHERE o.created_at >= ? AND o.created_at < ? GROUP BY o.captain_id`, [from, to, from, to]);
  const voidStats = await q(
    `SELECT b.cashier_id AS userId, COUNT(*) AS total, SUM(b.status='voided') AS events
       FROM bills b WHERE b.created_at >= ? AND b.created_at < ? GROUP BY b.cashier_id`, [from, to]);
  const expectedUse = await q(
    `SELECT DATE_FORMAT(oi.created_at,'%Y-%m-%d') AS day, r.ingredient_id, SUM(oi.qty*r.qty_per_unit) AS qty
       FROM order_items oi JOIN recipes r ON r.menu_item_id=oi.menu_item_id
      WHERE oi.cooked=TRUE AND oi.created_at >= ? AND oi.created_at < ? GROUP BY day, r.ingredient_id`, [from, to]);
  // only MANUAL movements: automatic cooked-then-cancelled wastage is already part of expectedUse
  const moves = (kind) => q(
    `SELECT DATE_FORMAT(created_at,'%Y-%m-%d') AS day, ingredient_id, SUM(qty) AS qty FROM stock_movements
      WHERE kind=? AND auto=FALSE AND created_at >= ? AND created_at < ? GROUP BY day, ingredient_id`, [kind, from, to]);
  const num = (rows) => rows.map((r) => ({ ...r, events: Number(r.events || 0), total: Number(r.total || 0) }));
  return {
    kotLines, billedItemIds: billed.map((b) => b.order_item_id), cancellations, bills,
    cancelStats: num(cancelStats), voidStats: num(voidStats),
    expectedUse, issued: await moves('issue'), wastage: await moves('wastage'),
  };
}

function runInWorker(snapshot) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'worker.js'), { workerData: snapshot });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => code !== 0 && reject(new Error(`Worker stopped with code ${code}`)));
  });
}

async function runReconciliation({ userId, from, to }) {
  const started = new Date();
  const snapshot = await loadSnapshot(from, to);
  const { flags, summary } = await runInWorker(snapshot);
  return withTransaction(userId, async (conn) => {
    const [run] = await conn.query(
      'INSERT INTO recon_runs (period_start, period_end, started_at, finished_at, run_by, summary) VALUES (?,?,?,NOW(),?,?)',
      [from, to, started, userId, JSON.stringify(summary)]);
    if (flags.length) {
      await conn.query(
        'INSERT INTO leakage_flags (run_id, flag_type, entity, entity_id, user_id, amount, details) VALUES ?',
        [flags.map((f) => [run.insertId, f.flag_type, f.entity, f.entity_id, f.user_id, f.amount, f.details.slice(0, 300)])]);
    }
    await conn.query('CALL sp_audit(?,?,?,?)', ['RECON_RUN', 'recon_run', run.insertId, `${flags.length} flags`]);
    return { runId: run.insertId, summary, flags };
  });
}

async function getRun(runId) {
  const [[run]] = await pool.query('SELECT * FROM recon_runs WHERE id=?', [runId]);
  if (!run) return null;
  const [flags] = await pool.query(
    `SELECT f.*, u.full_name AS user_name, i.name AS ingredient_name
       FROM leakage_flags f LEFT JOIN users u ON u.id=f.user_id
       LEFT JOIN ingredients i ON f.entity='ingredient' AND i.id=f.entity_id
      WHERE f.run_id=? ORDER BY f.flag_type, f.amount DESC`, [runId]);
  return { ...run, summary: typeof run.summary === 'string' ? JSON.parse(run.summary) : run.summary, flags };
}

async function latestRun() {
  const [[r]] = await pool.query('SELECT id FROM recon_runs ORDER BY id DESC LIMIT 1');
  return r ? getRun(r.id) : null;
}

module.exports = { loadSnapshot, runReconciliation, getRun, latestRun };
