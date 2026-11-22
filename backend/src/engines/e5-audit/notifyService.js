// Notifications: one row per recipient, so each person has their own
// read / unread state. Used to alert the Owner and Manager about
// discounts and void requests the moment they happen.
const { pool } = require('../../config/db');

/** Send to every active user of the given roles. Runs inside the caller's transaction. */
async function notifyRoles(conn, roles, { kind, title, body, entity = null, entityId = null }) {
  await conn.query(
    `INSERT INTO notifications (user_id, kind, title, body, entity, entity_id)
     SELECT u.id, ?, ?, ?, ?, ? FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.active AND r.name IN (?)`,
    [kind, title.slice(0, 120), body.slice(0, 300), entity, entityId, roles]);
}

async function listMine(userId) {
  const [items] = await pool.query(
    `SELECT id, kind, title, body, entity, entity_id, created_at, read_at FROM notifications
      WHERE user_id=? ORDER BY id DESC LIMIT 30`, [userId]);
  const [[{ unread }]] = await pool.query(
    'SELECT COUNT(*) AS unread FROM notifications WHERE user_id=? AND read_at IS NULL', [userId]);
  return { unread: Number(unread), items };
}

async function markAllRead(userId) {
  await pool.query('UPDATE notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL', [userId]);
  return { ok: true };
}

module.exports = { notifyRoles, listMine, markAllRead };
