import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAndCalculateCart, createPendingInternalOrder } from './orders.js';
import { validateCouponForCart } from './coupons.js';

/** Tiny in-memory stand-in for the Supabase query builder (only what these paths use). */
function fakeDb(tables) {
  const inserted = {};
  const from = (name) => {
    let rows = [...(tables[name] || [])];
    let pending = null;
    const q = {
      select() { return q; },
      in(col, vals) { rows = rows.filter((r) => vals.includes(r[col])); return q; },
      eq(col, val) { rows = rows.filter((r) => r[col] === val); return q; },
      order() { return q; },
      insert(payload) {
        const list = Array.isArray(payload) ? payload : [payload];
        const withIds = list.map((r, i) => ({ id: `${name}-${(inserted[name]?.length || 0) + i + 1}-0000`, ...r }));
        inserted[name] = [...(inserted[name] || []), ...withIds];
        pending = Array.isArray(payload) ? withIds : withIds[0];
        return q;
      },
      single() { return Promise.resolve({ data: pending ?? rows[0] ?? null, error: null }); },
      maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
      then(resolve) { return Promise.resolve({ data: pending ?? rows, error: null }).then(resolve); },
    };
    return q;
  };
  return { from, inserted };
}

const P = (id, price, extra = {}) => ({
  id, name: `Case ${id}`, product_id: `SKU-${id}`, selling_price: price, current_stock: 50,
  is_active: true, online_visible: true, approval_status: 'APPROVED', mobile_brand: 'Apple', mobile_model: 'iPhone 16',
  category_id: 'cat-cases', subcategory_id: 'sub-iphone', collection: 'Leather', ...extra,
});

const offer = (o) => ({ is_active: true, priority: 0, applies_to: 'all', allow_coupons: false, created_at: '2026-12-01', ...o });
const items = (...pairs) => pairs.map(([productId, quantity]) => ({ productId, quantity, selected_model: 'iPhone 16' }));

test('server re-prices the cart with offers from the database (not from the browser)', async () => {
  const db = fakeDb({
    products: [P('a', 499), P('b', 499), P('c', 399)],
    product_offers: [offer({ id: 'o1', name: '3 for 999', offer_type: 'bundle_price', bundle_qty: 3, bundle_price: 999 })],
  });
  // client claims price 1 each; server ignores it
  const cart = await validateAndCalculateCart(
    [{ productId: 'a', quantity: 2, price: 1 }, { productId: 'c', quantity: 1, price: 1 }],
    'Tamil Nadu',
    { db }
  );
  assert.equal(cart.subtotal, 1397);
  assert.equal(cart.offerDiscount, 398);
  assert.equal(cart.grandTotal, 999 + 55);
  assert.equal(cart.appliedOffers[0].offerId, 'o1');
  const lineSum = cart.verifiedItems.reduce((s, it) => s + it.offer_discount, 0);
  assert.equal(Math.round(lineSum * 100) / 100, 398);
});

test('missing product_offers table: checkout prices exactly as before', async () => {
  const db = fakeDb({ products: [P('a', 499)] });
  const realFrom = db.from;
  db.from = (name) => {
    if (name === 'product_offers') {
      return { select: () => ({ eq: () => Promise.resolve({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.product_offers'" } }) }) };
    }
    return realFrom(name);
  };
  const cart = await validateAndCalculateCart(items(['a', 2]), 'Kerala', { db });
  assert.equal(cart.offerDiscount, 0);
  assert.equal(cart.grandTotal, 998 + 85);
});

test('ended or switched-off offers are not applied by the server', async () => {
  const db = fakeDb({
    products: [P('a', 499)],
    product_offers: [offer({ id: 'old', name: 'B1G1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1, ends_at: '2026-01-01' })],
  });
  const cart = await validateAndCalculateCart(items(['a', 2]), 'Tamil Nadu', { db });
  assert.equal(cart.offerDiscount, 0);
});

test('coupon is refused when the applied offer blocks coupons', async () => {
  const db = fakeDb({
    products: [P('a', 499)],
    product_offers: [offer({ id: 'o1', name: 'Buy 1 Get 1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1 })],
    coupons: [{ id: 'c1', code: 'WELCOME10', discount_type: 'percentage', discount_value: 10, applies_to: 'all', is_active: true, min_order_value: 0, usage_count: 0 }],
  });
  const r = await validateCouponForCart({ code: 'welcome10', items: items(['a', 2]) }, { db });
  assert.equal(r.valid, false);
  assert.match(r.error, /Buy 1 Get 1/);
});

test('coupon stacks on the offer price when the offer allows it', async () => {
  const db = fakeDb({
    products: [P('a', 500)],
    product_offers: [offer({ id: 'o1', name: 'Buy 1 Get 1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1, allow_coupons: true })],
    coupons: [{ id: 'c1', code: 'WELCOME10', discount_type: 'percentage', discount_value: 10, applies_to: 'all', is_active: true, min_order_value: 0, usage_count: 0 }],
  });
  const r = await validateCouponForCart({ code: 'WELCOME10', items: items(['a', 2]) }, { db });
  assert.equal(r.valid, true);
  assert.equal(r.offerDiscount, 500);
  assert.equal(r.discountAmount, 50); // 10% of the 500 left after the offer
  assert.equal(r.grandTotal, 1000 - 500 - 50 + 55);
});

test('pending order stores offer saving, snapshot and per-line discounts', async () => {
  const db = fakeDb({
    products: [P('a', 600), P('b', 400)],
    product_offers: [offer({ id: 'o1', name: 'Buy 1 Get 1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1 })],
  });
  const cart = await validateAndCalculateCart(items(['a', 1], ['b', 1]), 'Tamil Nadu', { db });
  await createPendingInternalOrder(
    { contact: { name: 'Test', phone: '9999999999', email: 't@example.com' }, delivery: { address: 'x', city: 'y', pincode: '600001' }, validatedCart: cart },
    { db }
  );
  const order = db.inserted.online_orders[0];
  assert.equal(order.subtotal, 1000);
  assert.equal(order.discount_amount, 400);
  assert.equal(order.offer_discount_amount, 400);
  assert.equal(order.grand_total, 600 + 55);
  assert.equal(order.applied_offers[0].name, 'Buy 1 Get 1');
  const lines = db.inserted.online_order_items;
  assert.equal(lines.find((l) => l.product_id === 'b').offer_discount, 400);
  assert.equal('offer_discount' in lines.find((l) => l.product_id === 'a'), false);
  assert.equal('category_id' in lines[0], false);
});

test('order without an offer does not send offer columns (safe before the migration)', async () => {
  const db = fakeDb({ products: [P('a', 600)], product_offers: [] });
  const cart = await validateAndCalculateCart(items(['a', 1]), 'Tamil Nadu', { db });
  await createPendingInternalOrder(
    { contact: { name: 'Test', phone: '9999999999', email: 't@example.com' }, delivery: { address: 'x', city: 'y', pincode: '600001' }, validatedCart: cart },
    { db }
  );
  const order = db.inserted.online_orders[0];
  assert.equal('offer_discount_amount' in order, false);
  assert.equal('applied_offers' in order, false);
  assert.equal(order.grand_total, 655);
});
