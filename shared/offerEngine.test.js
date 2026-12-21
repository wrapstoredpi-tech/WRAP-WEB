import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOffers,
  evaluateOffer,
  isOfferLive,
  offerAppliesToProduct,
  offersForProduct,
  sanitizeOfferPayload,
  describeOffer,
} from './offerEngine.js';

const NOW = new Date('2026-12-21T12:00:00Z').getTime();

const b1g1 = { id: 'o1', name: 'Buy 1 Get 1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1, applies_to: 'all', is_active: true, priority: 0 };
const b1g2 = { id: 'o2', name: 'Buy 1 Get 2', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 2, applies_to: 'collection', collection: 'Leather', is_active: true, priority: 0 };
const three999 = { id: 'o3', name: '3 for 999', offer_type: 'bundle_price', bundle_qty: 3, bundle_price: 999, applies_to: 'category', category_id: 'cat-cases', is_active: true, priority: 0 };
const tenOff = { id: 'o4', name: '10% off 2+', offer_type: 'qty_discount', min_qty: 2, discount_type: 'percentage', discount_value: 10, applies_to: 'all', is_active: true, priority: 0 };

const line = (key, price, qty, extra = {}) => ({ key, productId: key, unitPrice: price, quantity: qty, categoryId: 'cat-cases', ...extra });

test('Buy 1 Get 1: cheapest unit in each pair is free', () => {
  const r = applyOffers([line('a', 500, 1), line('b', 300, 1)], [b1g1], { now: NOW });
  assert.equal(r.subtotal, 800);
  assert.equal(r.discount, 300);
  assert.equal(r.total, 500);
  assert.deepEqual(r.lineDiscounts, { b: 300 });
});

test('Buy 1 Get 1 pairs high with high, not high with the cheapest', () => {
  // 500,300 | 300,100 -> frees 300 and 100, never the two cheapest across pairs
  const r = applyOffers([line('a', 500, 1), line('b', 300, 2), line('c', 100, 1)], [b1g1], { now: NOW });
  assert.equal(r.discount, 400);
});

test('Buy 1 Get 1 with an odd count leaves one unit at full price and nudges', () => {
  const r = applyOffers([line('a', 400, 3)], [b1g1], { now: NOW });
  assert.equal(r.discount, 400);
  assert.equal(r.nudges[0].needed, 1);
  assert.match(r.nudges[0].message, /Add 1 more/);
});

test('Buy 1 Get 2 only counts its collection', () => {
  const lines = [
    line('l1', 699, 1, { collection: 'Leather' }),
    line('l2', 599, 2, { collection: 'leather' }),
    line('x', 999, 1, { collection: 'Clear' }),
  ];
  const r = applyOffers(lines, [b1g2], { now: NOW });
  assert.equal(r.discount, 1198);
  assert.equal(r.total, 699 + 1198 + 999 - 1198);
});

test('Bundle: 3 for 999, extras stay full price, most expensive units are bundled', () => {
  const r = applyOffers([line('a', 499, 2), line('b', 399, 2)], [three999], { now: NOW });
  // bundle = 499,499,399 = 1397 -> 999 saves 398, the remaining 399 is full price
  assert.equal(r.discount, 398);
  assert.equal(r.total, 999 + 399);
  const spread = Object.values(r.lineDiscounts).reduce((s, d) => s + d, 0);
  assert.equal(Math.round(spread * 100) / 100, 398);
  assert.equal(r.nudges[0].needed, 2);
});

test('Bundle price higher than the normal price is skipped', () => {
  const r = applyOffers([line('a', 200, 3)], [three999], { now: NOW });
  assert.equal(r.discount, 0);
  assert.equal(r.applied.length, 0);
});

test('Quantity discount: % off once the minimum is reached', () => {
  assert.equal(applyOffers([line('a', 500, 1)], [tenOff], { now: NOW }).discount, 0);
  const r = applyOffers([line('a', 500, 1), line('b', 300, 1)], [tenOff], { now: NOW });
  assert.equal(r.discount, 80);
});

test('Flat quantity discount never exceeds the eligible total', () => {
  const flat = { ...tenOff, id: 'f', discount_type: 'flat', discount_value: 5000 };
  const r = applyOffers([line('a', 500, 2)], [flat], { now: NOW });
  assert.equal(r.discount, 1000);
});

test('Offers do not stack: the bigger saving wins', () => {
  // 3 x 499: bundle saves 498, B1G1 saves 499 (one free, one left over), 10% saves 149.7
  const r = applyOffers([line('a', 499, 3)], [three999, b1g1, tenOff], { now: NOW });
  assert.equal(r.applied[0].offerId, 'o1');
  // leftover single unit: 10% needs 2, bundle needs 3 -> nothing else applies
  assert.equal(r.discount, 499);
  assert.equal(r.applied.length, 1);
});

test('A second offer can use units the first one did not take', () => {
  const lines = [line('l', 699, 3, { collection: 'Leather', categoryId: 'other' }), line('c', 399, 3)];
  const r = applyOffers(lines, [b1g2, three999], { now: NOW });
  const ids = r.applied.map((a) => a.offerId).sort();
  assert.deepEqual(ids, ['o2', 'o3']);
  assert.equal(r.discount, 1398 + (1197 - 999));
});

test('Nudge ignores units already used by another offer', () => {
  const ay = { ...b1g1, applies_to: 'collection', collection: 'AY' };
  const lines = [line('t', 499, 1), line('r', 399, 1), line('f', 249, 1), line('ay', 299, 2, { collection: 'AY' })];
  const r = applyOffers(lines, [ay, three999], { now: NOW });
  assert.equal(r.discount, 299 + 148);
  assert.equal(r.nudges.length, 0);
  const more = applyOffers([...lines, line('x', 299, 1)], [ay, three999], { now: NOW });
  assert.equal(more.nudges[0].offerId, 'o3');
  assert.equal(more.nudges[0].needed, 2);
});

test('Combos are never discounted by offers', () => {
  const r = applyOffers([line('combo', 999, 2, { isCombo: true })], [b1g1], { now: NOW });
  assert.equal(r.discount, 0);
  assert.equal(r.subtotal, 1998);
});

test('Date window and active switch are respected', () => {
  assert.equal(isOfferLive({ ...b1g1, is_active: false }, NOW), false);
  assert.equal(isOfferLive({ ...b1g1, starts_at: '2026-12-22T00:00:00Z' }, NOW), false);
  assert.equal(isOfferLive({ ...b1g1, ends_at: '2026-12-21T11:00:00Z' }, NOW), false);
  assert.equal(isOfferLive({ ...b1g1, starts_at: '2026-12-20T00:00:00Z', ends_at: '2026-12-31T00:00:00Z' }, NOW), true);
});

test('Coupons are blocked when an applied offer does not allow them', () => {
  const blocked = applyOffers([line('a', 500, 2)], [b1g1], { now: NOW });
  assert.equal(blocked.allowCoupons, false);
  assert.equal(blocked.blockingOffer.id, 'o1');
  const allowed = applyOffers([line('a', 500, 2)], [{ ...b1g1, allow_coupons: true }], { now: NOW });
  assert.equal(allowed.allowCoupons, true);
  const none = applyOffers([line('a', 500, 1)], [b1g1], { now: NOW });
  assert.equal(none.allowCoupons, true);
});

test('Scope matching for product rows', () => {
  const p = { id: 'p1', category_id: 'c1', subcategory_id: 's1', collection: 'Leather' };
  assert.equal(offerAppliesToProduct({ applies_to: 'products', product_ids: ['p1'] }, p), true);
  assert.equal(offerAppliesToProduct({ applies_to: 'products', product_ids: ['p2'] }, p), false);
  assert.equal(offerAppliesToProduct({ applies_to: 'subcategory', subcategory_id: 's1' }, p), true);
  assert.equal(offerAppliesToProduct({ applies_to: 'all' }, { ...p, is_combo: true }), false);
  assert.equal(offersForProduct([b1g1, b1g2], p, NOW).length, 2);
});

test('Line discounts always add up to the total discount', () => {
  const lines = [line('a', 333, 2), line('b', 777, 1), line('c', 129, 4)];
  for (const offer of [b1g1, three999, tenOff]) {
    const r = applyOffers(lines, [offer], { now: NOW });
    const sum = Object.values(r.lineDiscounts).reduce((s, d) => s + d, 0);
    assert.equal(Math.round(sum * 100) / 100, r.discount, offer.name);
  }
});

test('Invalid offer shapes are ignored', () => {
  assert.equal(evaluateOffer({ offer_type: 'buy_x_get_y', buy_qty: 0, get_qty: 1 }, [{ uid: 1, price: 5 }]).discount, 0);
  const r = applyOffers([line('a', 500, 4)], [{ ...three999, bundle_price: 0, applies_to: 'all' }], { now: NOW });
  assert.equal(r.discount, 0);
});

test('describeOffer builds the card line', () => {
  assert.equal(describeOffer({ ...three999, card_text: null }), 'Any 3 for ₹999 (₹333 each)');
  assert.equal(describeOffer(b1g2), 'Buy 1 Get 2 free');
});

test('sanitizeOfferPayload validates per type', () => {
  const ok = sanitizeOfferPayload({ name: '3 for 999', offer_type: 'bundle_price', bundle_qty: '3', bundle_price: '999', applies_to: 'category', category_id: 'c1' });
  assert.equal(ok.bundle_qty, 3);
  assert.equal(ok.buy_qty, null);
  assert.equal(ok.allow_coupons, false);
  assert.throws(() => sanitizeOfferPayload({ name: 'x', offer_type: 'bundle_price' }), /name/);
  assert.throws(() => sanitizeOfferPayload({ name: 'Bad', offer_type: 'bundle_price', bundle_qty: 1, bundle_price: 9 }), /Bundle size/);
  assert.throws(() => sanitizeOfferPayload({ name: 'Bad', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1, applies_to: 'products', product_ids: [] }), /at least one product/);
  assert.throws(
    () => sanitizeOfferPayload({ name: 'Bad', offer_type: 'qty_discount', min_qty: 2, discount_type: 'percentage', discount_value: 95 }),
    /90%/
  );
  assert.throws(
    () => sanitizeOfferPayload({ name: 'Bad dates', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1, starts_at: '2026-12-22', ends_at: '2026-12-21' }),
    /End date/
  );
});
