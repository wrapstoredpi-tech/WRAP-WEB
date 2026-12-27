import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  holdOrderStock,
  cancelAndRefundOutOfStockOrder,
  isOutOfStockFinalizeError,
  outOfStockCustomerMessage,
  unfulfillableReason,
} from './stockHolds.js';
import { finalizePaidOrder } from './orders.js';

const MISSING = { code: 'PGRST202', message: 'Could not find the function public.x in the schema cache' };

/** rpc stand-in: answers[name] is a value or a function(args) returning { data, error }. */
function fakeDb(answers = {}, orders = []) {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push({ name, args });
    const a = answers[name];
    if (a === undefined) return { data: null, error: MISSING };
    return typeof a === 'function' ? a(args) : a;
  };
  const from = () => {
    let rows = [...orders];
    const q = {
      select() { return q; },
      eq(col, val) { rows = rows.filter((r) => r[col] === val); return q; },
      maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
      single() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
    };
    return q;
  };
  return { rpc, from, calls };
}

const ORDER = {
  id: 'o-1',
  order_number: 'WS-ONL-000123',
  order_status: 'PENDING',
  payment_status: 'PENDING',
  razorpay_order_id: 'order_ABC',
  grand_total: 1299,
  online_order_items: [],
};

test('hold: success and extension', async () => {
  const db = fakeDb({ hold_online_order_stock: { data: { success: true, extended: true }, error: null } });
  const r = await holdOrderStock('o-1', { db });
  assert.equal(r.held, true);
  assert.equal(r.extended, true);
  assert.deepEqual(db.calls[0].args, { p_order_id: 'o-1', p_minutes: 15 });
});

test('hold: someone else holds the last piece -> 409 with a clear message', async () => {
  const db = fakeDb({
    hold_online_order_stock: {
      data: { success: false, error: 'not_enough_free_stock', product_name: 'Clear Case', available: 0, requested: 1 },
      error: null,
    },
  });
  await assert.rejects(holdOrderStock('o-1', { db }), (err) => {
    assert.equal(err.statusCode, 409);
    assert.equal(err.code, 'HOLD_UNAVAILABLE');
    assert.match(err.message, /someone else is paying for the last "Clear Case"/);
    return true;
  });
});

test('hold: partial availability names the number left', async () => {
  const db = fakeDb({
    hold_online_order_stock: {
      data: { success: false, error: 'not_enough_free_stock', product_name: 'Strap', available: 2, requested: 3 },
      error: null,
    },
  });
  await assert.rejects(holdOrderStock('o-1', { db }), /Only 2 of "Strap"/);
});

test('hold: not installed or unexpected error never blocks checkout', async () => {
  assert.deepEqual(await holdOrderStock('o-1', { db: fakeDb() }), { held: false, skipped: 'not_installed' });
  const errDb = fakeDb({ hold_online_order_stock: { data: null, error: { code: '40001', message: 'serialization' } } });
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.equal((await holdOrderStock('o-1', { db: errDb })).skipped, 'error');
  } finally {
    console.error = origErr;
  }
});

test('out-of-stock detection matches the finalize message', () => {
  assert.ok(isOutOfStockFinalizeError({ message: 'Insufficient sellable stock for "X": requested 1, sellable 0' }));
  assert.ok(isOutOfStockFinalizeError('Combo inventory deduction failed for combo 1: Insufficient stock for component'));
  assert.ok(!isOutOfStockFinalizeError({ message: 'Order is already marked PAID with a different Razorpay Payment ID' }));
});

test('customer message never says "pending" (the checkout page would show a spinner)', () => {
  for (const refundStarted of [true, false]) {
    const m = outOfStockCustomerMessage({ orderNumber: 'WS-ONL-1', amount: 1299, refundStarted });
    assert.ok(!/pending|authori[sz]ed/i.test(m), m);
    assert.match(m, /₹1,299/);
  }
});

test('cancel + refund: cancels then refunds in full', async () => {
  const db = fakeDb({
    cancel_paid_order_out_of_stock: { data: { success: true, order_number: 'WS-ONL-000123', refund_status: 'NONE' }, error: null },
  });
  const refunds = [];
  const out = await cancelAndRefundOutOfStockOrder(
    { order: ORDER, razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X', paymentMethod: 'UPI' },
    { db, refundOrder: async (args) => { refunds.push(args); return { refundId: 'rfnd_1' }; } }
  );
  assert.equal(out.refundStarted, true);
  assert.equal(out.refundId, 'rfnd_1');
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].orderId, 'o-1');
  assert.equal(db.calls[0].args.p_razorpay_payment_id, 'pay_X');
});

test('cancel + refund: second arrival (webhook after verify) does not refund twice', async () => {
  const db = fakeDb({
    cancel_paid_order_out_of_stock: { data: { success: true, already_cancelled: true, refund_status: 'PENDING' }, error: null },
  });
  let refunded = 0;
  const out = await cancelAndRefundOutOfStockOrder(
    { order: ORDER, razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
    { db, refundOrder: async () => { refunded += 1; } }
  );
  assert.equal(refunded, 0);
  assert.equal(out.refundStarted, true);
});

test('cancel + refund: duplicate refund race counts as started', async () => {
  const db = fakeDb({ cancel_paid_order_out_of_stock: { data: { success: true, refund_status: 'NONE' }, error: null } });
  const out = await cancelAndRefundOutOfStockOrder(
    { order: ORDER, razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
    { db, refundOrder: async () => { const e = new Error('dup'); e.code = 'DUPLICATE_REFUND'; throw e; } }
  );
  assert.equal(out.refundStarted, true);
});

test('cancel + refund: Razorpay refund failure is reported, not thrown', async () => {
  const db = fakeDb({ cancel_paid_order_out_of_stock: { data: { success: true, refund_status: 'NONE' }, error: null } });
  const origErr = console.error;
  console.error = () => {};
  try {
    const out = await cancelAndRefundOutOfStockOrder(
      { order: ORDER, razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
      { db, refundOrder: async () => { throw new Error('gateway down'); } }
    );
    assert.equal(out.refundStarted, false);
    assert.match(out.refundError, /gateway down/);
  } finally {
    console.error = origErr;
  }
});

test('cancel + refund: not installed -> null (old behaviour)', async () => {
  const out = await cancelAndRefundOutOfStockOrder(
    { order: ORDER, razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
    { db: fakeDb(), refundOrder: async () => assert.fail('should not refund') }
  );
  assert.equal(out, null);
});

test('finalize: uses the hold-aware function when installed', async () => {
  const db = fakeDb(
    { finalize_online_order_payment_with_hold: { data: { success: true, already_processed: false }, error: null } },
    [ORDER]
  );
  const r = await finalizePaidOrder(
    { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X', paymentMethod: 'upi' },
    { db }
  );
  assert.equal(r.alreadyProcessed, false);
  assert.deepEqual(db.calls.map((c) => c.name), ['finalize_online_order_payment_with_hold']);
});

test('finalize: falls back to the old function before the migration', async () => {
  const db = fakeDb({ finalize_online_order_payment: { data: { success: true }, error: null } }, [ORDER]);
  await finalizePaidOrder({ orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' }, { db });
  assert.deepEqual(db.calls.map((c) => c.name), ['finalize_online_order_payment_with_hold', 'finalize_online_order_payment']);
});

test('finalize: stock gone after payment -> cancelled, refunded, customer told', async () => {
  const db = fakeDb(
    {
      finalize_online_order_payment_with_hold: {
        data: null,
        error: { code: 'P0001', message: 'Insufficient sellable stock for "Clear Case": requested 1, sellable 0' },
      },
      cancel_paid_order_out_of_stock: { data: { success: true, order_number: 'WS-ONL-000123', refund_status: 'NONE' }, error: null },
    },
    [ORDER]
  );
  const origWarn = console.warn;
  console.warn = () => {};
  let refunded = 0;
  try {
    await assert.rejects(
      finalizePaidOrder(
        { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
        { db, refundOrder: async () => { refunded += 1; return { refundId: 'rfnd_9' }; } }
      ),
      (err) => {
        assert.equal(err.code, 'OUT_OF_STOCK_REFUNDED');
        assert.equal(err.statusCode, 409);
        assert.match(err.message, /sold out while you were paying/);
        assert.match(err.message, /WS-ONL-000123/);
        assert.match(err.message, /refunded ₹1,299 in full/);
        return true;
      }
    );
  } finally {
    console.warn = origWarn;
  }
  assert.equal(refunded, 1);
});

test('finalize: stock gone and migration missing -> old 409 error, no refund attempt', async () => {
  const db = fakeDb(
    {
      finalize_online_order_payment: {
        data: null,
        error: { code: 'P0001', message: 'Insufficient sellable stock for "Clear Case"' },
      },
    },
    [ORDER]
  );
  const quiet = [console.warn, console.error];
  console.warn = () => {};
  console.error = () => {};
  try {
    await assert.rejects(
      finalizePaidOrder(
        { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
        { db, refundOrder: async () => assert.fail('no refund without the migration') }
      ),
      (err) => err.code === 'FINALIZATION_CONFLICT'
    );
  } finally {
    [console.warn, console.error] = quiet;
  }
});

test('unavailable detection: product hidden, paused or removed while paying', () => {
  const cases = [
    'Product "Clear Case" (abc) is inactive and cannot be fulfilled',
    'Product "Clear Case" (abc) is not enabled for online fulfillment',
    'Product "Clear Case" (abc) is not approved for online sale (approval_status=PENDING_APPROVAL)',
    'Combo inventory deduction failed for combo 1: Product "Strap" is inactive or unapproved',
    'Combo inventory deduction failed for combo 1: Product "Strap" is not visible for online sales',
    'Product 123 ("Clear Case") not found in inventory',
  ];
  for (const m of cases) assert.equal(unfulfillableReason(m), 'unavailable', m);
  assert.equal(unfulfillableReason('Insufficient sellable stock for "X"'), 'sold_out');
  assert.equal(unfulfillableReason('Order not found in database'), null);
  assert.equal(unfulfillableReason('Order is already marked PAID with a different Razorpay Payment ID'), null);
});

test('finalize: product hidden after payment -> cancelled, refunded, customer told', async () => {
  const db = fakeDb(
    {
      finalize_online_order_payment_with_hold: {
        data: null,
        error: { code: 'P0001', message: 'Product "Clear Case" (p1) is not approved for online sale (approval_status=PENDING_APPROVAL)' },
      },
      cancel_paid_order_out_of_stock: (args) => ({
        data: { success: true, order_number: 'WS-ONL-000123', refund_status: 'NONE', reason: args.p_reason },
        error: null,
      }),
    },
    [ORDER]
  );
  const origWarn = console.warn;
  console.warn = () => {};
  let refunded = 0;
  try {
    await assert.rejects(
      finalizePaidOrder(
        { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
        { db, refundOrder: async () => { refunded += 1; return { refundId: 'rfnd_2' }; } }
      ),
      (err) => {
        assert.equal(err.code, 'PAYMENT_REFUNDED');
        assert.match(err.message, /stopped being available while you were paying/);
        assert.match(err.message, /refunded ₹1,299 in full/);
        return true;
      }
    );
  } finally {
    console.warn = origWarn;
  }
  assert.equal(refunded, 1);
  const cancelCall = db.calls.find((c) => c.name === 'cancel_paid_order_out_of_stock');
  assert.match(cancelCall.args.p_reason, /became unavailable/);
});

test('finalize: payment lands on an order cancelled before payment -> recorded and refunded', async () => {
  const cancelled = { ...ORDER, order_status: 'CANCELLED', payment_status: 'PENDING', razorpay_payment_id: null };
  const db = fakeDb(
    { cancel_paid_order_out_of_stock: { data: { success: true, was_cancelled: true, order_number: 'WS-ONL-000123', refund_status: 'NONE' }, error: null } },
    [cancelled]
  );
  const origWarn = console.warn;
  console.warn = () => {};
  let refunded = 0;
  try {
    await assert.rejects(
      finalizePaidOrder(
        { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_LATE' },
        { db, refundOrder: async () => { refunded += 1; return { refundId: 'rfnd_3' }; } }
      ),
      (err) => {
        assert.equal(err.code, 'PAYMENT_REFUNDED');
        assert.match(err.message, /cancelled before your payment came through \(order WS-ONL-000123\)/);
        assert.match(err.message, /refunded ₹1,299/);
        return true;
      }
    );
  } finally {
    console.warn = origWarn;
  }
  assert.equal(refunded, 1);
  assert.deepEqual(db.calls.map((c) => c.name), ['cancel_paid_order_out_of_stock']);
  assert.match(db.calls[0].args.p_reason, /after the order was cancelled/);
});

test('finalize: second arrival after the refund started -> refund message, no new refund', async () => {
  const done = {
    ...ORDER,
    order_status: 'CANCELLED',
    payment_status: 'PAID',
    razorpay_payment_id: 'pay_X',
    refund_status: 'PENDING',
    cancelled_reason: 'Sold out while the customer was paying. Refunded in full automatically.',
  };
  const db = fakeDb({}, [done]);
  await assert.rejects(
    finalizePaidOrder(
      { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
      { db, refundOrder: async () => assert.fail('must not refund twice') }
    ),
    (err) => {
      assert.equal(err.code, 'OUT_OF_STOCK_REFUNDED');
      assert.match(err.message, /sold out while you were paying/);
      assert.match(err.message, /We have refunded/);
      return true;
    }
  );
  assert.equal(db.calls.length, 0);
});

test('finalize: shop cancelled a paid order, same payment arrives again -> no refund started', async () => {
  const shopCancelled = {
    ...ORDER, order_status: 'CANCELLED', payment_status: 'PAID', razorpay_payment_id: 'pay_X',
    refund_status: 'NONE', cancelled_reason: 'Customer asked to cancel',
  };
  await assert.rejects(
    finalizePaidOrder(
      { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_X' },
      { db: fakeDb({}, [shopCancelled]), refundOrder: async () => assert.fail('no refund') }
    ),
    (err) => err.code === 'PAYMENT_REFUNDED' && /within 24 hours/.test(err.message)
  );
});

test('finalize: returned order with a different payment is still refused', async () => {
  const returned = { ...ORDER, order_status: 'RETURNED', payment_status: 'PAID', razorpay_payment_id: 'pay_OLD' };
  await assert.rejects(
    finalizePaidOrder(
      { orderId: 'o-1', razorpayOrderId: 'order_ABC', razorpayPaymentId: 'pay_NEW' },
      { db: fakeDb({}, [returned]) }
    ),
    (err) => err.code === 'ORDER_CANCELLED_OR_RETURNED'
  );
});
