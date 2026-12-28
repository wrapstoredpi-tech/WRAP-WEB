/**
 * shared/adminOrders.js
 * ─────────────────────
 * Pure rules behind the admin Orders tab. Status groups match the POS Online Orders page.
 */

export const STATUS_TABS = [
  { key: 'ALL', label: 'All Orders' },
  { key: 'NEW', label: 'New' },
  { key: 'PROCESSING', label: 'Processing' },
  { key: 'READY_TO_SHIP', label: 'Ready to Ship' },
  { key: 'SHIPPED', label: 'Shipped' },
  { key: 'DELIVERED', label: 'Delivered' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'REFUNDED', label: 'Refunded' },
];

const GROUP_STATUSES = {
  NEW: ['PENDING', 'CONFIRMED'],
  PROCESSING: ['PROCESSING'],
  READY_TO_SHIP: ['PACKED', 'READY_FOR_PICKUP'],
  SHIPPED: ['SHIPPED'],
  DELIVERED: ['DELIVERED'],
  CANCELLED: ['CANCELLED'],
};

const upper = (value, fallback) => String(value || fallback).toUpperCase();
const statusOf = (o) => upper(o.order_status || o.status, 'PENDING');
const paymentOf = (o) => upper(o.payment_status, 'PENDING');

/** A cancelled and refunded order is in both groups, as in the POS. */
export function orderInGroup(order, group) {
  if (group === 'ALL') return true;
  if (group === 'REFUNDED') return statusOf(order) === 'RETURNED' || paymentOf(order) === 'REFUNDED';
  return (GROUP_STATUSES[group] || []).includes(statusOf(order));
}

export function countOrdersByGroup(orders) {
  return Object.fromEntries(STATUS_TABS.map(({ key }) => [key, orders.filter((o) => orderInGroup(o, key)).length]));
}

export function paidRevenue(orders) {
  return orders
    .filter((o) => paymentOf(o) === 'PAID' && !['CANCELLED', 'RETURNED'].includes(statusOf(o)))
    .reduce((sum, o) => sum + Number(o.total || 0), 0);
}

export function canRefundOrder(order) {
  return (
    ['CANCELLED', 'RETURNED'].includes(statusOf(order)) &&
    paymentOf(order) === 'PAID' &&
    ['NONE', 'FAILED'].includes(upper(order.refund_status, 'NONE'))
  );
}

const localDate = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');

/** First and last day (YYYY-MM-DD, local time) of a preset. Weeks start on Monday. */
export function dateRangeBounds(range, now = new Date()) {
  const day = (offset) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  if (range === 'today') return { from: day(0), to: day(0) };
  if (range === 'yesterday') return { from: day(-1), to: day(-1) };
  if (range === 'week') return { from: day(-((now.getDay() + 6) % 7)), to: day(0) };
  if (range === 'month') return { from: day(1 - now.getDate()), to: day(0) };
  return { from: '', to: '' };
}

/** Steps shown at the top of the order details. */
export function orderSteps(order) {
  const status = statusOf(order);
  const placed = { name: 'Placed', done: true, at: order.createdAt };
  if (status === 'CANCELLED') {
    return [
      placed,
      { name: 'Cancelled', bad: true, at: order.cancelled_at },
      ...(paymentOf(order) === 'REFUNDED' ? [{ name: 'Refunded', done: true, at: order.refund_processed_at }] : []),
    ];
  }
  if (status === 'RETURNED') {
    return [placed, { name: 'Delivered', done: true, at: order.delivered_at }, { name: 'Returned', bad: true }];
  }
  const reached = { PACKED: 1, READY_FOR_PICKUP: 1, SHIPPED: 2, DELIVERED: 3 }[status] || 0;
  const step = (name, done, at) => ({ name, done, at: done ? at : null });
  return [
    placed,
    step('Paid', paymentOf(order) === 'PAID', order.payment_verified_at),
    step('Packed', reached >= 1, order.packed_at),
    step('Shipped', reached >= 2, order.shipped_at),
    step('Delivered', reached >= 3, order.delivered_at),
  ];
}

// Quotes every value, and stops text such as "=1+1" from running as a formula in Excel
const csvCell = (value) => {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function adminOrdersToCsv(orders) {
  const rows = orders.map((o) => [
    o.order_number || o.orderId,
    o.createdAt ? new Date(o.createdAt).toLocaleString('en-IN') : '',
    o.contact?.name,
    o.contact?.phone,
    o.contact?.email,
    (o.items || []).map((i) => `${i.quantity}x ${i.name}${i.selected_model ? ` (${i.selected_model})` : ''}`).join('; '),
    o.subtotal,
    o.discount_amount,
    o.shippingFee,
    o.total,
    paymentOf(o),
    upper(o.refund_status, 'NONE'),
    statusOf(o),
    o.courier_name,
    o.tracking_number,
    o.shipping_address,
  ]);
  const head = [
    'Order', 'Date', 'Customer', 'Phone', 'Email', 'Items', 'Subtotal', 'Discount', 'Shipping', 'Total',
    'Payment', 'Refund', 'Status', 'Courier', 'Tracking number', 'Address',
  ];
  // The mark at the start makes Excel read ₹ and Indian names correctly
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}
