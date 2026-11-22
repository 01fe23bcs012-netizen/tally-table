// Menu management (Manager / Owner): dishes, prices, availability, recipes.
// Price and availability changes are written to the audit log by
// database triggers, so they cannot be changed silently.
const { pool, withTransaction } = require('../../config/db');

const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const slug = (s) => s.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);

async function listAdmin() {
  const [rows] = await pool.query(
    `SELECT m.id, m.code, m.name, m.size, m.price, m.active, c.name AS category, m.category_id,
            (SELECT COUNT(*) FROM recipes r WHERE r.menu_item_id = m.id) AS recipe_lines,
            (SELECT IFNULL(SUM(oi.qty),0) FROM order_items oi WHERE oi.menu_item_id = m.id
               AND oi.status <> 'cancelled' AND oi.created_at >= CURDATE() - INTERVAL 7 DAY) AS sold_7d
       FROM menu_items m JOIN menu_categories c ON c.id = m.category_id
      ORDER BY c.name, m.name, m.price`);
  return rows;
}

async function categories() { return (await pool.query('SELECT * FROM menu_categories ORDER BY name'))[0]; }
async function ingredients() { return (await pool.query('SELECT id, name, unit FROM ingredients ORDER BY name'))[0]; }

async function createItem({ name, categoryId, size, price, user }) {
  name = (name || '').trim();
  if (name.length < 2) throw httpError(400, 'Enter a dish name');
  if (!(Number(price) > 0)) throw httpError(400, 'Price must be more than 0');
  return withTransaction(user.id, async (conn) => {
    const code = `${slug(name)}_${(size || 'std').toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
    const [r] = await conn.query(
      'INSERT INTO menu_items (code, name, category_id, size, price) VALUES (?,?,?,?,?)',
      [code, name, categoryId, size || null, Number(price)]);
    return { id: r.insertId };
  });
}

async function updateItem({ id, price, active, name, user }) {
  return withTransaction(user.id, async (conn) => {
    const [[m]] = await conn.query('SELECT * FROM menu_items WHERE id=? FOR UPDATE', [id]);
    if (!m) throw httpError(404, 'Dish not found');
    if (price !== undefined && !(Number(price) > 0)) throw httpError(400, 'Price must be more than 0');
    await conn.query('UPDATE menu_items SET price=?, active=?, name=? WHERE id=?',
      [price !== undefined ? Number(price) : m.price, active !== undefined ? !!active : m.active,
       name !== undefined && name.trim() ? name.trim() : m.name, id]);
    return { id };
  });
}

async function getRecipe(id) {
  const [rows] = await pool.query(
    `SELECT r.ingredient_id, i.name, i.unit, r.qty_per_unit FROM recipes r
       JOIN ingredients i ON i.id = r.ingredient_id WHERE r.menu_item_id=? ORDER BY i.name`, [id]);
  return rows;
}

/** Replace a dish's recipe in one transaction. */
async function setRecipe({ id, lines, user }) {
  if (!Array.isArray(lines) || !lines.length) throw httpError(400, 'A recipe needs at least one ingredient');
  const clean = lines.filter((l) => l.ingredientId && Number(l.qty) > 0);
  if (clean.length !== lines.length) throw httpError(400, 'Every ingredient needs a quantity above 0');
  if (new Set(clean.map((l) => l.ingredientId)).size !== clean.length) throw httpError(400, 'An ingredient is listed twice');
  return withTransaction(user.id, async (conn) => {
    const [[m]] = await conn.query('SELECT name FROM menu_items WHERE id=? FOR UPDATE', [id]);
    if (!m) throw httpError(404, 'Dish not found');
    await conn.query('DELETE FROM recipes WHERE menu_item_id=?', [id]);
    await conn.query('INSERT INTO recipes (menu_item_id, ingredient_id, qty_per_unit) VALUES ?',
      [clean.map((l) => [id, l.ingredientId, Number(l.qty)])]);
    await conn.query('CALL sp_audit(?,?,?,?)', ['RECIPE_CHANGED', 'menu_item', id, `${m.name}: ${clean.length} ingredients`]);
    return { id, lines: clean.length };
  });
}

module.exports = { listAdmin, categories, ingredients, createItem, updateItem, getRecipe, setRecipe };
