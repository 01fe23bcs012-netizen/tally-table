const test = require('node:test');
const assert = require('node:assert');
const { canTransition, cancellationPolicy } = require('../src/engines/e2-orders/stateMachine');
const rbac = require('../src/engines/e1-access/rbac');
const { verifyRows, hashOf, GENESIS } = require('../src/engines/e5-audit/auditService');

test('state machine allows only forward moves', () => {
  assert.ok(canTransition('placed', 'preparing').ok);
  assert.ok(!canTransition('placed', 'served').ok);
  assert.ok(!canTransition('served', 'placed').ok);
});

test('cancellation policy depends on kitchen status', () => {
  assert.deepStrictEqual(cancellationPolicy('placed'), { allowed: true, needsApproval: false, flagged: false });
  assert.strictEqual(cancellationPolicy('preparing').needsApproval, true);
  assert.strictEqual(cancellationPolicy('served').flagged, true);
  assert.strictEqual(cancellationPolicy('cancelled').allowed, false);
});

test('separation of duties: no self-approval, and role must hold the permission', () => {
  rbac._setForTests(new Map([['Manager', new Set(['approval.decide'])], ['Cashier', new Set(['void.request'])]]));
  assert.throws(() => rbac.assertSeparationOfDuties({ requesterId: 5, approverId: 5, approverRole: 'Manager', permission: 'approval.decide' }), /own request/);
  assert.throws(() => rbac.assertSeparationOfDuties({ requesterId: 5, approverId: 6, approverRole: 'Cashier', permission: 'approval.decide' }), /cannot approve/);
  assert.doesNotThrow(() => rbac.assertSeparationOfDuties({ requesterId: 5, approverId: 2, approverRole: 'Manager', permission: 'approval.decide' }));
});

test('discount rule: small discount direct, large needs approval', () => {
  rbac._setForTests(new Map([['Cashier', new Set(['discount.small'])]]));
  process.env.DISCOUNT_LIMIT_PCT = '10';
  assert.strictEqual(rbac.discountNeedsApproval('Cashier', 5), false);
  assert.strictEqual(rbac.discountNeedsApproval('Cashier', 25), true);
});

test('hash chain detects an edited entry', () => {
  const mk = (id, prev, details) => { const r = { id, prev_hash: prev, actor_id: 1, action: 'X', entity: 'bill', entity_id: id, details, ts: '2026-09-23 10:00:00' }; r.hash = hashOf(r); return r; };
  const a = mk(1, GENESIS, 'first'); const b = mk(2, a.hash, 'second'); const c = mk(3, b.hash, 'third');
  assert.ok(verifyRows([a, b, c]).ok);
  b.details = 'edited';
  assert.deepStrictEqual(verifyRows([a, b, c]).brokenAt, 2);
});
