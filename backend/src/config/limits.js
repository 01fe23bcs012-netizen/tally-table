// Tunable limits, read from backend/.env (defaults shown). Values were
// chosen for the Review 3 design and can be changed by the owner.
const num = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? Number(process.env[k]) : d);

module.exports = {
  // Login (E1)
  loginShiftHours: () => num('LOGIN_SHIFT_HOURS', 10),     // a login lasts one shift
  idleLogoutMin: () => num('IDLE_LOGOUT_MIN', 15),         // auto log-out after no activity
  idleExemptRoles: () => (process.env.IDLE_EXEMPT_ROLES ?? 'Chef').split(',').map((s) => s.trim()).filter(Boolean),
  maxFailedLogins: () => num('MAX_FAILED_LOGINS', 5),
  lockMin: () => num('LOCK_MIN', 15),
  // Table session (E2)
  sessionMaxMin: () => num('SESSION_MAX_MIN', 180),        // seated -> paid
  sessionWarnMin: () => num('SESSION_WARN_MIN', 30),       // warn this many minutes before the limit
  sessionExtendMin: () => num('SESSION_EXTEND_MIN', 30),   // one Manager extension
  // Order limits (E2)
  maxQtyPerLine: () => num('MAX_QTY_PER_LINE', 10),
  maxLinesPerKot: () => num('MAX_LINES_PER_KOT', 25),
  maxPortionsPerOrder: () => num('MAX_PORTIONS_PER_ORDER', 100),
  lowPlates: () => num('LOW_PLATES', 5),                    // captain sees "only N left" at or below this
};
