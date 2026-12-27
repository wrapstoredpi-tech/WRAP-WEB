import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSaleWord,
  realModels,
  buildSaleCards,
  filterSaleCards,
  salePhones,
  unitsInBag,
  linesForCard,
  stockLeft,
  stockLabel,
  saleProgress,
  validateSaleForm,
  saleOfferPayload,
} from './launchSale.js';
import { applyOffers } from './offerEngine.js';

const kase = (id, models, extra = {}) => ({
  id, name: id, category: 'Mobile Cases', compatible_models: models, selling_price: 499, available_stock: 5, ...extra,
});
const acc = (id, extra = {}) => ({ id, name: id, category: 'Accessories', compatible_models: ['Universal'], selling_price: 299, available_stock: 5, ...extra });

test('only the whole search opens the sale', () => {
  assert.equal(isSaleWord('2027', '2027'), true);
  assert.equal(isSaleWord('  2027 ', '2027'), true);
  assert.equal(isSaleWord('Launch', 'launch'), true);
  assert.equal(isSaleWord('2027 case', '2027'), false);
  assert.equal(isSaleWord('202', '2027'), false);
  assert.equal(isSaleWord('2027', ''), false);
});

test('real models drop Universal, blanks and repeats', () => {
  assert.deepEqual(realModels({ compatible_models: ['iPhone 16', 'Universal', '', 'iPhone 16', 'iPhone 17'] }), ['iPhone 16', 'iPhone 17']);
  assert.deepEqual(realModels({}), []);
});

test('cards: one per phone for cases, round-robin, accessory after every 5, sold out last, only picked products', () => {
  const products = [
    kase('a', ['P1', 'P2', 'P3']),
    kase('b', ['P1', 'P2', 'P3']),
    kase('gone', ['P1'], { available_stock: 0 }),
    kase('notpicked', ['P1']),
    kase('combo', ['P1'], { is_combo: true }),
    kase('hidden', ['P1'], { online_visible: false }),
    acc('x'),
    acc('y'),
  ];
  const cards = buildSaleCards(products, ['a', 'b', 'gone', 'combo', 'hidden', 'x', 'y']);
  assert.deepEqual(cards.map((c) => c.key), ['a|P1', 'b|P1', 'a|P2', 'b|P2', 'a|P3', 'x', 'b|P3', 'y', 'gone|P1']);
  assert.equal(cards.at(-1).soldOut, true);
  assert.deepEqual(salePhones(cards), ['P1', 'P2', 'P3']);
});

test('chips filter cases by phone and keep accessories made for that phone', () => {
  const glass = { id: 'g', name: 'g', category: 'Screen Guards', compatible_models: ['P2'], available_stock: 4 };
  const cards = buildSaleCards([kase('a', ['P1', 'P2']), acc('x'), glass], ['a', 'x', 'g']);
  assert.deepEqual(filterSaleCards(cards, 'P2').map((c) => c.key), ['a|P2', 'g']);
  assert.deepEqual(filterSaleCards(cards, 'accessories').map((c) => c.key), ['x', 'g']);
  assert.equal(filterSaleCards(cards, 'all').length, 4);
});

test('stock is shared across a product\'s phone cards', () => {
  const p = kase('a', ['P1', 'P2'], { available_stock: 4 });
  const bag = [
    { id: 'a_P1_', productId: 'a', selected_model: 'P1', quantity: 2 },
    { id: 'a_P2_', productId: 'a', selected_model: 'P2', quantity: 1 },
    { id: 'z', productId: 'z', quantity: 9 },
  ];
  assert.equal(unitsInBag(bag, 'a'), 3);
  assert.equal(stockLeft(p, bag), 1);
  assert.equal(stockLeft(p, bag, 2), 3);
  assert.equal(linesForCard(bag, 'a', 'P2').length, 1);
  assert.deepEqual(stockLabel(1, 3), { text: 'Only 1 left', tone: 'low' });
  assert.deepEqual(stockLabel(0, 4), { text: 'All in your bag', tone: 'muted' });
  assert.deepEqual(stockLabel(0, 0), { text: 'Sold out', tone: 'muted' });
  assert.deepEqual(stockLabel(27, 0), { text: '27 in stock', tone: 'ok' });
});

test('set progress and tray', () => {
  assert.deepEqual(saleProgress([], 3), { count: 0, sets: 0, tray: [], needed: 3, complete: false });
  const p2 = saleProgress(['a', 'b'], 3);
  assert.equal(p2.needed, 1);
  assert.deepEqual(p2.tray, ['a', 'b']);
  const p3 = saleProgress(['a', 'b', 'c'], 3);
  assert.equal(p3.complete, true);
  assert.deepEqual(p3.tray, ['a', 'b', 'c']);
  const p4 = saleProgress(['a', 'b', 'c', 'd'], 3);
  assert.deepEqual(p4.tray, ['d']);
  assert.equal(p4.needed, 2);
  assert.equal(p4.sets, 1);
});

test('admin form checks', () => {
  const ok = { title: 'Launch sale', searchWord: '2027', qty: 3, price: 999, startsAt: '2027-01-01T00:00', endsAt: '2027-01-07T23:59', productIds: ['a'] };
  assert.deepEqual(validateSaleForm(ok), {});
  const bad = validateSaleForm({ ...ok, title: '', searchWord: 'two words', qty: 1, price: 0, endsAt: '2026-12-01T00:00', productIds: [] });
  assert.deepEqual(Object.keys(bad).sort(), ['endsAt', 'price', 'productIds', 'qty', 'searchWord', 'title']);
});

test('the saved offer prices any 3 for 999 through the shared engine', () => {
  const payload = saleOfferPayload({ title: 'Launch sale', qty: 3, price: 999, productIds: ['a', 'b', 'a'], isEnabled: true });
  assert.deepEqual(payload.product_ids, ['a', 'b']);
  assert.equal(payload.badge_text, '3 for ₹999');
  assert.equal(payload.allow_coupons, false);
  const offer = { id: 'sale', ...payload };
  const line = (key, productId, unitPrice, quantity) => ({ key, productId, unitPrice, quantity });
  // Paper case 599 + Tan 499 + Fire 249 = 1347 -> 999
  let r = applyOffers([line('1', 'a', 599, 1), line('2', 'b', 499, 1), line('3', 'c', 249, 1)], [{ ...offer, product_ids: ['a', 'b', 'c'] }]);
  assert.equal(r.discount, 348);
  // 3 x Fire 249 = 747 is already under 999: normal price
  r = applyOffers([line('3', 'c', 249, 3)], [{ ...offer, product_ids: ['c'] }]);
  assert.equal(r.discount, 0);
  // Not a picked product: full price
  r = applyOffers([line('9', 'z', 599, 3)], [offer]);
  assert.equal(r.discount, 0);
});
