// E3 KITCHEN SCHEDULING - builds the Chef's queue from the database.
// The heap is rebuilt from the database on every request (heapify is
// O(n)), so the queue is always correct even after a server restart.
const { pool } = require('../../config/db');
const { MaxHeap, keyFor, BASE_PRIORITY, AGING_RATE } = require('./priorityQueue');

async function getQueue() {
  const [rows] = await pool.query(
    `SELECT p.*, t.label AS table_label,
            TIMESTAMPDIFF(SECOND, p.created_at, NOW()) AS waited_s
       FROM v_kitchen_pending p
       LEFT JOIN dining_tables t ON t.id = p.table_id`);
  const now = Date.now();
  const decorate = (r) => {
    // Wait time is measured by MySQL itself (created_at and NOW() on the same
    // clock). Parsing created_at in Node broke when MySQL and Node.js ran in
    // different time zones (defect D-07: tickets showed 5.5 h of waiting).
    const waited = Math.max(0, Number(r.waited_s) || 0);
    const enq = now - waited * 1000;
    const { waited_s, ...row } = r;
    return { ...row, key: keyFor(r.order_type, enq), waitedSeconds: waited,
             effectivePriority: (BASE_PRIORITY[r.order_type] ?? 0) + AGING_RATE * waited };
  };
  const heap = new MaxHeap(rows.filter((r) => r.status === 'placed').map(decorate));
  const queue = [];
  while (heap.size) queue.push(heap.pop());       // pop in priority order: O(n log n)
  const cooking = rows.filter((r) => r.status === 'preparing').map(decorate);
  return { queue, cooking };
}

module.exports = { getQueue };
