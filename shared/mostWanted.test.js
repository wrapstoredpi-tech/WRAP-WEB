import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseItems, resolvePicks, isSoldOut, standHeightCm, findProductMask } from './mostWanted.js';

const product = (id, extra = {}) => ({ id, name: id, image_url: `${id}.jpg`, category: 'Mobile Cases', available_stock: 3, ...extra });

test('picks keep their order and drop duplicates, hidden and deleted products', () => {
  const items = [{ product_id: 'b' }, { product_id: 'gone' }, { product_id: 'a' }, { product_id: 'b' }, null, {}];
  assert.deepEqual(resolvePicks(items, [product('a'), product('b')]).map((p) => p.product.id), ['b', 'a']);
  assert.deepEqual(resolvePicks(null, [product('a')]), []);
  assert.equal(normaliseItems(Array.from({ length: 60 }, (_, i) => ({ product_id: `p${i}` }))).length, 40);
});

test('a cut-out is only used while the product photo is unchanged', () => {
  const items = [{ product_id: 'a', photo_url: 'a.jpg', cutout_url: 'a.webp' }];
  assert.equal(resolvePicks(items, [product('a')])[0].cutoutUrl, 'a.webp');
  assert.equal(resolvePicks(items, [product('a', { image_url: 'new.jpg' })])[0].cutoutUrl, null);
});

test('sold out and height helpers', () => {
  assert.equal(isSoldOut(product('a')), false);
  assert.equal(isSoldOut(product('a', { available_stock: 0 })), true);
  assert.equal(isSoldOut(product('a', { stock_status: 'OUT_OF_STOCK' })), true);
  assert.equal(standHeightCm(product('a', { compatible_models: ['iPhone 17 Pro', 'iPhone 17 Pro Max'] })), 16.9);
  assert.equal(standHeightCm(product('a', { compatible_models: ['iPhone 17'] })), 15.6);
  assert.equal(standHeightCm(product('a', { category: 'Accessories' })), 11);
});

const W = 200, H = 200;
const paint = (fn) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set([...fn(x, y), 255], (y * W + x) * 4);
  return px;
};
const inCase = (x, y) => x >= 65 && x < 135 && y >= 30 && y < 170;

test('cuts a product out of a plain backdrop, keeping light areas inside it', () => {
  // the light patch inside the case is the same colour as the backdrop
  const r = findProductMask(paint((x, y) => (inCase(x, y) ? (x > 90 && x < 110 && y > 60 && y < 90 ? [242, 242, 240] : [180, 40, 30]) : [242, 242, 240])), W, H);
  assert.equal(r.ok, true);
  assert.ok(Math.abs(r.box.width - 70) <= 4 && Math.abs(r.box.height - 140) <= 4);
  assert.equal(r.alpha[75 * W + 100], 255);
  assert.equal(r.alpha[5 * W + 5], 0);
});

test('a thin strip of backdrop next to the photo edge is not kept', () => {
  const tall = (x, y) => (x >= 60 && x < 140 && y >= 2 && y < 198 ? [20, 20, 20] : [242, 242, 240]);
  const r = findProductMask(paint(tall), W, H);
  assert.equal(r.ok, true);
  assert.equal(r.alpha[0 * W + 100], 0);
  assert.equal(r.alpha[199 * W + 100], 0);
});

test('refuses busy backgrounds and photos with several items', () => {
  assert.equal(findProductMask(paint((x, y) => [(x * 37) % 255, (y * 53) % 255, 90]), W, H).ok, false);
  const two = (x, y) => (y > 40 && y < 160 && ((x > 20 && x < 80) || (x > 110 && x < 170)) ? [20, 20, 20] : [242, 242, 240]);
  assert.equal(findProductMask(paint(two), W, H).ok, false);
});
