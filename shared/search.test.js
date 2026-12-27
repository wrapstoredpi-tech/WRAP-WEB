import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchProducts } from './search.js';

const product = (id, name, extra = {}) => ({ id, name, category: 'Mobile Cases', subcategory: 'Iphone', ...extra });
const accessory = (id, name, subcategory, extra = {}) => ({ id, name, category: 'Accessories', subcategory, ...extra });

const catalogue = [
  product('tan', 'Tan Case', { compatible_models: ['iPhone 17', 'iPhone 16 Pro'], color_variants: ['Black', 'Tan'] }),
  product('fire', 'Fire Case', { compatible_models: ['iPhone 17 Pro'], color_variants: ['Red'], collection: 'Fire Case' }),
  product('clear', 'Antiyellow Magsafe case', { compatible_models: ['iPhone 16e'], collection: 'Anti - Yellow' }),
  product('sam', 'Slim Carbon Fiber Case', { subcategory: 'Samsung', compatible_models: ['Samsung Galaxy S25 Ultra'] }),
  accessory('glass', 'Lito 300c Super Large ARC', 'Tempered Glass', { compatible_models: ['iPhone 17', 'iPhone 15'] }),
  accessory('bank', 'LITO LP08 10000mah Portable', 'Power Bank'),
  accessory('cable', 'LITO USB-C to C Cable with Fast Charging Cable', 'Cables'),
  accessory('pods', 'Air Pods Case', 'Airpods Cases'),
];

const cases = [
  ['iphone 17 case', ['tan', 'fire']],
  ['iphone17', ['tan', 'fire', 'glass']],
  ['iPhone 17 Pro', ['fire']],
  ['iphone 16', ['tan']],
  ['black', ['tan']],
  ['black iphone 17 cover', ['tan']],
  ['samsung case', ['sam']],
  ['s25 ultra', ['sam']],
  ['powerbank', ['bank']],
  ['power bank', ['bank']],
  ['10000 mah', ['bank']],
  ['iphone 17 tempered glass', ['glass']],
  ['screen guard', ['glass']],
  ['screen protectors for iphone 15', ['glass']],
  ['tempered', ['glass']],
  ['charger', ['cable']],
  ['iphone 17 charger', ['cable']],
  ['airpods', ['pods']],
  ['airpod case', ['pods']],
  ['anti yellow', ['clear']],
  ['anti-yellow case', ['clear']],
  ['transparent case', ['clear']],
  ['samsng', ['sam']],
  ['smasung case', ['sam']],
  ['laptop bag', []],
  ['   ', []],
];

for (const [query, expected] of cases) {
  test(`search: "${query}"`, () => {
    assert.deepEqual(searchProducts(catalogue, query).map((p) => p.id), expected);
  });
}

test('search copes with half-filled products', () => {
  assert.deepEqual(searchProducts([{}, { name: null, color_variants: null }], 'case'), []);
  assert.deepEqual(searchProducts(undefined, 'case'), []);
});
