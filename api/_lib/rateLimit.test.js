import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRateLimit } from './rateLimit.js';
import { createOrderLookupHandler } from '../orders/lookup.js';
import { createUploadUrlHandler } from '../custom-case/upload-url.js';
import { createOrderHandler, HOLD_UNITS_PER_CALLER } from '../razorpay/create-order.js';
import { validateAndCalculateCart, MAX_CART_LINES } from './orders.js';

const reqFrom = (ip, body = {}) => ({ method: 'POST', headers: { 'x-forwarded-for': ip }, body });

function fakeRes() {
  return {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

/** Counts the way consume_rate_limit does. */
function countingDb(rows = {}) {
  const used = new Map();
  const calls = [];
  return {
    calls,
    async rpc(name, a) {
      calls.push({ name, ...a });
      const now = used.get(a.p_key) || 0;
      const allowed = now + a.p_cost <= a.p_limit;
      if (allowed) used.set(a.p_key, now + a.p_cost);
      return { data: { allowed, resets_at: new Date(Date.now() + 60000).toISOString() }, error: null };
    },
    from(table) {
      let list = [...(rows[table] || [])];
      const q = {
        select() { return q; },
        eq(c, v) { list = list.filter((r) => r[c] === v); return q; },
        order() { return Promise.resolve({ data: list, error: null }); },
        maybeSingle() { return Promise.resolve({ data: list[0] ?? null, error: null }); },
      };
      return q;
    },
  };
}

const ORDER = {
  id: '11111111-2222-4333-8444-555555555555',
  order_number: 'WS-ONL-000123',
  order_status: 'SHIPPED',
  payment_status: 'PAID',
  customer_name: 'Asha Kumar',
  customer_phone: '9876543210',
  customer_email: 'asha@example.com',
  shipping_address: '12 Lake Road, Chennai',
  shipping_state: 'Tamil Nadu',
  razorpay_payment_id: 'pay_TEST',
  grand_total: 499,
  online_order_items: [{ id: 'i1', product_name: 'Case', quantity: 1, unit_price: 499, custom_image_path: 'a/b.jpg' }],
};
const lookupDb = () => countingDb({ online_orders: [ORDER] });
const lookup = (db, extra = {}) => createOrderLookupHandler({ db, resolveUser: async () => null, ...extra });

test('limit: database count, hashed key, own count per name', async () => {
  const db = countingDb();
  const opts = { limit: 2, windowMs: 60000, db };
  assert.equal((await checkRateLimit(reqFrom('1.1.1.1'), { ...opts, name: 'a' })).isRateLimited, false);
  assert.equal((await checkRateLimit(reqFrom('1.1.1.1'), { ...opts, name: 'a' })).isRateLimited, false);
  assert.equal((await checkRateLimit(reqFrom('1.1.1.1'), { ...opts, name: 'a' })).isRateLimited, true);
  assert.equal((await checkRateLimit(reqFrom('1.1.1.1'), { ...opts, name: 'b' })).isRateLimited, false);
  assert.equal((await checkRateLimit(reqFrom('2.2.2.2'), { ...opts, name: 'a' })).isRateLimited, false);
  assert.ok(db.calls.every((c) => !c.p_key.includes('1.1.1.1')));
});

test('limit: still counts when the database function is missing or down', async () => {
  for (const db of [
    { rpc: async () => ({ data: null, error: { message: 'missing' } }) },
    { rpc: async () => { throw new Error('down'); } },
  ]) {
    const opts = { name: `mem-${Math.random()}`, limit: 1, windowMs: 60000, db };
    assert.equal((await checkRateLimit(reqFrom('3.3.3.3'), opts)).isRateLimited, false);
    assert.equal((await checkRateLimit(reqFrom('3.3.3.3'), opts)).isRateLimited, true);
  }
});

test('lookup: wrong phone and unknown order get the same answer', async () => {
  const h = lookup(lookupDb());
  const wrongPhone = fakeRes();
  const unknown = fakeRes();
  await h(reqFrom('1.1.1.1', { orderNumber: 'WS-ONL-000123', phone: '9000000000' }), wrongPhone);
  await h(reqFrom('1.1.1.1', { orderNumber: 'WS-ONL-999999', phone: '9000000000' }), unknown);
  assert.equal(wrongPhone.statusCode, 404);
  assert.deepEqual([wrongPhone.statusCode, wrongPhone.body], [unknown.statusCode, unknown.body]);
});

test('lookup by number: tracking details only', async () => {
  const res = fakeRes();
  await lookup(lookupDb())(reqFrom('1.1.1.1', { orderNumber: 'WS-ONL-000123', phone: '+91 98765 43210' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.order.order_status, 'SHIPPED');
  assert.equal(res.body.order.delivery.state, 'Tamil Nadu');
  const sent = JSON.stringify(res.body);
  for (const secret of ['Asha', 'asha@example.com', 'Lake Road', 'pay_TEST', ORDER.id, 'a/b.jpg', '9876543210']) {
    assert.ok(!sent.includes(secret), secret);
  }
});

test('lookup by order id with the phone, or by the owner: full order', async () => {
  const byId = fakeRes();
  await lookup(lookupDb())(reqFrom('1.1.1.1', { orderId: ORDER.id, phone: '9876543210' }), byId);
  assert.equal(byId.body.order.contact.email, 'asha@example.com');

  const owner = fakeRes();
  await lookup(lookupDb(), {
    resolveUser: async () => ({ id: 'u1', email: 'asha@example.com', email_confirmed_at: '2026-01-01' }),
  })(reqFrom('1.1.1.1', { orderNumber: 'WS-ONL-000123' }), owner);
  assert.equal(owner.body.order.delivery.address, '12 Lake Road, Chennai');
});

test('lookup: walking through order numbers stops, even from many addresses', async () => {
  const h = lookup(lookupDb());
  let answered = 0;
  for (let i = 0; i < 100; i++) {
    const res = fakeRes();
    await h(reqFrom(`10.0.0.${i}`, { orderNumber: `WS-ONL-0009${i}`, phone: '9876543210' }), res);
    if (res.statusCode !== 429) answered++;
    else assert.ok(Number(res.headers['Retry-After']) > 0);
  }
  assert.equal(answered, 20);
});

test('lookup: a 3 minute payment wait (every 5s, by id) is never limited', async () => {
  const h = lookup(lookupDb());
  for (let i = 0; i < 40; i++) {
    const res = fakeRes();
    await h(reqFrom('1.1.1.1', { orderId: ORDER.id, phone: '9876543210' }), res);
    assert.equal(res.statusCode, 200);
  }
});

test('cancel: unknown order and someone else’s order get the same answer', async () => {
  const h = lookup(lookupDb(), { resolveUser: async () => ({ id: 'u9', email: 'x@example.com' }) });
  const other = fakeRes();
  const unknown = fakeRes();
  await h(reqFrom('1.1.1.1', { action: 'cancel', orderId: ORDER.id }), other);
  await h(reqFrom('1.1.1.1', { action: 'cancel', orderNumber: 'WS-ONL-999999' }), unknown);
  assert.equal(other.statusCode, 403);
  assert.deepEqual([other.statusCode, other.body], [unknown.statusCode, unknown.body]);
});

test('uploads: refused files are not counted, links stop at the limit', async () => {
  const db = countingDb();
  db.storage = { from: () => ({ createSignedUploadUrl: async (path) => ({ data: { path, token: 't' }, error: null }) }) };
  const h = createUploadUrlHandler({ db });
  const codes = [];
  for (let i = 0; i < 30; i++) {
    const bad = fakeRes();
    await h(reqFrom('1.1.1.1', { contentType: 'text/html', size: 5 }), bad);
    assert.equal(bad.statusCode, 400);
    const res = fakeRes();
    await h(reqFrom('1.1.1.1', { contentType: 'image/png', size: 5 }), res);
    codes.push(res.statusCode);
  }
  assert.equal(codes.filter((c) => c === 200).length, 20);
});

const checkoutBody = (phone, quantity) => ({
  contact: { name: 'Asha', phone, email: 'a@example.com' },
  delivery: { address: '1 Road', city: 'Chennai', pincode: '600001', state: 'Tamil Nadu' },
  items: [{ productId: 'p1', quantity }],
});

/** Enough of a database for a whole create-order call. */
function checkoutDb() {
  const db = countingDb();
  let n = 0;
  let last = null;
  db.from = (table) => {
    let inserted = null;
    const answer = () => {
      if (inserted) return { ...inserted, id: `o-${++n}`, order_number: `WS-ONL-${n}` };
      if (table === 'products') {
        return [{ id: 'p1', name: 'Case', selling_price: 100, current_stock: 500, is_active: true, online_visible: true, approval_status: 'APPROVED' }];
      }
      return [];
    };
    const q = new Proxy({}, {
      get(_, key) {
        if (key === 'then') return (ok, no) => Promise.resolve({ data: answer(), error: null }).then(ok, no);
        if (key === 'insert') return (row) => { inserted = Array.isArray(row) ? { rows: row } : row; return q; };
        if (key === 'single' || key === 'maybeSingle') {
          return async () => {
            if (inserted) last = answer();
            return { data: table === 'online_orders' ? last : null, error: null };
          };
        }
        return () => q;
      },
    });
    return q;
  };
  return db;
}

test('checkout: refused before any work once over the limit', async () => {
  const res = fakeRes();
  await createOrderHandler({
    db: {},
    rateLimiter: async () => ({ isRateLimited: true, resetTime: Date.now() + 5000 }),
  })(reqFrom('1.1.1.1', checkoutBody('9876543210', 1)), res);
  assert.equal(res.statusCode, 429);
});

test('checkout: one caller can hold 40 units; later orders still go through without a hold', async () => {
  const held = [];
  const h = createOrderHandler({
    db: checkoutDb(),
    createRzpOrder: async ({ amountInPaise }) => ({ id: 'order_T', amount: amountInPaise }),
    getRzpKeys: () => ({ keyId: 'rzp_test_x' }),
    holdStock: async (id) => { held.push(id); return { held: true, expiresAt: 'soon' }; },
  });
  const results = [];
  for (let i = 0; i < 4; i++) {
    const res = fakeRes();
    await h(reqFrom('1.1.1.1', checkoutBody(`987654321${i}`, 15)), res);
    results.push(res);
  }
  assert.deepEqual(results.map((r) => r.statusCode), [200, 200, 200, 200], results[0].body?.error);
  assert.equal(held.length, 2);
  assert.equal(results[0].body.heldItems.length, 1);
  assert.deepEqual(results[3].body.heldItems, []);

  const other = fakeRes();
  await h(reqFrom('2.2.2.2', checkoutBody('9876543219', 1)), other);
  assert.equal(held.length, 3);
  assert.equal(HOLD_UNITS_PER_CALLER, 40);
});

test('cart: too many lines is refused before any query', async () => {
  const items = Array.from({ length: MAX_CART_LINES + 1 }, () => ({ productId: 'p1', quantity: 1 }));
  await assert.rejects(validateAndCalculateCart(items, 'Tamil Nadu', { db: {} }), { code: 'TOO_MANY_ITEMS' });
});
