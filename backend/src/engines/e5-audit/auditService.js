// =====================================================================
// E5 AUDIT & REPORTING - verify the hash-chained audit log
//
// Every row stores   hash = SHA-256(prev_hash | actor | action | entity |
//                                   entity_id | details | ts)
// Verification walks the chain from the first row:
//   - row.prev_hash must equal the previous row's hash
//   - row.hash must equal SHA-256 recomputed from the row's own fields
// If anyone edits or deletes a row directly in MySQL, one of these two
// checks fails at that row -> tampering detected (it cannot be hidden).
// =====================================================================
const crypto = require('crypto');
const { pool } = require('../../config/db');

const GENESIS = '0'.repeat(64);
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function hashOf(row) {
  return sha256([row.prev_hash, row.actor_id, row.action, row.entity, row.entity_id, row.details, row.ts].join('|'));
}

/** Pure check over an ordered array of rows (unit-tested). */
function verifyRows(rows) {
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prev_hash !== prev) return { ok: false, brokenAt: r.id, reason: 'Link to the previous entry is broken (a row was deleted or changed)' };
    if (hashOf(r) !== r.hash) return { ok: false, brokenAt: r.id, reason: 'This entry was edited after it was written' };
    prev = r.hash;
  }
  return { ok: true, checked: rows.length, lastHash: prev };
}

async function verifyChain() {
  const [rows] = await pool.query(
    `SELECT id, prev_hash, actor_id, action, entity, entity_id, details,
            DATE_FORMAT(ts,'%Y-%m-%d %H:%i:%s') AS ts, hash FROM audit_log ORDER BY id`);
  const res = verifyRows(rows);
  if (res.ok) {
    const [[head]] = await pool.query('SELECT last_hash FROM audit_head WHERE id=1');
    if (rows.length && head.last_hash !== res.lastHash) {
      return { ok: false, brokenAt: rows[rows.length - 1].id, reason: 'Newest entries were deleted' };
    }
  }
  return res;
}

async function listAudit({ limit = 100, action } = {}) {
  const params = [];
  let sql = `SELECT a.id, a.ts, a.action, a.entity, a.entity_id, a.details, a.hash,
                    IFNULL(u.full_name,'System') AS actor
               FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id`;
  if (action) { sql += ' WHERE a.action = ?'; params.push(action); }
  sql += ' ORDER BY a.id DESC LIMIT ?'; params.push(Number(limit));
  const [rows] = await pool.query(sql, params);
  return rows;
}

module.exports = { verifyRows, verifyChain, listAudit, hashOf, GENESIS };
