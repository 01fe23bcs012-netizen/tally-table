// Loads the restaurant set-up into MySQL.
//
//   npm run db:seed        -> FRESH start: menu, recipes, store items (with
//                             opening stock), tables and staff logins only.
//                             No orders, bills or history - you add them.
//   npm run db:seed:demo   -> also loads 14 days of generated history with
//                             planted fraud (needed for  npm run evaluate).
//
// All staff passwords: password123
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { pool } = require('../src/config/db');

const ROLE_ID = { Owner: 1, Manager: 2, Captain: 3, Chef: 4, Cashier: 5, Storekeeper: 6 };
const DEMO = process.argv.includes('--demo');
const OPENING_STOCK_G = 50000;   // 50 kg of every store item in a fresh start

async function bulk(conn, table, cols, rows) {
  for (let i = 0; i < rows.length; i += 1000) {
    const chunk = rows.slice(i, i + 1000).map((r) => cols.map((c) => (r[c] === undefined ? null : r[c])));
    if (chunk.length) await conn.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES ?`, [chunk]);
  }
  console.log(`  ${table}: ${rows.length}`);
}

(async () => {
  const file = path.join(__dirname, '..', '..', 'data', 'generated', 'seed.json');
  if (!fs.existsSync(file)) throw new Error('Run  python3 data/generate.py  first');
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const hash = await bcrypt.hash('password123', 10);
  const conn = await pool.getConnection();
  try {
    await conn.query('SET @audit_off = 1');   // set-up data is not audited row by row
    await bulk(conn, 'menu_categories', ['id', 'name'], d.categories);
    await bulk(conn, 'menu_items', ['id', 'code', 'name', 'category_id', 'size', 'price'], d.menu_items);
    await bulk(conn, 'ingredients', ['id', 'name', 'unit', 'stock_qty'],
      d.ingredients.map((x) => ({ ...x, stock_qty: DEMO ? 0 : OPENING_STOCK_G })));
    await bulk(conn, 'recipes', ['menu_item_id', 'ingredient_id', 'qty_per_unit'], d.recipes);
    await bulk(conn, 'dining_tables', ['id', 'label'], d.tables);
    await bulk(conn, 'users', ['id', 'full_name', 'username', 'password_hash', 'role_id'],
      d.staff.map((s) => ({ ...s, password_hash: hash, role_id: ROLE_ID[s.role] })));

    if (DEMO) {
      console.log('Loading demo history...');
      await bulk(conn, 'orders', ['id', 'order_type', 'table_id', 'captain_id', 'status', 'created_at'], d.orders);
      await bulk(conn, 'kots', ['id', 'order_id', 'created_by', 'created_at'], d.kots);
      await bulk(conn, 'order_items', ['id', 'order_id', 'kot_id', 'menu_item_id', 'qty', 'unit_price', 'status', 'cooked', 'created_at'], d.order_items);
      await bulk(conn, 'cancellation_requests', ['id', 'order_item_id', 'requested_by', 'reason', 'status_at_request', 'decision', 'decided_by', 'flagged', 'created_at'], d.cancellations);
      await bulk(conn, 'bills', ['id', 'order_id', 'cashier_id', 'subtotal', 'discount', 'discount_reason', 'tax', 'total', 'status', 'voided_after_payment', 'created_at', 'paid_at', 'voided_at'],
        d.bills.map((b) => ({ ...b, discount_reason: b.discount > 0 ? 'Regular customer' : null })));
      await bulk(conn, 'bill_items', ['id', 'bill_id', 'order_item_id', 'qty', 'unit_price'], d.bill_items);
      await bulk(conn, 'payments', ['id', 'bill_id', 'amount', 'method', 'received_by', 'created_at'], d.payments);
      await bulk(conn, 'bill_approvals', ['id', 'bill_id', 'kind', 'amount', 'reason', 'requested_by', 'decision', 'decided_by', 'created_at'], d.approvals);
      await bulk(conn, 'stock_movements', ['id', 'ingredient_id', 'kind', 'qty', 'recorded_by', 'created_at'], d.stock_movements);
    }
    await conn.query('SET @audit_off = 0');
    await conn.query('SET @actor_id = 0');
    await conn.query('CALL sp_audit(?,?,?,?)', DEMO
      ? ['DEMO_HISTORY_LOADED', 'system', 0, `${d.orders.length} orders, ${d.bills.length} bills from generated data`]
      : ['SYSTEM_SETUP', 'system', 0, `${d.menu_items.length} menu items, ${d.ingredients.length} store items, ${d.staff.length} staff`]);
    console.log(DEMO ? 'Done - demo history loaded.' : 'Done - fresh restaurant: menu, store items, tables and staff. No orders yet.');
    console.log('Log in as owner / manager / captain.sneha / chef.suresh / cashier.anita / store.mahesh (password123)');
  } finally {
    conn.release();
    await pool.end();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
