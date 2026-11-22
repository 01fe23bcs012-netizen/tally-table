// =====================================================================
// E2 ORDER LIFECYCLE - finite state machine (DM) for one order line
//
//        placed ──► preparing ──► ready ──► served
//          │            │           │          │
//          └────────────┴─────┬─────┴──────────┘
//                             ▼
//                         cancelled   (rules depend on the current state)
//
// States S = {placed, preparing, ready, served, cancelled}
// Transition function δ: (state, action) -> state, plus WHO may fire it.
// =====================================================================

const TRANSITIONS = {
  placed:    { preparing: 'item.cook' },
  preparing: { ready: 'item.cook' },
  ready:     { served: 'item.serve' },
  served:    {},
  cancelled: {},
};

/** Can a role holding `perms` move an item from `from` to `to`? (not cancellation) */
function canTransition(from, to) {
  const perm = TRANSITIONS[from] && TRANSITIONS[from][to];
  return perm ? { ok: true, permission: perm } : { ok: false };
}

/**
 * Cancellation policy by kitchen status (FR-2.3):
 *   placed            -> captain may cancel directly (auto-approved)
 *   preparing         -> needs Manager approval
 *   ready / served    -> needs Manager approval AND is flagged for the Owner
 *   cancelled         -> not possible
 */
function cancellationPolicy(status) {
  switch (status) {
    case 'placed':    return { allowed: true, needsApproval: false, flagged: false };
    case 'preparing': return { allowed: true, needsApproval: true,  flagged: false };
    case 'ready':
    case 'served':    return { allowed: true, needsApproval: true,  flagged: true };
    default:          return { allowed: false };
  }
}

module.exports = { TRANSITIONS, canTransition, cancellationPolicy };
