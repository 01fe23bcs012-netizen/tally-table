// =====================================================================
// Dish availability from store stock + the Chef's ON/OFF slider
//
// Stock is deducted when the bill is created, so food on OPEN orders is
// "reserved" until then:
//   free(i)      = stock(i) - reserved(i)
//   plates(dish) = min over the recipe of floor(free(i) / need(i))     O(r)
//   available    = active ∧ chef_on ∧ plates ≥ 1
// The captain's screen re-reads this every few seconds, so a dish turns
// grey ("not available") by itself when the store runs out, and green
// again when the Storekeeper records new stock.
//
// OS/DBMS link - the last plate: a KOT locks the ingredient rows it needs
// (SELECT ... FOR UPDATE, in id order so two KOTs can't deadlock) and
// checks free stock inside the same transaction. If two captains order
// the last plate at the same moment, the second one waits for the lock,
// then sees the first one's order and is told "not available".
// =====================================================================
const { pool } = require('../../config/db');
const L = require('../../config/limits');

const httpError = (status, msg, extra) => Object.assign(new Error(msg), { status, ...extra });

/** Pure function (unit-tested): plates possible for one dish. null = no recipe (not counted). */
function platesFor(recipe, freeById) {
  if (!recipe.length) return null;
  let min = Infinity;
  for (const { ingredientId, qty } of recipe) min = Math.min(min, Math.floor((freeById.get(ingredientId) ?? 0) / qty));
  return Math.max(0, min);
}

/** Pure: which recipe line limits the dish (the ingredient that runs out first). */
function limitingIngredient(recipe, freeById) {
  let best = null;
  for (const l of recipe) {
    const p = Math.floor((freeById.get(l.ingredientId) ?? 0) / l.qty);
    if (!best || p < best.plates) best = { ingredientId: l.ingredientId, name: l.name, plates: Math.max(0, p) };
  }
  return best;
}

/** Pure: order limits for one KOT. Returns an error message or null. */
function checkKotLimits(items, portionsAlready = 0, limits = {
  maxQtyPerLine: L.maxQtyPerLine(), maxLinesPerKot: L.maxLinesPerKot(), maxPortionsPerOrder: L.maxPortionsPerOrder() }) {
  if (!Array.isArray(items) || !items.length) return 'Add at least one item';
  if (items.length > limits.maxLinesPerKot) return `One KOT can have at most ${limits.maxLinesPerKot} dishes`;
  for (const { qty } of items) {
    if (!Number.isInteger(qty) || qty < 1) return 'Quantity must be at least 1';
    if (qty > limits.maxQtyPerLine) return `At most ${limits.maxQtyPerLine} of one dish in a line`;
  }
  const total = portionsAlready + items.reduce((s, i) => s + i.qty, 0);
  if (total > limits.maxPortionsPerOrder) return `A table session can have at most ${limits.maxPortionsPerOrder} portions - ask the Manager`;
  return null;
}

/** Captain / Chef view: every active dish with plates and availability. */
async function menuWithAvailability(conn = pool) {
  const [rows] = await conn.query(
    `SELECT m.id, m.name, m.size, m.price, c.name AS category, m.chef_on, a.plates
       FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
       JOIN v_menu_availability a ON a.menu_item_id = m.id
      WHERE m.active ORDER BY c.name, m.name, m.price`);
  const low = L.lowPlates();
  return rows.map((r) => {
    const plates = r.plates === null ? null : Number(r.plates);
    const chefOn = !!r.chef_on;
    const available = chefOn && (plates === null || plates >= 1);
    return { id: r.id, name: r.name, size: r.size, price: r.price, category: r.category, chefOn, plates, available,
             low: available && plates !== null && plates <= low,
             reason: !chefOn ? 'Switched off by the chef' : !available ? 'Out of stock in the store' : null };
  });
}

/** Chef screen: adds the ingredient that limits each dish. */
async function kitchenMenu() {
  const menu = await menuWithAvailability();
  const [lines] = await pool.query(
    `SELECT r.menu_item_id, r.ingredient_id AS ingredientId, i.name, r.qty_per_unit AS qty
       FROM recipes r JOIN ingredients i ON i.id = r.ingredient_id`);
  const [free] = await pool.query('SELECT ingredient_id, free_qty FROM v_ingredient_free');
  const freeById = new Map(free.map((f) => [f.ingredient_id, Number(f.free_qty)]));
  const byDish = new Map();
  for (const l of lines) { if (!byDish.has(l.menu_item_id)) byDish.set(l.menu_item_id, []); byDish.get(l.menu_item_id).push({ ...l, qty: Number(l.qty) }); }
  return menu.map((m) => ({ ...m, limitedBy: byDish.has(m.id) ? limitingIngredient(byDish.get(m.id), freeById) : null }));
}

/** Chef slider: right = ON (serving today), left = OFF. */
async function setChefToggle({ id, on, user, withTransaction }) {
  return withTransaction(user.id, async (conn) => {
    const [[m]] = await conn.query('SELECT name, size, chef_on FROM menu_items WHERE id=? FOR UPDATE', [id]);
    if (!m) throw httpError(404, 'Dish not found');
    await conn.query('UPDATE menu_items SET chef_on=?, chef_set_by=?, chef_set_at=NOW() WHERE id=?', [on ? 1 : 0, user.id, id]);
    if (!!m.chef_on !== !!on) {
      await conn.query('CALL sp_audit(?,?,?,?)', [on ? 'CHEF_DISH_ON' : 'CHEF_DISH_OFF', 'menu_item', id, `${m.name} (${m.size || '-'})`]);
    }
    return { id, chefOn: !!on };
  });
}

/**
 * Inside the KOT transaction: lock the needed ingredients and make sure
 * every dish can still be made. Throws 409 listing the dishes that can't.
 */
async function reserveForKot(conn, items) {
  const ids = [...new Set(items.map((i) => i.menuItemId))];
  const [dishes] = await conn.query('SELECT id, name, size, active, chef_on FROM menu_items WHERE id IN (?)', [ids]);
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const blocked = [];
  for (const id of ids) {
    const d = byId.get(id);
    if (!d || !d.active) blocked.push({ id, name: d ? d.name : `item ${id}`, reason: 'not on the menu' });
    else if (!d.chef_on) blocked.push({ id, name: d.name, reason: 'switched off by the chef' });
  }
  const [recipe] = await conn.query('SELECT menu_item_id, ingredient_id, qty_per_unit FROM recipes WHERE menu_item_id IN (?)', [ids]);
  const need = new Map();                                   // ingredient -> grams this KOT needs
  const qtyOf = new Map();
  for (const i of items) qtyOf.set(i.menuItemId, (qtyOf.get(i.menuItemId) || 0) + i.qty);
  for (const r of recipe) need.set(r.ingredient_id, (need.get(r.ingredient_id) || 0) + qtyOf.get(r.menu_item_id) * Number(r.qty_per_unit));
  if (need.size) {
    const ingIds = [...need.keys()].sort((a, b) => a - b);
    await conn.query('SELECT id FROM ingredients WHERE id IN (?) ORDER BY id FOR UPDATE', [ingIds]);   // critical section starts
    const [free] = await conn.query('SELECT ingredient_id, name, free_qty FROM v_ingredient_free WHERE ingredient_id IN (?)', [ingIds]);
    const short = new Set(free.filter((f) => Number(f.free_qty) < need.get(f.ingredient_id)).map((f) => f.ingredient_id));
    if (short.size) {
      for (const id of ids) {
        if (blocked.some((b) => b.id === id)) continue;
        if (recipe.some((r) => r.menu_item_id === id && short.has(r.ingredient_id))) {
          const d = byId.get(id);
          blocked.push({ id, name: d.name, reason: 'not enough stock in the store' });
        }
      }
    }
  }
  if (blocked.length) {
    throw httpError(409, `Not available: ${blocked.map((b) => `${b.name} (${b.reason})`).join(', ')}`, { unavailable: blocked });
  }
}

module.exports = { platesFor, limitingIngredient, checkKotLimits, menuWithAvailability, kitchenMenu, setChefToggle, reserveForKot };
