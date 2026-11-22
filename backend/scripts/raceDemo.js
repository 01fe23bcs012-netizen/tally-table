// =====================================================================
// RACE CONDITION DEMO (OS: critical section, mutual exclusion)
//
// Situation: an item is 'placed'. At almost the same moment
//   - the Captain cancels it   (for 'placed' this needs NO approval)
//   - the Chef starts cooking  (placed -> preparing)
//
// Run 1 - WITHOUT the lock: both read 'placed'. The Chef starts cooking,
//   then the Captain's cancel goes through as a free 'placed' cancel.
//   Result: food is being cooked, yet the cancel skipped Manager approval
//   and its record says it was cancelled while 'placed'  -> a lie in the
//   records, and exactly the gap a dishonest captain could use.
//
// Run 2 - WITH the lock (SELECT ... FOR UPDATE): the Captain locks the
//   row first; the Chef's request WAITS, then re-reads the row, sees
//   'cancelled' and refuses to cook it. The records stay truthful.
// =====================================================================
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool } = require('../src/config/db');
const { loadPermissions } = require('../src/engines/e1-access/rbac');
const orders = require('../src/engines/e2-orders/orderService');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = { v: 0 };
const log = (who, msg) => console.log(`  [${String(Date.now() - t0.v).padStart(4)} ms] ${who.padEnd(8)} ${msg}`);

async function freshItem(captain) {
  const [[mi]] = await pool.query('SELECT id FROM menu_items LIMIT 1');
  const { orderId } = await orders.createOrder({ user: captain, orderType: 'takeaway', items: [{ menuItemId: mi.id, qty: 1 }] });
  const [[it]] = await pool.query('SELECT id FROM order_items WHERE order_id=?', [orderId]);
  return it.id;
}

async function run(lock, captain, chef) {
  const itemId = await freshItem(captain);
  console.log(`\n=== ${lock ? 'WITH' : 'WITHOUT'} the row lock  (item #${itemId} starts as 'placed') ===`);
  t0.v = Date.now();
  const cap = (async () => {
    log('Captain', 'reads the item and starts the cancel...');
    try {
      const r = await orders.requestCancellation({ itemId, user: captain, reason: 'Customer left', lock, delayMs: 300 });
      log('Captain', `cancel done -> ${r.result} (recorded as cancelled while '${r.statusAtRequest}')`);
    } catch (e) { log('Captain', `REFUSED: ${e.message}`); }
  })();
  const ch = (async () => {
    await wait(50);
    log('Chef', 'tries to start cooking...');
    try {
      await orders.updateItemStatus({ itemId, to: 'preparing', user: chef, lock });
      log('Chef', 'started cooking (status = preparing)');
    } catch (e) { log('Chef', `REFUSED: ${e.message}`); }
  })();
  await Promise.all([cap, ch]);
  const [[it]] = await pool.query('SELECT status, version FROM order_items WHERE id=?', [itemId]);
  const [[cr]] = await pool.query('SELECT status_at_request, decision FROM cancellation_requests WHERE order_item_id=?', [itemId]);
  console.log(`  Final item status: ${it.status} (changed ${it.version} times)`);
  console.log(`  Cancellation record: status_at_request='${cr.status_at_request}', decision='${cr.decision}'`);
  const honest = !(it.version > 1 && cr.status_at_request === 'placed');
  console.log(honest
    ? '  ✓ Consistent: the kitchen never cooked a cancelled item and the record tells the truth.'
    : '  ✗ INCONSISTENT: the Chef started cooking, but the cancel was booked as a free "placed" cancel\n' +
      '    with no Manager approval. The lost update hid the real state from the records.');
}

(async () => {
  await loadPermissions();
  const [[c]] = await pool.query(`SELECT id, full_name AS name FROM users WHERE username='captain.arjun'`);
  const [[k]] = await pool.query(`SELECT id, full_name AS name FROM users WHERE username='chef.imran'`);
  const captain = { ...c, role: 'Captain' }, chef = { ...k, role: 'Chef' };
  await run(false, captain, chef);
  await run(true, captain, chef);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
