// =====================================================================
// E4 RECONCILIATION - pure functions (no database), so they are easy
// to unit-test and can run inside a worker thread.
//
// 1. Unbilled KOT lines      = KOT lines − billed lines        (set difference)
//    Naive: compare every KOT line with every bill line  -> O(n × m)
//    Here:  put billed ids in a hash Set, one O(1) lookup each -> O(n + m)
// 2. Late cancellations      = cancellations requested after the food was ready/served
// 3. Voids after payment     = bills that were paid and then voided
// 4. Unusual staff rates     = staff whose cancel/void rate is far above everyone else's (z-score)
// 5. Stock variance          = issued − (expected from recipes) − recorded wastage
// =====================================================================

/** 1. Set difference with a hash set. */
function findUnbilledLines(kotLines, billedItemIds) {
  const billed = billedItemIds instanceof Set ? billedItemIds : new Set(billedItemIds);
  return kotLines.filter((l) => l.status !== 'cancelled' && !billed.has(l.id));
}

/** 2. Cancellations asked for after the kitchen had finished the food. */
function findLateCancellations(cancellations) {
  return cancellations.filter((c) => (c.status_at_request === 'ready' || c.status_at_request === 'served')
    && c.decision !== 'rejected');
}

/** 3. Paid bills that were later voided. */
function findVoidsAfterPayment(bills) {
  return bills.filter((b) => b.status === 'voided' && b.voided_after_payment);
}

/**
 * 4. Rate outliers.  stats: [{userId, events, total}]
 *    For each staff member u, compare with EVERYONE ELSE (leave-one-out):
 *      p0 = events of others / total of others        (normal rate)
 *      expected_u = total_u × p0
 *      z = (events_u − expected_u) / sqrt(total_u × p0 × (1 − p0))   (binomial z-score)
 *    flag u  ⇔  events_u ≥ minEvents  ∧  z > zThreshold
 *    z > 2.5 means "this many events would be very unlikely by chance".
 */
function findRateOutliers(stats, { zThreshold = 2.5, minEvents = 5 } = {}) {
  const sumE = stats.reduce((s, x) => s + x.events, 0);
  const sumT = stats.reduce((s, x) => s + x.total, 0);
  const out = [];
  for (const x of stats) {
    const oe = sumE - x.events, ot = sumT - x.total;
    if (!x.total || !ot || x.events < minEvents) continue;
    const p0 = Math.max(oe / ot, 1e-4);
    const expected = x.total * p0;
    const z = (x.events - expected) / Math.sqrt(x.total * p0 * (1 - p0));
    if (z > zThreshold) out.push({ ...x, rate: x.events / x.total, othersRate: p0, z: Math.round(z * 10) / 10 });
  }
  return out;
}

/**
 * 5. Stock variance per (day, ingredient).
 *    expected, issued, wastage: Map<"day|ingredientId", grams>
 *    variance% = (issued − wastage − expected) / expected
 */
function findStockVariance(expected, issued, wastage = new Map(), { threshold = 0.08 } = {}) {
  const out = [];
  for (const [key, exp] of expected) {
    if (exp <= 0) continue;
    const iss = issued.get(key) || 0;
    const wst = wastage.get(key) || 0;
    const variance = (iss - wst - exp) / exp;
    if (variance > threshold) {
      const [day, ingredientId] = key.split('|');
      out.push({ day, ingredientId: Number(ingredientId), expected: exp, issued: iss, wastage: wst,
                 variancePct: Math.round(variance * 1000) / 10 });
    }
  }
  return out;
}

/** Run every check on one data snapshot and return the flags. */
function runAll(data, opts = {}) {
  const flags = [];
  for (const l of findUnbilledLines(data.kotLines, data.billedItemIds)) {
    flags.push({ flag_type: 'UNBILLED_KOT', entity: 'order_item', entity_id: l.id, user_id: l.captain_id,
                 amount: l.qty * l.unit_price, details: `Order ${l.order_id}: ${l.qty} × ${l.item_name} cooked but not billed` });
  }
  for (const c of findLateCancellations(data.cancellations)) {
    flags.push({ flag_type: 'LATE_CANCELLATION', entity: 'cancellation', entity_id: c.id, user_id: c.requested_by,
                 amount: c.value || 0, details: `Cancelled after '${c.status_at_request}': ${c.reason}` });
  }
  for (const b of findVoidsAfterPayment(data.bills)) {
    flags.push({ flag_type: 'VOID_AFTER_PAYMENT', entity: 'bill', entity_id: b.id, user_id: b.cashier_id,
                 amount: b.total, details: `Bill ${b.id} voided after payment` });
  }
  for (const u of findRateOutliers(data.cancelStats, opts.rates)) {
    flags.push({ flag_type: 'HIGH_CANCEL_RATE', entity: 'user', entity_id: u.userId, user_id: u.userId, amount: 0,
                 details: `${u.events} cancellations in ${u.total} lines (${(u.rate * 100).toFixed(1)}% vs others ${(u.othersRate * 100).toFixed(1)}%, z=${u.z})` });
  }
  for (const u of findRateOutliers(data.voidStats, { ...opts.rates, minEvents: 3 })) {
    flags.push({ flag_type: 'HIGH_VOID_RATE', entity: 'user', entity_id: u.userId, user_id: u.userId, amount: 0,
                 details: `${u.events} voids in ${u.total} bills (${(u.rate * 100).toFixed(1)}% vs others ${(u.othersRate * 100).toFixed(1)}%, z=${u.z})` });
  }
  const toMap = (rows) => new Map(rows.map((r) => [`${r.day}|${r.ingredient_id}`, Number(r.qty)]));
  for (const v of findStockVariance(toMap(data.expectedUse), toMap(data.issued), toMap(data.wastage), opts.stock)) {
    flags.push({ flag_type: 'STOCK_VARIANCE', entity: 'ingredient', entity_id: v.ingredientId, user_id: null,
                 amount: 0, details: `${v.day}: issued ${v.variancePct}% more than recipes explain` });
  }
  const summary = flags.reduce((s, f) => { s[f.flag_type] = (s[f.flag_type] || 0) + 1; return s; }, {});
  summary.estimatedLoss = Math.round(flags.reduce((s, f) => s + (f.flag_type === 'HIGH_CANCEL_RATE' || f.flag_type === 'HIGH_VOID_RATE' ? 0 : Number(f.amount)), 0));
  return { flags, summary };
}

module.exports = { findUnbilledLines, findLateCancellations, findVoidsAfterPayment,
  findRateOutliers, findStockVariance, runAll };
