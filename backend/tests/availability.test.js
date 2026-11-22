const test = require('node:test');
const assert = require('node:assert');
const { platesFor, limitingIngredient, checkKotLimits } = require('../src/engines/e2-orders/availability');

const recipe = [{ ingredientId: 1, name: 'Paneer', qty: 200 }, { ingredientId: 2, name: 'Curd', qty: 50 }];

test('plates possible = min over ingredients of floor(free / need)', () => {
  assert.strictEqual(platesFor(recipe, new Map([[1, 500], [2, 30000]])), 2);       // paneer limits: 500/200 = 2
  assert.strictEqual(platesFor(recipe, new Map([[1, 199], [2, 30000]])), 0);       // not enough for one plate
  assert.strictEqual(platesFor(recipe, new Map([[1, -50], [2, 30000]])), 0);       // over-reserved never goes negative
  assert.strictEqual(platesFor([], new Map()), null);                              // no recipe = not counted
});

test('limiting ingredient is the one that runs out first', () => {
  assert.deepStrictEqual(limitingIngredient(recipe, new Map([[1, 500], [2, 60]])), { ingredientId: 2, name: 'Curd', plates: 1 });
});

test('order limits: per line, per KOT, per table session (boundary values)', () => {
  const lim = { maxQtyPerLine: 10, maxLinesPerKot: 25, maxPortionsPerOrder: 100 };
  assert.strictEqual(checkKotLimits([{ menuItemId: 1, qty: 10 }], 0, lim), null);
  assert.match(checkKotLimits([{ menuItemId: 1, qty: 11 }], 0, lim), /at most 10/i);
  assert.match(checkKotLimits([{ menuItemId: 1, qty: 0 }], 0, lim), /at least 1/);
  assert.strictEqual(checkKotLimits(Array(25).fill({ menuItemId: 1, qty: 1 }), 0, lim), null);
  assert.match(checkKotLimits(Array(26).fill({ menuItemId: 1, qty: 1 }), 0, lim), /at most 25/);
  assert.strictEqual(checkKotLimits([{ menuItemId: 1, qty: 10 }], 90, lim), null);         // exactly 100
  assert.match(checkKotLimits([{ menuItemId: 1, qty: 1 }], 100, lim), /at most 100/);      // 101st portion
});
