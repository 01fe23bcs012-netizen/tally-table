const test = require('node:test');
const assert = require('node:assert');
const { MaxHeap, keyFor } = require('../src/engines/e3-kitchen/priorityQueue');

test('heap pops in descending key order (matches sorting)', () => {
  const xs = Array.from({ length: 500 }, (_, i) => ({ id: i, key: Math.random() * 1000 }));
  const h = new MaxHeap(xs);
  const popped = []; while (h.size) popped.push(h.pop().key);
  assert.deepStrictEqual(popped, xs.map((x) => x.key).sort((a, b) => b - a));
});

test('push keeps the heap property', () => {
  const h = new MaxHeap();
  [5, 1, 9, 3, 7].forEach((k) => h.push({ key: k }));
  assert.strictEqual(h.peek().key, 9);
  assert.deepStrictEqual([h.pop(), h.pop(), h.pop()].map((x) => x.key), [9, 7, 5]);
});

test('dine-in beats takeaway when both arrive together', () => {
  const now = Date.now();
  assert.ok(keyFor('dine_in', now) > keyFor('takeaway', now));
});

test('aging: a takeaway waiting 10 minutes beats a brand-new dine-in (no starvation)', () => {
  const now = Date.now();
  const oldTakeaway = keyFor('takeaway', now - 10 * 60 * 1000);
  const newDineIn = keyFor('dine_in', now);
  assert.ok(oldTakeaway > newDineIn);
});
