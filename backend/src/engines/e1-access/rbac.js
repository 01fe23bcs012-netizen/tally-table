// =====================================================================
// E1 ACCESS CONTROL - Role-Based Access Control + separation of duties
//
// DM view:
//   Roles R, Permissions P.  role_permissions is a relation  RP ⊆ R × P.
//   A user u has exactly one role  role(u)  (a function User -> Role).
//   u may perform p  ⇔  (role(u), p) ∈ RP
// Stored in memory as  Map<role, Set<permission>>  so each check is
// O(1) on average (hash-based Set lookup).
// =====================================================================
const { pool } = require('../../config/db');

let rolePerms = new Map(); // roleName -> Set of permission codes

async function loadPermissions() {
  const [rows] = await pool.query(
    `SELECT r.name AS role, p.code FROM role_permissions rp
       JOIN roles r ON r.id = rp.role_id
       JOIN permissions p ON p.id = rp.permission_id`);
  const map = new Map();
  for (const { role, code } of rows) {
    if (!map.has(role)) map.set(role, new Set());
    map.get(role).add(code);
  }
  rolePerms = map;
  return map;
}

function permissionsOf(role) {
  return [...(rolePerms.get(role) || [])];
}

/** Boolean check: (role, permission) ∈ RP */
function can(role, code) {
  return rolePerms.has(role) && rolePerms.get(role).has(code);
}

/** Express middleware: allow the request only if the role holds ALL listed permissions. */
function requirePermission(...codes) {
  return (req, res, next) => {
    const role = req.user && req.user.role;
    const missing = codes.filter((c) => !can(role, c));
    if (missing.length) {
      auditDenied(req, missing).catch(() => {});
      return res.status(403).json({ error: `Your role (${role}) cannot do this`, missing });
    }
    next();
  };
}

/** Middleware: allow if the role holds AT LEAST ONE of the listed permissions (Boolean OR). */
function requireAny(...codes) {
  return (req, res, next) => {
    const role = req.user && req.user.role;
    if (codes.some((c) => can(role, c))) return next();
    auditDenied(req, codes).catch(() => {});
    return res.status(403).json({ error: `Your role (${role}) cannot do this`, missing: codes });
  };
}

// Denied attempts are written to the audit chain (FR-1.5).
async function auditDenied(req, missing) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET @actor_id = ?', [req.user ? req.user.id : 0]);
    await conn.query('CALL sp_audit(?,?,?,?)',
      ['ACCESS_DENIED', 'endpoint', 0, `${req.method} ${req.originalUrl} needs ${missing.join(',')}`]);
  } finally {
    await conn.query('SET @actor_id = NULL');
    conn.release();
  }
}

/**
 * Separation of duties (FR-1.3): the person who asked for something
 * can never be the person who approves it.
 *   allowed  ⇔  can(approverRole, permission) ∧ (approverId ≠ requesterId)
 */
function assertSeparationOfDuties({ requesterId, approverId, approverRole, permission }) {
  if (!can(approverRole, permission)) {
    const e = new Error(`Role ${approverRole} cannot approve this`); e.status = 403; throw e;
  }
  if (Number(requesterId) === Number(approverId)) {
    const e = new Error('You cannot approve your own request (separation of duties)'); e.status = 403; throw e;
  }
}

/**
 * Discount rule (FR-1.4) written as a Boolean expression:
 *   direct  ⇔  can(role,'discount.small') ∧ pct ≤ LIMIT
 * Otherwise the discount becomes a request that a Manager must approve.
 */
function discountNeedsApproval(role, pct) {
  const limit = Number(process.env.DISCOUNT_LIMIT_PCT || 10);
  const direct = can(role, 'discount.small') && pct <= limit;
  return !direct;
}

module.exports = { loadPermissions, permissionsOf, can, requirePermission, requireAny,
  assertSeparationOfDuties, discountNeedsApproval, _setForTests: (m) => { rolePerms = m; } };
