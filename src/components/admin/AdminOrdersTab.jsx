import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Search,
  Check,
  Clock,
  Truck,
  Package,
  Box,
  X,
  Copy,
  Download,
  MoreHorizontal,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { formatINR } from '../../lib/currency';
import {
  filterAdminOrders,
  getAllowedNextFulfillmentStatus,
  canCancelOrderInAdmin,
} from '../../lib/checkout';
import {
  STATUS_TABS,
  adminOrdersToCsv,
  canRefundOrder,
  countOrdersByGroup,
  dateRangeBounds,
  orderInGroup,
  orderSteps,
  paidRevenue,
} from '../../../shared/adminOrders.js';
import { CompactComboComponentList } from '../cart/OrderItemsList';
import './AdminOrdersTab.css';

const STATUS_BADGES = {
  PENDING: ['New', '#eff6ff', '#1d4ed8', Clock],
  CONFIRMED: ['New', '#eff6ff', '#1d4ed8', Clock],
  PROCESSING: ['Processing', '#fff7ed', '#c2410c', Package],
  PACKED: ['Ready to Ship', '#f3e8ff', '#7e22ce', Box],
  READY_FOR_PICKUP: ['Ready to Ship', '#f3e8ff', '#7e22ce', Box],
  SHIPPED: ['Shipped', '#e0f2fe', '#0369a1', Truck],
  DELIVERED: ['Delivered', '#dcfce7', '#15803d', Check],
  CANCELLED: ['Cancelled', '#fef2f2', '#b91c1c', X],
  RETURNED: ['Returned', '#fdf2f8', '#9d174d', RotateCcw],
};

const NEXT_STEP_LABELS = {
  PACKED: 'Mark as packed',
  SHIPPED: 'Mark as shipped',
  DELIVERED: 'Mark as delivered',
};

const CANCEL_REASONS = [
  'Customer requested cancellation',
  'Product out of stock / defect',
  'Incorrect shipping address',
  'Customer unreachable by phone',
  'Duplicate order',
];

// Width from which list and details fit next to each other (same value in AdminOrdersTab.css)
const SIDE_BY_SIDE_WIDTH = 1100;

const money = (v) => formatINR(v || 0, { decimals: 2 });
const statusOf = (o) => String(o?.order_status || o?.status || 'PENDING').toUpperCase();
const paymentOf = (o) => String(o?.payment_status || 'PENDING').toUpperCase();
const refundOf = (o) => String(o?.refund_status || 'NONE').toUpperCase();
const numberOf = (o) => o.order_number || o.orderId;
const keyOf = (o) => o.id || o.orderId;
const nextOf = (o) => getAllowedNextFulfillmentStatus(statusOf(o), paymentOf(o));

const formatDate = (value, withTime = true) =>
  value
    ? new Date(value).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: true } : {}),
      })
    : '';

function StatusBadge({ status }) {
  const [label, background, color, Icon] = STATUS_BADGES[status] || [status, '#f3f4f6', '#4b5563', Clock];
  return (
    <span className="oo-status" style={{ background, color }}>
      <Icon size={12} strokeWidth={2.5} /> {label}
    </span>
  );
}

// Payment status under the amount. An unfinished refund matters more than "Paid".
function PaymentText({ order }) {
  const payment = paymentOf(order);
  const refund = refundOf(order);
  let label = payment.charAt(0) + payment.slice(1).toLowerCase();
  let color = { PAID: '#15803d', REFUNDED: '#9d174d', FAILED: '#b91c1c' }[payment] || '#b45309';
  if (payment !== 'REFUNDED' && refund === 'FAILED') [label, color] = ['Refund failed', '#b91c1c'];
  else if (payment !== 'REFUNDED' && refund === 'PENDING') [label, color] = ['Refund pending', '#b45309'];
  return (
    <span className="oo-pay" style={{ color }}>
      <i /> {label}
    </span>
  );
}

function ItemThumb({ item, imageFor }) {
  const src = item.custom_image_path ? item.custom_image_url : imageFor(item);
  return (
    <span className={`oo-thumb ${item.custom_image_path ? 'is-custom' : ''}`} title={item.name}>
      {src ? <img src={src} alt={item.name} loading="lazy" /> : <Package size={15} />}
    </span>
  );
}

function deliveryLine(order) {
  if (typeof order.shipping_address === 'string' && order.shipping_address) return order.shipping_address;
  const d = order.delivery;
  if (typeof d === 'string') return d;
  return [d?.address, d?.city, d?.state, d?.pincode].filter(Boolean).join(', ') || 'No address';
}

// Same shape as the POS modals: title and close button, body, buttons in a footer
function Dialog({ title, danger = false, onClose, footer, children }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    ref.current?.querySelector('.oo-modal-body :is(input, select)')?.focus();
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="oo-veil is-dark" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="oo-modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2 className={danger ? 'is-danger' : ''}>{title}</h2>
          <button type="button" className="oo-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <div className="oo-modal-body">{children}</div>
        <footer>{footer}</footer>
      </div>
    </div>
  );
}

function Field({ label, required = false, children }) {
  return (
    <label className="oo-field">
      <span>
        {label}
        {required && <i aria-hidden="true">*</i>}
      </span>
      {children}
    </label>
  );
}

// Same couriers as the POS ship dialog. A courier saved earlier under another name stays selectable.
const COURIERS = ['Delhivery', 'BlueDart', 'DTDC', 'Shadowfax', 'XpressBees', 'India Post', 'Ekart', 'ST Courier', 'Other'];

function CourierSelect({ value, onChange }) {
  const options = value && !COURIERS.includes(value) ? [value, ...COURIERS] : COURIERS;
  return (
    <select className="oo-input" value={value || COURIERS[0]} onChange={(e) => onChange(e.target.value)}>
      {options.map((c) => <option key={c}>{c}</option>)}
    </select>
  );
}

const trackingOf = (order) => ({
  courierName: order?.courier_name || order?.courier_partner || COURIERS[0],
  trackingNumber: order?.tracking_number || '',
  trackingUrl: order?.tracking_url || '',
});

export function AdminOrdersTab({
  orders = [],
  products = [],
  loading = false,
  error = '',
  onUpdateOrderStatus,
  onUpdateOrderTracking,
  onCancelOrder,
  onInitiateRefund,
  selectedOrder,
  onSelectOrder,
}) {
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [dateRange, setDateRange] = useState('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null); // { type: 'ship' | 'cancel' | 'refund', order }
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { key, bad, text }
  const [note, setNote] = useState('');
  const [reason, setReason] = useState(CANCEL_REASONS[0]);
  const [otherReason, setOtherReason] = useState('');
  const [tracking, setTracking] = useState(trackingOf(null));
  const [editingTracking, setEditingTracking] = useState(false);

  const splitRef = useRef(null);
  const autoSelected = useRef(false);
  const selectedKey = selectedOrder ? keyOf(selectedOrder) : null;

  // Open the newest order on arrival, but only when the details fit next to the list
  useEffect(() => {
    if (autoSelected.current || orders.length === 0) return;
    autoSelected.current = true;
    if (!selectedOrder && (splitRef.current?.clientWidth || 0) >= SIDE_BY_SIDE_WIDTH) onSelectOrder(orders[0]);
  }, [orders, selectedOrder, onSelectOrder]);

  useEffect(() => {
    setNote('');
    setEditingTracking(false);
  }, [selectedKey]);

  const { from, to } = dateRange === 'custom' ? { from: customFrom, to: customTo } : dateRangeBounds(dateRange);

  // Counts follow the dates, like in the POS. Search and payment only narrow the list.
  const datedOrders = useMemo(() => filterAdminOrders(orders, { dateFrom: from, dateTo: to }), [orders, from, to]);
  const counts = useMemo(() => countOrdersByGroup(datedOrders), [datedOrders]);
  const filteredOrders = useMemo(
    () => filterAdminOrders(datedOrders, { search, paymentStatus: paymentFilter }).filter((o) => orderInGroup(o, group)),
    [datedOrders, search, paymentFilter, group]
  );

  useEffect(() => setPage(1), [search, group, paymentFilter, dateRange, customFrom, customTo, pageSize]);
  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const pageOrders = filteredOrders.slice(pageStart, pageStart + pageSize);

  const imageFor = useMemo(() => {
    const images = new Map();
    for (const p of products) {
      const src = p.images?.[0] || p.image;
      if (!src) continue;
      for (const key of [p.id, p.product_id]) if (key && !images.has(key)) images.set(key, src);
    }
    return (item) =>
      images.get(item.product_id) ||
      images.get(item.combo_id) ||
      images.get(item.product_id_code) ||
      (item.combo_components || []).map((c) => images.get(c.product_id)).find(Boolean) ||
      null;
  }, [products]);

  // Runs a server action and shows its result on that order's panel
  const run = async (order, action) => {
    const key = keyOf(order);
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ key, ...(await action(key)) });
    } catch (err) {
      setMessage({ key, bad: true, text: err.message || 'Something went wrong. Please try again.' });
    } finally {
      setBusy(false);
      setDialog(null);
    }
  };

  const moveTo = (order, status, details) =>
    run(order, async (id) => {
      await onUpdateOrderStatus(id, status, {
        trackingNumber: details.trackingNumber || null,
        courierName: details.courierName || null,
        trackingUrl: details.trackingUrl || null,
        note: note.trim() || null,
      });
      setNote('');
      return { text: `Order is now ${STATUS_BADGES[status][0]}.` };
    });

  const saveTracking = (order) =>
    run(order, async (id) => {
      await onUpdateOrderTracking(id, tracking);
      setEditingTracking(false);
      return { text: 'Tracking saved.' };
    });

  const chosenReason = (fallback) => otherReason.trim() || (reason !== 'Other' && reason) || fallback;

  const cancel = (order, initiateRefund) =>
    run(order, async (id) => {
      const res = await onCancelOrder(id, {
        reason: chosenReason('Cancelled by store admin'),
        initiateRefund,
      });
      const done = `Order cancelled${res?.stockRestored ? ' and stock restored' : ''}`;
      if (res?.refundError) {
        return { bad: true, text: `${done}, but the Razorpay refund failed: ${res.refundError.message}` };
      }
      return { text: res?.refund ? `${done}. Refund ${res.refund.refundId} is ${res.refund.refundStatus}.` : `${done}.` };
    });

  const refund = (order) =>
    run(order, async (id) => {
      const res = await onInitiateRefund(id, { reason: chosenReason('Customer refund') });
      return { text: `Refund ${res.refundId} is ${res.refundStatus} (${money(res.refundAmount)}).` };
    });

  const openDialog = (type, order) => {
    setMenu(null);
    if (type === 'ship') setTracking(trackingOf(order));
    if (type === 'cancel' || type === 'refund') {
      setReason(type === 'refund' && order.cancelled_reason && CANCEL_REASONS.includes(order.cancelled_reason) ? order.cancelled_reason : CANCEL_REASONS[0]);
      setOtherReason('');
    }
    setDialog({ type, order });
  };

  const goNext = (order) => {
    setMenu(null);
    const next = nextOf(order);
    if (next === 'SHIPPED') openDialog('ship', order);
    else if (next) moveTo(order, next, trackingOf(order));
  };

  // Fixed on top of the page, because the scrolling list would cut it off
  const openMenu = (e, order) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    onSelectOrder(order);
    setMenu({
      order,
      style: {
        right: document.documentElement.clientWidth - rect.right,
        ...(rect.bottom + 150 > window.innerHeight
          ? { bottom: window.innerHeight - rect.top + 6 }
          : { top: rect.bottom + 6 }),
      },
    });
  };

  useEffect(() => {
    if (!menu) return;
    const onKey = (e) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menu]);

  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([adminOrdersToCsv(filteredOrders)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'WrapStore_Online_Orders.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const order = selectedOrder;
  const status = statusOf(order);
  const refundStatus = refundOf(order);
  const next = order ? nextOf(order) : null;
  const canCancel = order ? canCancelOrderInAdmin(status) : false;
  const canRefund = order ? canRefundOrder(order) : false;
  const hasShipment = ['PACKED', 'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED'].includes(status);
  const history = order?.status_history || [];

  return (
    <div className="oo-page">
      {error && <div className="oo-msg is-bad" role="alert">{error}</div>}

      {/* Status counts, which are also the status filter */}
      <div className="oo-stats">
        {STATUS_TABS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={group === key} onClick={() => setGroup(key)}>
            <b>{counts[key]}</b>
            <span>{label}</span>
          </button>
        ))}
        <div title="Paid orders, without cancelled, returned and refunded ones">
          <b>{formatINR(paidRevenue(datedOrders))}</b>
          <span>Revenue</span>
        </div>
      </div>

      <div className="oo-filters">
        <label className="oo-search">
          <Search size={15} className="shrink-0" />
          <input
            type="text"
            aria-label="Search orders"
            placeholder="Search order, name, phone, payment ID or tracking"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
        <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} aria-label="Payment">
          <option value="ALL">All payments</option>
          <option value="PAID">Paid</option>
          <option value="PENDING">Pending</option>
          <option value="FAILED">Failed</option>
          <option value="REFUNDED">Refunded</option>
        </select>
        <select value={dateRange} onChange={(e) => setDateRange(e.target.value)} aria-label="Dates">
          <option value="all">All time</option>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="custom">Custom range</option>
        </select>
        {dateRange === 'custom' && (
          <>
            <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} aria-label="From date" />
            <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} aria-label="To date" />
          </>
        )}
        <button
          type="button"
          className="oo-icon-btn"
          onClick={exportCsv}
          disabled={filteredOrders.length === 0}
          title="Export to CSV"
          aria-label="Export to CSV"
        >
          <Download size={15} />
        </button>
      </div>

      <div className="oo-split" ref={splitRef}>
        <section className="oo-card oo-list" aria-label="Orders">
          <div className="oo-rows">
            {pageOrders.length === 0 ? (
              <div className="oo-empty">
                <b>{orders.length > 0 ? 'No orders found' : loading ? 'Loading orders...' : 'No orders yet'}</b>
                {orders.length > 0
                  ? 'No orders match your search and filters.'
                  : !loading && 'New website orders will appear here by themselves.'}
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th className="oo-c-order">Order</th>
                    <th className="oo-c-customer">Customer</th>
                    <th className="oo-c-items">Items</th>
                    <th className="oo-c-amount">Amount</th>
                    <th>Status</th>
                    <th className="oo-c-more" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {pageOrders.map((o) => {
                    const items = o.items || [];
                    return (
                      <tr key={keyOf(o)} className={keyOf(o) === selectedKey ? 'is-selected' : ''} onClick={() => onSelectOrder(o)}>
                        <td>
                          <button type="button" className="oo-id">{numberOf(o)}</button>
                          <small>{formatDate(o.createdAt)}</small>
                        </td>
                        <td>
                          <b title={o.contact?.name}>{o.contact?.name || 'Customer'}</b>
                          <small>{o.contact?.phone}</small>
                        </td>
                        <td>
                          <div className="oo-thumbs">
                            {items.slice(0, items.length > 3 ? 2 : 3).map((item, i) => (
                              <ItemThumb key={item.id || i} item={item} imageFor={imageFor} />
                            ))}
                            {items.length > 3 && <em>+{items.length - 2}</em>}
                          </div>
                        </td>
                        <td>
                          <b>{money(o.total)}</b>
                          <PaymentText order={o} />
                        </td>
                        <td><StatusBadge status={statusOf(o)} /></td>
                        <td>
                          <button
                            type="button"
                            className="oo-icon-btn oo-icon-btn-sm"
                            onClick={(e) => openMenu(e, o)}
                            aria-label={`Actions for ${numberOf(o)}`}
                          >
                            <MoreHorizontal size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {filteredOrders.length > 0 && (
            <div className="oo-foot">
              <span>
                {pageStart + 1}–{pageStart + pageOrders.length} of {filteredOrders.length} orders
              </span>
              <div>
                <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} aria-label="Previous page">
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .slice(Math.max(0, currentPage - 3), currentPage + 2)
                  .map((n) => (
                    <button key={n} type="button" aria-current={n === currentPage ? 'page' : undefined} onClick={() => setPage(n)}>
                      {n}
                    </button>
                  ))}
                <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} aria-label="Next page">
                  <ChevronRight size={14} />
                </button>
              </div>
              <div className="oo-size">
                <span>Rows per page</span>
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Rows per page">
                  {[10, 25, 50, 100].map((n) => <option key={n}>{n}</option>)}
                </select>
              </div>
            </div>
          )}
        </section>

        {order && (
          <aside className="oo-card oo-panel" aria-label="Order details">
            <header>
              <div>
                <b>{numberOf(order)}</b>
                <small>{formatDate(order.createdAt)}</small>
              </div>
              <StatusBadge status={status} />
              <button type="button" className="oo-close" onClick={() => onSelectOrder(null)} aria-label="Close order details">
                <X size={18} />
              </button>
            </header>

            <div className="oo-panel-body">
              {message?.key === selectedKey && (
                <div className={`oo-msg ${message.bad ? 'is-bad' : 'is-good'}`} role="status">{message.text}</div>
              )}

              <div>
                <ol className="oo-steps">
                  {orderSteps(order).map((step) => (
                    <li key={step.name} className={step.bad ? 'is-bad' : step.done ? 'is-done' : ''}>
                      {step.name}
                      {step.at && <small>{formatDate(step.at, false)}</small>}
                    </li>
                  ))}
                </ol>
                {order.cancelled_reason && <p className="oo-step-note">Reason: {order.cancelled_reason}</p>}
              </div>

              {refundStatus === 'FAILED' && (
                <div className="oo-msg is-bad">
                  <b>Razorpay refund failed.</b> The customer has not got the money back.
                  {order.refund_failure_reason && ` Razorpay said: ${order.refund_failure_reason}`}
                </div>
              )}
              {refundStatus === 'PENDING' && (
                <div className="oo-msg is-wait"><b>Refund started.</b> Waiting for Razorpay to confirm.</div>
              )}
              {refundStatus === 'PROCESSED' && (
                <div className="oo-msg is-good"><b>{money(order.refund_amount || order.total)} refunded</b> through Razorpay.</div>
              )}

              <div className="oo-who">
                <b>{order.contact?.name || 'Customer'}</b>
                {order.contact?.phone && (
                  <p>
                    {order.contact.phone}
                    <button type="button" onClick={() => navigator.clipboard?.writeText(order.contact.phone)} title="Copy phone number" aria-label="Copy phone number">
                      <Copy size={12} />
                    </button>
                  </p>
                )}
                {order.contact?.email && <p>{order.contact.email}</p>}
                <p>{deliveryLine(order)}</p>
              </div>

              {hasShipment && (
                <div>
                  <h3>
                    Shipment
                    {status !== 'DELIVERED' && !editingTracking && (
                      <button
                        type="button"
                        className="oo-link"
                        onClick={() => {
                          setTracking(trackingOf(order));
                          setEditingTracking(true);
                        }}
                      >
                        {order.tracking_number ? 'Edit' : 'Add tracking'}
                      </button>
                    )}
                  </h3>
                  {editingTracking && status !== 'DELIVERED' ? (
                    <div className="grid gap-2">
                      <Field label="Courier Partner">
                        <CourierSelect value={tracking.courierName} onChange={(courierName) => setTracking({ ...tracking, courierName })} />
                      </Field>
                      <Field label="AWB / Tracking Number">
                        <input className="oo-input" value={tracking.trackingNumber} onChange={(e) => setTracking({ ...tracking, trackingNumber: e.target.value })} />
                      </Field>
                      <Field label="Tracking link (optional)">
                        <input className="oo-input" type="url" placeholder="https://..." value={tracking.trackingUrl} onChange={(e) => setTracking({ ...tracking, trackingUrl: e.target.value })} />
                      </Field>
                      <div className="oo-pair">
                        <button type="button" className="oo-btn" onClick={() => setEditingTracking(false)}>Back</button>
                        <button type="button" className="oo-btn is-main" disabled={busy} onClick={() => saveTracking(order)}>Save tracking</button>
                      </div>
                    </div>
                  ) : (
                    <div className="oo-who">
                      <p>
                        {[order.courier_name, order.tracking_number].filter(Boolean).join(' · ') || 'No tracking added yet'}
                      </p>
                      {/^https?:\/\//i.test(order.tracking_url || '') && (
                        <a className="oo-link" href={order.tracking_url} target="_blank" rel="noopener noreferrer">Open courier tracking</a>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <h3>Items ({order.items?.length || 0})</h3>
                {(order.items || []).map((item, i) => (
                  <div key={item.id || i} className="oo-item">
                    <ItemThumb item={item} imageFor={imageFor} />
                    <div>
                      <b title={item.name}>{item.name}</b>
                      <span>
                        {item.selected_model && <mark>{item.selected_model}</mark>}
                        {item.color}
                        {item.quantity > 1 && <span>{money(item.unit_price)} each</span>}
                      </span>
                      {item.custom_image_path &&
                        (item.custom_image_url ? (
                          <a className="oo-link" href={item.custom_image_url} target="_blank" rel="noopener noreferrer">Open photo to print</a>
                        ) : (
                          <span>Photo to print is unavailable. Refresh and try again.</span>
                        ))}
                      {item.is_combo && <CompactComboComponentList components={item.combo_components} quantity={item.quantity} />}
                    </div>
                    <p>
                      <small>Qty: {item.quantity}</small>
                      <b>{money(item.line_total)}</b>
                    </p>
                  </div>
                ))}
              </div>

              <div className="oo-totals">
                <p>Subtotal <span>{money(order.subtotal || order.total)}</span></p>
                <p>Shipping <span>{order.shippingFee > 0 ? money(order.shippingFee) : 'Free'}</span></p>
                {order.discount_amount > 0 && (
                  <p className="is-off">Discount <span>− {money(order.discount_amount)}</span></p>
                )}
                <p className="is-total">
                  {['PAID', 'REFUNDED'].includes(paymentOf(order)) ? 'Total paid' : 'Total'} <span>{money(order.total)}</span>
                </p>
              </div>

              <details className="oo-more">
                <summary>Payment details</summary>
                <div>
                  <p>Status: {paymentOf(order)}{order.payment_method ? ` (${order.payment_method})` : ''}</p>
                  {(order.razorpay_payment_id || order.payment_reference) && (
                    <p>Payment ID: {order.razorpay_payment_id || order.payment_reference}</p>
                  )}
                  {order.razorpay_order_id && <p>Razorpay order: {order.razorpay_order_id}</p>}
                  {refundStatus !== 'NONE' && (
                    <p>
                      Refund: {refundStatus}
                      {order.refund_amount > 0 && `, ${money(order.refund_amount)}`}
                      {order.refund_id && `, ${order.refund_id}`}
                    </p>
                  )}
                </div>
              </details>

              <details className="oo-more">
                <summary>Status history ({history.length})</summary>
                <div>
                  {history.length === 0 && <p>Nothing recorded yet.</p>}
                  {history.map((h, i) => (
                    <div key={h.id || i}>
                      <b>{h.from_status && h.from_status !== h.to_status ? `${h.from_status} → ${h.to_status}` : h.to_status}</b>
                      {h.note && <p>{h.note}</p>}
                      {h.tracking_number && <p>Tracking: {[h.courier_name, h.tracking_number].filter(Boolean).join(' ')}</p>}
                      <p>{[formatDate(h.created_at), h.changed_by_email || h.actor_type || 'SYSTEM'].filter(Boolean).join(' · ')}</p>
                    </div>
                  ))}
                </div>
              </details>
            </div>

            {(next || canCancel || canRefund) && (
              <footer>
                {next && next !== 'SHIPPED' && (
                  <input
                    className="oo-input"
                    aria-label="Note for the history"
                    placeholder="Note for the history (optional)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                )}
                {next && (
                  <button type="button" className="oo-btn is-main is-wide" disabled={busy} onClick={() => goNext(order)}>
                    {NEXT_STEP_LABELS[next]}
                  </button>
                )}
                {canRefund && (
                  <button type="button" className="oo-btn is-main is-wide" disabled={busy} onClick={() => openDialog('refund', order)}>
                    {refundStatus === 'FAILED' ? 'Try refund again' : 'Refund'} {money(order.total)}
                  </button>
                )}
                {canCancel && (
                  <button type="button" className={`oo-btn is-danger ${next ? '' : 'is-wide'}`} disabled={busy} onClick={() => openDialog('cancel', order)}>
                    Cancel{next ? '' : ' order'}
                  </button>
                )}
              </footer>
            )}
          </aside>
        )}
      </div>

      {menu && (
        <>
          <div className="oo-veil" onClick={() => setMenu(null)} />
          <div className="oo-menu" style={menu.style}>
            <button type="button" onClick={() => setMenu(null)}>View details</button>
            {nextOf(menu.order) && (
              <button type="button" className="is-next" disabled={busy} onClick={() => goNext(menu.order)}>
                {NEXT_STEP_LABELS[nextOf(menu.order)]}
              </button>
            )}
            {canRefundOrder(menu.order) && (
              <button type="button" className="is-next" disabled={busy} onClick={() => openDialog('refund', menu.order)}>Refund</button>
            )}
            {canCancelOrderInAdmin(statusOf(menu.order)) && (
              <button type="button" className="is-danger" disabled={busy} onClick={() => openDialog('cancel', menu.order)}>Cancel order</button>
            )}
          </div>
        </>
      )}

      {dialog && (() => {
        const o = dialog.order;
        const close = () => !busy && setDialog(null);
        const paid = paymentOf(o) === 'PAID';
        const reasonFields = (label) => (
          <Field label={label} required>
            <select className="oo-input" value={reason} onChange={(e) => setReason(e.target.value)}>
              {[...CANCEL_REASONS, 'Other'].map((r) => <option key={r}>{r}</option>)}
            </select>
            <input
              className="oo-input"
              aria-label={`${label}, in your words`}
              placeholder="Provide specific reason..."
              value={otherReason}
              onChange={(e) => setOtherReason(e.target.value)}
            />
          </Field>
        );
        const reasonMissing = reason === 'Other' && !otherReason.trim();
        const customer = (
          <p className="oo-modal-note">
            Customer: <b>{o.contact?.name || 'Customer'}</b>
            {o.contact?.phone && ` · ${o.contact.phone}`}
          </p>
        );

        if (dialog.type === 'ship') {
          return (
            <Dialog
              title={`Mark Order #${numberOf(o)} as Shipped`}
              onClose={close}
              footer={
                <>
                  <button type="button" className="oo-btn" disabled={busy} onClick={close}>Cancel</button>
                  <button
                    type="button"
                    className="oo-btn is-main"
                    disabled={busy || !tracking.trackingNumber.trim()}
                    onClick={() => moveTo(o, 'SHIPPED', { ...tracking, trackingNumber: tracking.trackingNumber.trim() })}
                  >
                    <Check size={14} /> {busy ? 'Saving...' : 'Confirm Shipment'}
                  </button>
                </>
              }
            >
              <Field label="Courier Partner" required>
                <CourierSelect value={tracking.courierName} onChange={(courierName) => setTracking({ ...tracking, courierName })} />
              </Field>
              <Field label="AWB / Tracking Number" required>
                <input
                  className="oo-input"
                  placeholder="Enter tracking or AWB number..."
                  value={tracking.trackingNumber}
                  onChange={(e) => setTracking({ ...tracking, trackingNumber: e.target.value })}
                />
              </Field>
              {customer}
            </Dialog>
          );
        }

        if (dialog.type === 'cancel') {
          return (
            <Dialog
              title={`Cancel Order #${numberOf(o)}`}
              danger
              onClose={close}
              footer={
                <>
                  <button type="button" className="oo-btn" disabled={busy} onClick={close}>Keep Order</button>
                  {paid && (
                    <button type="button" className="oo-btn" disabled={busy || reasonMissing} onClick={() => cancel(o, false)}>
                      Cancel without refund
                    </button>
                  )}
                  <button type="button" className="oo-btn is-danger-fill" disabled={busy || reasonMissing} onClick={() => cancel(o, paid)}>
                    <RotateCcw size={14} /> {busy ? 'Working...' : paid ? 'Confirm Cancellation & Refund' : 'Confirm Cancellation'}
                  </button>
                </>
              }
            >
              <p>
                {paid
                  ? `The items go back into stock and ${money(o.total)} is refunded to the customer through Razorpay. Choose "Cancel without refund" to refund later.`
                  : 'This order is not paid, so stock does not change and nothing is refunded.'}
              </p>
              {reasonFields('Cancellation Reason')}
              {customer}
            </Dialog>
          );
        }

        return (
          <Dialog
            title={`Refund Order #${numberOf(o)}`}
            danger
            onClose={close}
            footer={
              <>
                <button type="button" className="oo-btn" disabled={busy} onClick={close}>Keep Order</button>
                <button type="button" className="oo-btn is-danger-fill" disabled={busy || reasonMissing} onClick={() => refund(o)}>
                  <RotateCcw size={14} /> {busy ? 'Working...' : 'Refund via Razorpay'}
                </button>
              </>
            }
          >
            <p>
              This refunds the full amount the customer paid ({money(o.total)}) through Razorpay. Stock is not changed here
              {statusOf(o) === 'RETURNED' ? ': it was added back when the order was marked Returned.' : '.'}
            </p>
            {reasonFields('Refund Reason')}
            {customer}
          </Dialog>
        );
      })()}
    </div>
  );
}

export default AdminOrdersTab;
