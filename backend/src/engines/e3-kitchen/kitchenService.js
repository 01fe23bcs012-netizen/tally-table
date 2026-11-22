// E3 KITCHEN SCHEDULING - builds the Chef's queue from the database.
// The heap is rebuilt from the database on every request (heapify is
// O(n)), so the queue is always correct even after a server restart.
const { pool } = require('../../config/db');
const { MaxHeap, keyFor, BASE_PRIORITY, AGING_RATE } = require('./priorityQueue');

function toMs(dt) { return new Date(dt.replace(' ', 'T')).getTime(); }

async function getQueue() {
  const [rows] = await pool.query(
    `SELECT p.*, t.label AS table_label FROM v_kitchen_pending p
       LEFT JOIN dining_tables t ON t.id = p.table_id`);
  const now = Date.now();
  const decorate = (r) => {
    const enq = toMs(r.created_at);
    const waited = Math.max(0, Math.round((now - enq) / 1000));
    return { ...r, key: keyFor(r.order_type, enq), waitedSeconds: waited,
             effectivePriority: (BASE_PRIORITY[r.order_type] ?? 0) + AGING_RATE * waited };
  };
  const heap = new MaxHeap(rows.filter((r) => r.status === 'placed').map(decorate));
  const queue = [];
  while (heap.size) queue.push(heap.pop());       // pop in priority order: O(n log n)
  const cooking = rows.filter((r) => r.status === 'preparing').map(decorate);
  return { queue, cooking };
}

module.exports = { getQueue };
