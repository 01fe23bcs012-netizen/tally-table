const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/engines/e4-reconcile/reconcile');

test('unbilled lines = KOT lines minus billed lines (set difference)', () => {
  const kot = [{ id: 1, status: 'served' }, { id: 2, status: 'served' }, { id: 3, status: 'cancelled' }, { id: 4, status: 'served' }];
  const out = R.findUnbilledLines(kot, new Set([1, 4]));
  assert.deepStrictEqual(out.map((x) => x.id), [2]);  // 3 is cancelled, so not expected on a bill
});

test('late cancellations are the ones asked after ready/served', () => {
  const c = [{ status_at_request: 'placed' }, { status_at_request: 'served' }, { status_at_request: 'ready', decision: 'rejected' }];
  assert.strictEqual(R.findLateCancellations(c).length, 1);
});

test('rate outlier uses a leave-one-out z-score', () => {
  const stats = [
    { userId: 1, events: 30, total: 500 },   // 6%  -> suspicious
    { userId: 2, events: 15, total: 500 },   // 3%
    { userId: 3, events: 16, total: 500 },
    { userId: 4, events: 14, total: 500 },
  ];
  const out = R.findRateOutliers(stats);
  assert.deepStrictEqual(out.map((x) => x.userId), [1]);
});

test('stock variance flags over-issue beyond the threshold only', () => {
  const exp = new Map([['2026-09-01|1', 1000], ['2026-09-01|2', 1000]]);
  const iss = new Map([['2026-09-01|1', 1030], ['2026-09-01|2', 1200]]);
  const out = R.findStockVariance(exp, iss);
  assert.deepStrictEqual(out.map((x) => x.ingredientId), [2]);
  assert.strictEqual(out[0].variancePct, 20);
});

test('recorded wastage explains extra issue', () => {
  const exp = new Map([['d|1', 1000]]), iss = new Map([['d|1', 1200]]), wst = new Map([['d|1', 200]]);
  assert.strictEqual(R.findStockVariance(exp, iss, wst).length, 0);
});
