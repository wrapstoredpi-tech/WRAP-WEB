import test from 'node:test';
import assert from 'node:assert/strict';
import { heldItemsFromCart } from './create-order.js';

test('heldItemsFromCart counts standalone lines and combo components per product', () => {
  const held = heldItemsFromCart([
    { product_id: 'p1', is_combo: false, quantity: 2 },
    {
      product_id: null,
      combo_id: 'c1',
      is_combo: true,
      quantity: 3,
      combo_components: [
        { product_id: 'p1', qty_per_combo: 1 },
        { product_id: 'p2', qty_per_combo: 2 },
      ],
    },
  ]);
  const byId = Object.fromEntries(held.map((h) => [h.productId, h.quantity]));
  assert.deepEqual(byId, { p1: 5, p2: 6 });
});

test('heldItemsFromCart ignores empty lines', () => {
  assert.deepEqual(heldItemsFromCart([{ product_id: 'p1', quantity: 0 }, {}]), []);
});
