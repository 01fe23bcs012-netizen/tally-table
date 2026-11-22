// Low-stock alerts. Called inside any transaction that reduces stock
// (bill -> recipe deduction, wastage, manual entries). Each ingredient
// alerts ONCE when it drops below its reorder level; the flag resets
// automatically (database trigger) when stock is received again.
const { notifyRoles } = require('./notifyService');

async function checkLowStock(conn) {
  const [low] = await conn.query(
    `SELECT id, name, stock_qty, reorder_level FROM ingredients
      WHERE stock_qty < reorder_level AND low_alerted = FALSE FOR UPDATE`);
  for (const i of low) {
    await conn.query('UPDATE ingredients SET low_alerted = TRUE WHERE id=?', [i.id]);
    await notifyRoles(conn, ['Storekeeper', 'Manager'], {
      kind: 'LOW_STOCK', entity: 'ingredient', entityId: i.id,
      title: `Low stock: ${i.name}`,
      body: `${(i.stock_qty / 1000).toFixed(2)} kg left - below the reorder level of ${(i.reorder_level / 1000).toFixed(2)} kg.`,
    });
  }
  return low.length;
}

module.exports = { checkLowStock };
