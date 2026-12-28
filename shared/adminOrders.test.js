import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adminOrdersToCsv,
  canRefundOrder,
  countOrdersByGroup,
  dateRangeBounds,
  orderSteps,
  paidRevenue,
} from './adminOrders.js';

const order = (order_status, payment_status = 'PAID', extra = {}) => ({ order_status, payment_status, total: 100, ...extra });

test('counts use the same groups as the POS', () => {
  const counts = countOrdersByGroup([
    order('PENDING', 'PENDING'),
    order('CONFIRMED'),
    order('PROCESSING'),
    order('READY_FOR_PICKUP'),
    order('CANCELLED', 'REFUNDED'),
    order('RETURNED'),
  ]);
  assert.deepEqual(counts, {
    ALL: 6, NEW: 2, PROCESSING: 1, READY_TO_SHIP: 1, SHIPPED: 0, DELIVERED: 0, CANCELLED: 1, REFUNDED: 2,
  });
});

test('revenue counts only paid orders that still stand', () => {
  assert.equal(
    paidRevenue([order('CONFIRMED'), order('PENDING', 'PENDING'), order('CANCELLED'), order('RETURNED'), order('CANCELLED', 'REFUNDED')]),
    100
  );
});

test('refund is offered only for paid cancelled or returned orders without a live refund', () => {
  assert.equal(canRefundOrder(order('CANCELLED')), true);
  assert.equal(canRefundOrder(order('RETURNED', 'PAID', { refund_status: 'FAILED' })), true);
  assert.equal(canRefundOrder(order('CANCELLED', 'PAID', { refund_status: 'PENDING' })), false);
  assert.equal(canRefundOrder(order('CANCELLED', 'REFUNDED', { refund_status: 'PROCESSED' })), false);
  assert.equal(canRefundOrder(order('CONFIRMED')), false);
});

test('date presets give local days, with weeks from Monday', () => {
  const sunday = new Date(2027, 0, 3, 0, 30);
  assert.deepEqual(dateRangeBounds('today', sunday), { from: '2027-01-03', to: '2027-01-03' });
  assert.deepEqual(dateRangeBounds('week', sunday), { from: '2026-12-28', to: '2027-01-03' });
  assert.deepEqual(dateRangeBounds('month', sunday), { from: '2027-01-01', to: '2027-01-03' });
  assert.deepEqual(dateRangeBounds('all', sunday), { from: '', to: '' });
});

test('steps follow the order status', () => {
  const done = (o) => orderSteps(o).filter((s) => s.done).map((s) => s.name);
  assert.deepEqual(done(order('PENDING', 'PENDING')), ['Placed']);
  assert.deepEqual(done(order('SHIPPED')), ['Placed', 'Paid', 'Packed', 'Shipped']);
  assert.deepEqual(orderSteps(order('CANCELLED')).map((s) => s.name), ['Placed', 'Cancelled']);
});

test('csv quotes values and blocks formulas', () => {
  const csv = adminOrdersToCsv([order('CONFIRMED', 'PAID', { contact: { name: '=HYPERLINK("x")' } })]);
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
});
