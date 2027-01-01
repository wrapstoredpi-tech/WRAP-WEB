import { serverSupabase } from './supabase.js';
import { createHttpError } from './adminAuth.js';
import {
  createRazorpayRefund,
  fetchRazorpayPaymentRefunds,
  fetchRazorpayRefund,
} from './razorpay.js';

export const FULFILLMENT_ORDER = ['CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];

export const NEXT_FULFILLMENT_STATUS = {
  CONFIRMED: 'PACKED',
  PROCESSING: 'PACKED',
  PACKED: 'SHIPPED',
  READY_FOR_PICKUP: 'SHIPPED',
  SHIPPED: 'DELIVERED',
};

export const CANCELLABLE_ORDER_STATUSES = new Set([
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'PACKED',
  'READY_FOR_PICKUP',
]);

export const NON_CANCELLABLE_ORDER_STATUSES = new Set([
  'SHIPPED',
  'DELIVERED',
  'RETURNED',
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRpcUnavailableError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

/**
 * Validates customer ownership strictly server-side using Supabase user identity.
 */
export function isOrderOwnedByUser(order, user) {
  if (!order || !user?.id) return false;
  if (order.online_user_id && order.online_user_id === user.id) {
    return true;
  }

  // Only match email when Supabase confirms the authenticated user controls that email
  // (confirmed_at is not enough: a verified phone number sets it too)
  const emailVerified = Boolean(user.email_confirmed_at || user.app_metadata?.provider === 'google');
  if (
    emailVerified &&
    user.email &&
    order.customer_email &&
    String(order.customer_email).trim().toLowerCase() === String(user.email).trim().toLowerCase()
  ) {
    return true;
  }

  return false;
}

export function normalizeOrderItems(rawItems = []) {
  return (Array.isArray(rawItems) ? rawItems : []).map((it) => {
    const rawModel = it.mobile_model || it.selected_model || null;
    const model =
      rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal'
        ? rawModel.trim()
        : null;
    const components = Array.isArray(it.combo_components)
      ? it.combo_components
      : Array.isArray(it.components)
        ? it.components
        : [];
    const qty = Math.max(1, Number(it.quantity) || 1);
    const unitPrice = Number(it.unit_price ?? it.price ?? 0);

    return {
      id: it.id,
      name: it.product_name || it.name || 'Item',
      product_name: it.product_name || it.name || 'Item',
      product_id: it.product_id || null,
      product_id_code: it.product_id_code || null,
      product_type: it.product_type || (it.is_combo ? 'combo' : 'product'),
      selected_model: model,
      mobile_model: model,
      color: it.selected_color || it.color || null,
      quantity: qty,
      unit_price: unitPrice,
      price: unitPrice,
      line_total: Number(it.line_total ?? unitPrice * qty),
      offer_discount: Number(it.offer_discount || 0),
      is_combo: Boolean(it.is_combo || it.product_type === 'combo'),
      combo_id: it.combo_id || null,
      custom_image_path: it.custom_image_path || null,
      combo_components: components,
      components,
    };
  });
}

export function sanitizeStatusHistory(rows = [], { includeActorDetails = false } = {}) {
  return (Array.isArray(rows) ? rows : [])
    .slice()
    .sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0))
    .map((h) => ({
      id: h.id,
      from_status: h.from_status || null,
      to_status: h.to_status,
      payment_status: h.payment_status || null,
      note: h.note || null,
      actor_type: h.actor_type || 'SYSTEM',
      ...(includeActorDetails
        ? {
            changed_by: h.changed_by || null,
            changed_by_email: h.changed_by_email || null,
          }
        : {}),
      tracking_number: h.tracking_number || null,
      courier_name: h.courier_name || null,
      created_at: h.created_at,
    }));
}

export function sanitizeCustomerOrder(order, historyRows = []) {
  const items = normalizeOrderItems(order.online_order_items || order.items || []);
  const courier = order.courier_name || order.courier_partner || null;
  const trackingUrl = order.tracking_url || null;

  return {
    id: order.id,
    orderId: order.order_number,
    order_number: order.order_number,
    createdAt: order.created_at,
    created_at: order.created_at,
    updatedAt: order.updated_at,
    updated_at: order.updated_at,
    order_status: order.order_status,
    status: order.order_status,
    payment_status: order.payment_status,
    payment_method: order.payment_method,
    payment_reference: order.payment_reference,
    razorpay_payment_id: order.razorpay_payment_id,
    payment_verified_at: order.payment_verified_at || null,
    shipping_address: order.shipping_address,
    shipping_state: order.shipping_state,
    subtotal: Number(order.subtotal || 0),
    discount_amount: Number(order.discount_amount || 0),
    offer_discount_amount: Number(order.offer_discount_amount || 0),
    applied_offers: Array.isArray(order.applied_offers)
      ? order.applied_offers.map((o) => ({ name: o.name, discount: Number(o.discount || 0) }))
      : [],
    coupon_code: order.coupon_code || null,
    shippingFee: Number(order.shipping_amount || 0),
    shipping_amount: Number(order.shipping_amount || 0),
    total: Number(order.grand_total || 0),
    grand_total: Number(order.grand_total || 0),
    tracking_number: order.tracking_number || null,
    courier_partner: courier,
    courier_name: courier,
    tracking_url: trackingUrl,
    packed_at: order.packed_at || null,
    shipped_at: order.shipped_at || null,
    delivered_at: order.delivered_at || null,
    cancelled_at: order.cancelled_at || null,
    cancelled_reason: order.cancelled_reason || null,
    refund_status: order.refund_status || 'NONE',
    refund_id: order.refund_id || null,
    refund_amount: Number(order.refund_amount || 0),
    refund_failure_reason: order.refund_failure_reason || null,
    items,
    status_history: sanitizeStatusHistory(historyRows, { includeActorDetails: false }),
    contact: {
      name: order.customer_name,
      phone: order.customer_phone,
      email: order.customer_email,
    },
    delivery: {
      address: order.shipping_address,
      state: order.shipping_state,
    },
  };
}

/**
 * What someone who only knows an order number and a mobile number may see: the
 * tracking details, without the address, name, email or payment references. The
 * order id is left out too, because asking by id returns the full order.
 */
export function sanitizeGuestOrder(order, historyRows = []) {
  const {
    id, contact, delivery, shipping_address, payment_reference, razorpay_payment_id, refund_failure_reason,
    ...tracking
  } = sanitizeCustomerOrder(order, historyRows);
  return {
    ...tracking,
    items: tracking.items.map(({ custom_image_path, ...item }) => item),
    delivery: { state: order.shipping_state },
  };
}

export function formatAdminOrder(order, payments = [], historyRows = []) {
  const base = sanitizeCustomerOrder(order, []);
  const latestPayment = Array.isArray(payments) && payments.length > 0
    ? payments
        .slice()
        .sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0))[0]
    : null;

  return {
    ...base,
    online_user_id: order.online_user_id || null,
    customer_id: order.customer_id || null,
    payment_gateway: order.payment_gateway || 'Razorpay',
    razorpay_order_id: order.razorpay_order_id || latestPayment?.razorpay_order_id || null,
    razorpay_payment_id: order.razorpay_payment_id || latestPayment?.razorpay_payment_id || null,
    refund_initiated_at: order.refund_initiated_at || null,
    refund_processed_at: order.refund_processed_at || null,
    payment_record: latestPayment
      ? {
          id: latestPayment.id,
          amount: Number(latestPayment.amount || 0),
          payment_method: latestPayment.payment_method || null,
          payment_status: latestPayment.payment_status || null,
          reference: latestPayment.reference || null,
          razorpay_order_id: latestPayment.razorpay_order_id || null,
          razorpay_payment_id: latestPayment.razorpay_payment_id || null,
          refund_id: latestPayment.refund_id || null,
          refund_status: latestPayment.refund_status || 'NONE',
          refund_amount: Number(latestPayment.refund_amount || 0),
          updated_at: latestPayment.updated_at || null,
        }
      : null,
    status_history: sanitizeStatusHistory(historyRows, { includeActorDetails: true }),
  };
}

export async function findOrderByIdOrNumber(orderRef, { db = serverSupabase, includeItems = false } = {}) {
  const cleanRef = String(orderRef || '').trim();
  if (!cleanRef) {
    throw createHttpError('Order ID or order number is required.', 400, 'INVALID_ORDER_ID');
  }

  const selectCols = includeItems ? '*, online_order_items(*)' : '*';
  let query = db.from('online_orders').select(selectCols);
  if (UUID_REGEX.test(cleanRef)) {
    query = query.eq('id', cleanRef);
  } else {
    query = query.eq('order_number', cleanRef);
  }

  const { data: order, error } = await query.maybeSingle();
  if (error) {
    throw createHttpError(`Database error retrieving order: ${error.message}`, 500, 'DB_ERROR');
  }
  if (!order) {
    throw createHttpError('Order not found.', 404, 'ORDER_NOT_FOUND');
  }
  return order;
}

/**
 * Fetches a single complete order with items, payment record, and full status history for Admin.
 */
export async function fetchAdminOrderById(orderId, { db = serverSupabase } = {}) {
  const cleanId = String(orderId || '').trim();
  if (!cleanId) return null;

  const { data: order, error: ordErr } = await db
    .from('online_orders')
    .select('*, online_order_items(*)')
    .eq('id', cleanId)
    .maybeSingle();

  if (ordErr) {
    throw createHttpError(`Failed to fetch order: ${ordErr.message}`, 500, 'DB_ERROR');
  }
  if (!order) return null;

  const { data: paymentRows } = await db
    .from('payments')
    .select('id, online_order_id, amount, payment_method, payment_status, reference, razorpay_order_id, razorpay_payment_id, refund_id, refund_status, refund_amount, updated_at')
    .eq('online_order_id', order.id);

  const { data: histRows } = await db
    .from('online_order_status_history')
    .select('*')
    .eq('order_id', order.id)
    .order('created_at', { ascending: true });

  return formatAdminOrder(order, paymentRows || [], histRows || []);
}

/**
 * Fetches complete orders for the Admin Portal with optional search & filters.
 */
export async function listAdminOrders(
  {
    search = '',
    paymentStatus = 'ALL',
    orderStatus = 'ALL',
    dateFrom = '',
    dateTo = '',
  } = {},
  { db = serverSupabase } = {}
) {
  let query = db
    .from('online_orders')
    .select('*, online_order_items(*)')
    .order('created_at', { ascending: false });

  if (paymentStatus && paymentStatus !== 'ALL') {
    query = query.eq('payment_status', String(paymentStatus).trim().toUpperCase());
  }
  if (orderStatus && orderStatus !== 'ALL') {
    query = query.eq('order_status', String(orderStatus).trim().toUpperCase());
  }
  if (dateFrom) {
    const startIso = dateFrom.length === 10 ? `${dateFrom}T00:00:00.000Z` : dateFrom;
    query = query.gte('created_at', startIso);
  }
  if (dateTo) {
    const endIso = dateTo.length === 10 ? `${dateTo}T23:59:59.999Z` : dateTo;
    query = query.lte('created_at', endIso);
  }

  const { data: orders, error: ordErr } = await query;
  if (ordErr) {
    throw createHttpError(`Failed to fetch orders: ${ordErr.message}`, 500, 'DB_ERROR');
  }

  let matchedOrders = orders || [];
  const trimmedSearch = String(search || '').trim().toLowerCase();
  if (trimmedSearch) {
    matchedOrders = matchedOrders.filter((o) => {
      const haystacks = [
        o.order_number,
        o.customer_name,
        o.customer_phone,
        o.customer_email,
        o.payment_reference,
        o.razorpay_payment_id,
        o.razorpay_order_id,
        o.shipping_address,
        o.tracking_number,
      ];
      return haystacks.some((val) => String(val || '').toLowerCase().includes(trimmedSearch));
    });
  }

  const orderIds = matchedOrders.map((o) => o.id).filter(Boolean);
  let paymentsByOrderId = new Map();
  let historyByOrderId = new Map();

  if (orderIds.length > 0) {
    const { data: paymentRows, error: payErr } = await db
      .from('payments')
      .select('id, online_order_id, amount, payment_method, payment_status, reference, razorpay_order_id, razorpay_payment_id, refund_id, refund_status, refund_amount, updated_at')
      .in('online_order_id', orderIds);

    if (!payErr && Array.isArray(paymentRows)) {
      for (const p of paymentRows) {
        const list = paymentsByOrderId.get(p.online_order_id) || [];
        list.push(p);
        paymentsByOrderId.set(p.online_order_id, list);
      }
    }

    const { data: histRows, error: histErr } = await db
      .from('online_order_status_history')
      .select('*')
      .in('order_id', orderIds)
      .order('created_at', { ascending: true });

    if (!histErr && Array.isArray(histRows)) {
      for (const h of histRows) {
        const list = historyByOrderId.get(h.order_id) || [];
        list.push(h);
        historyByOrderId.set(h.order_id, list);
      }
    } else if (histErr && !isRpcUnavailableError(histErr)) {
      console.warn('[OrderManagement] Status history query warning:', histErr.message);
    }
  }

  return matchedOrders.map((o) => {
    const payments = paymentsByOrderId.get(o.id) || [];
    const history = historyByOrderId.get(o.id) || [];
    return formatAdminOrder(o, payments, history);
  });
}

/**
 * Validates and persists a fulfillment transition via Supabase RPC
 * (CONFIRMED -> PACKED -> SHIPPED -> DELIVERED) while keeping payment_status unchanged.
 */
export async function updateAdminOrderFulfillment(
  {
    orderId,
    targetStatus,
    trackingNumber = null,
    courierName = null,
    trackingUrl = null,
    note = null,
    actor = null,
  },
  { db = serverSupabase } = {}
) {
  const existing = await findOrderByIdOrNumber(orderId, { db });
  const currStatus = String(existing.order_status || 'PENDING').toUpperCase();
  const cleanTarget = String(targetStatus || '').trim().toUpperCase();

  if (!['PACKED', 'SHIPPED', 'DELIVERED'].includes(cleanTarget)) {
    throw createHttpError(
      `Invalid target fulfillment status "${targetStatus}". Allowed transitions follow CONFIRMED -> PACKED -> SHIPPED -> DELIVERED.`,
      400,
      'INVALID_TARGET_STATUS'
    );
  }

  const expectedNext = NEXT_FULFILLMENT_STATUS[currStatus];
  if (expectedNext !== cleanTarget) {
    throw createHttpError(
      `Invalid status transition: cannot move order ${existing.order_number} from ${currStatus} to ${cleanTarget}.`,
      409,
      'INVALID_STATUS_TRANSITION'
    );
  }

  if (String(existing.payment_status || 'PENDING').toUpperCase() !== 'PAID') {
    throw createHttpError(
      `Order ${existing.order_number} cannot be fulfilled while payment status is ${existing.payment_status || 'PENDING'}.`,
      409,
      'ORDER_NOT_PAID'
    );
  }

  const { data: rpcData, error: rpcErr } = await db.rpc('transition_online_order_status', {
    p_order_id: existing.id,
    p_target_status: cleanTarget,
    p_actor_id: actor?.id || null,
    p_actor_email: actor?.email || null,
    p_note: note || null,
    p_tracking_number: trackingNumber || null,
    p_courier_name: courierName || null,
    p_tracking_url: trackingUrl || null,
  });

  if (rpcErr) {
    if (isRpcUnavailableError(rpcErr)) {
      console.error(
        '[OrderManagement] CRITICAL: transition_online_order_status RPC unavailable. Apply supabase/migrations/20261203_order_management_fulfillment_and_refunds.sql.',
        rpcErr
      );
      throw createHttpError(
        'Order fulfillment transition RPC is unavailable. Apply the order management database migration.',
        503,
        'RPC_UNAVAILABLE'
      );
    }
    const msg = String(rpcErr.message || 'Status transition failed.');
    const isConflict =
      msg.includes('INVALID_STATUS_TRANSITION') ||
      msg.includes('ORDER_NOT_PAID') ||
      msg.includes('INVALID_TARGET_STATUS');
    throw createHttpError(msg, isConflict ? 409 : 500, isConflict ? 'INVALID_STATUS_TRANSITION' : 'RPC_ERROR');
  }

  const updatedOrder = await fetchAdminOrderById(existing.id, { db });
  return { rpc: rpcData, order: updatedOrder };
}

/**
 * Updates courier/tracking metadata on PACKED or SHIPPED orders without altering fulfillment or payment status.
 */
export async function updateAdminOrderTracking(
  {
    orderId,
    trackingNumber = null,
    courierName = null,
    trackingUrl = null,
  },
  { db = serverSupabase } = {}
) {
  const existing = await findOrderByIdOrNumber(orderId, { db });
  const currStatus = String(existing.order_status || '').toUpperCase();
  if (!['PACKED', 'READY_FOR_PICKUP', 'SHIPPED'].includes(currStatus)) {
    throw createHttpError(
      `Tracking details can only be updated for PACKED or SHIPPED orders (current status: ${currStatus}).`,
      409,
      'INVALID_TRACKING_UPDATE_STATE'
    );
  }

  const cleanTracking = trackingNumber !== null ? String(trackingNumber).trim() || null : existing.tracking_number;
  const cleanCourier = courierName !== null ? String(courierName).trim() || null : existing.courier_name;
  const cleanUrl = trackingUrl !== null ? String(trackingUrl).trim() || null : existing.tracking_url;

  const { error: updErr } = await db
    .from('online_orders')
    .update({
      tracking_number: cleanTracking,
      courier_name: cleanCourier,
      tracking_url: cleanUrl,
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.id);

  if (updErr) {
    throw createHttpError(`Failed to update tracking details: ${updErr.message}`, 500, 'DB_ERROR');
  }

  return fetchAdminOrderById(existing.id, { db });
}

/**
 * Atomically and idempotently cancels an eligible order and restores inventory ONLY if deducted.
 */
export async function cancelOrderSafely(
  {
    orderId,
    reason = 'Cancelled',
    actorId = null,
    actorEmail = null,
    actorType = 'ADMIN',
  },
  { db = serverSupabase } = {}
) {
  const existing = await findOrderByIdOrNumber(orderId, { db });
  const currStatus = String(existing.order_status || 'PENDING').toUpperCase();

  if (NON_CANCELLABLE_ORDER_STATUSES.has(currStatus)) {
    throw createHttpError(
      `Order ${existing.order_number} is already ${currStatus}. Shipped, delivered, or returned orders cannot be cancelled directly.`,
      409,
      'ORDER_NOT_CANCELLABLE'
    );
  }

  if (currStatus === 'CANCELLED') {
    const orders = await listAdminOrders({ search: existing.order_number }, { db });
    return {
      alreadyCancelled: true,
      stockRestored: false,
      order: orders.find((o) => o.id === existing.id) || null,
    };
  }

  const { data: rpcData, error: rpcErr } = await db.rpc('cancel_online_order_and_restock', {
    p_order_id: existing.id,
    p_reason: String(reason || '').trim() || 'Cancelled',
    p_actor_id: actorId || null,
    p_actor_email: actorEmail || null,
    p_actor_type: actorType || 'ADMIN',
  });

  if (rpcErr) {
    if (isRpcUnavailableError(rpcErr)) {
      console.error(
        '[OrderManagement] CRITICAL: cancel_online_order_and_restock RPC unavailable. Apply supabase/migrations/20261203_order_management_fulfillment_and_refunds.sql.',
        rpcErr
      );
      throw createHttpError(
        'Atomic order cancellation RPC is unavailable. Apply the order management database migration.',
        503,
        'RPC_UNAVAILABLE'
      );
    }

    const msg = String(rpcErr.message || 'Cancellation failed.');
    const isConflict = msg.includes('ORDER_NOT_CANCELLABLE');
    throw createHttpError(msg, isConflict ? 409 : 500, isConflict ? 'ORDER_NOT_CANCELLABLE' : 'RPC_ERROR');
  }

  const order = await fetchAdminOrderById(existing.id, { db });
  return {
    alreadyCancelled: Boolean(rpcData?.already_cancelled),
    stockRestored: Boolean(rpcData?.stock_restored),
    restoredItems: rpcData?.restored_items || [],
    refundRequired: Boolean(rpcData?.refund_required),
    order,
  };
}

export function mapRazorpayRefundStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'processed') return 'PROCESSED';
  if (s === 'failed') return 'FAILED';
  return 'PENDING';
}

const inFlightRefunds = new Map();

/**
 * Initiates a server-side Razorpay refund for a paid order, preventing duplicate refunds
 * and updating DB ledger strictly from verified gateway responses.
 */
export async function initiateOrderRefund(
  {
    orderId,
    amount = null,
    reason = 'Order cancelled - customer refund',
    actor = null,
  },
  {
    db = serverSupabase,
    createRefund = createRazorpayRefund,
    fetchRefund = fetchRazorpayRefund,
    fetchPaymentRefunds = fetchRazorpayPaymentRefunds,
  } = {}
) {
  const existing = await findOrderByIdOrNumber(orderId, { db });
  const key = existing.id;

  if (inFlightRefunds.has(key)) {
    throw createHttpError(
      `A refund request is already in progress for order ${existing.order_number}.`,
      409,
      'DUPLICATE_REFUND'
    );
  }

  const execPromise = (async () => {
    const orderStatus = String(existing.order_status || 'PENDING').toUpperCase();
    const paymentStatus = String(existing.payment_status || 'PENDING').toUpperCase();
    const currentRefundStatus = String(existing.refund_status || 'NONE').toUpperCase();

    if (!['PAID', 'REFUNDED'].includes(paymentStatus)) {
      throw createHttpError(
        `Cannot refund order ${existing.order_number}: payment status is ${paymentStatus}.`,
        409,
        'ORDER_NOT_PAID'
      );
    }

    if (!['CANCELLED', 'RETURNED'].includes(orderStatus)) {
      throw createHttpError(
        `Order ${existing.order_number} must be CANCELLED or RETURNED before initiating a Razorpay refund (current status: ${orderStatus}).`,
        409,
        'ORDER_NOT_CANCELLED'
      );
    }

    if (currentRefundStatus === 'PROCESSED' || paymentStatus === 'REFUNDED') {
      throw createHttpError(
        `Refund has already been processed for order ${existing.order_number}${existing.refund_id ? ` (${existing.refund_id})` : ''}.`,
        409,
        'DUPLICATE_REFUND',
        { refund_id: existing.refund_id || null, refund_status: 'PROCESSED' }
      );
    }

    // Fetch linked payment ledger row
    const { data: paymentRow, error: payErr } = await db
      .from('payments')
      .select('id, online_order_id, amount, payment_status, razorpay_order_id, razorpay_payment_id, refund_id, refund_status, refund_amount')
      .eq('online_order_id', existing.id)
      .maybeSingle();

    if (payErr) {
      throw createHttpError(`Database error verifying payment record: ${payErr.message}`, 500, 'DB_ERROR');
    }

    const razorpayPaymentId = existing.razorpay_payment_id || paymentRow?.razorpay_payment_id || '';
    if (!razorpayPaymentId || !String(razorpayPaymentId).startsWith('pay_')) {
      throw createHttpError(
        `Order ${existing.order_number} has no valid Razorpay payment_id (pay_...) attached.`,
        409,
        'MISSING_RAZORPAY_PAYMENT_ID'
      );
    }

    if (paymentRow && paymentRow.online_order_id !== existing.id) {
      throw createHttpError(
        'Payment record does not belong to the requested order.',
        409,
        'PAYMENT_ORDER_MISMATCH'
      );
    }

    if (
      paymentRow?.razorpay_payment_id &&
      existing.razorpay_payment_id &&
      paymentRow.razorpay_payment_id !== existing.razorpay_payment_id
    ) {
      throw createHttpError(
        'Order payment reference conflicts with payment ledger.',
        409,
        'PAYMENT_MISMATCH'
      );
    }

    const paidInInr = Number(paymentRow?.amount ?? existing.grand_total ?? 0);
    const paidInPaise = Math.round(paidInInr * 100);
    if (paidInPaise <= 0) {
      throw createHttpError('Refundable order total must be greater than zero.', 400, 'INVALID_REFUND_AMOUNT');
    }

    if (amount !== null && amount !== undefined && amount !== '') {
      const requestedPaise = Math.round(Number(amount) * 100);
      if (!Number.isFinite(requestedPaise) || requestedPaise <= 0) {
        throw createHttpError('Refund amount must be a positive number.', 400, 'INVALID_REFUND_AMOUNT');
      }
      if (requestedPaise > paidInPaise) {
        throw createHttpError(
          `Refund amount (₹${(requestedPaise / 100).toFixed(2)}) exceeds paid amount (₹${paidInInr.toFixed(2)}).`,
          400,
          'REFUND_EXCEEDS_PAID'
        );
      }
      if (requestedPaise !== paidInPaise) {
        throw createHttpError(
          `Partial refunds are not supported by the single-refund payment schema; only full refunds of ₹${paidInInr.toFixed(2)} are supported.`,
          400,
          'PARTIAL_REFUND_NOT_SUPPORTED'
        );
      }
    }

    // Reconcile pending refund directly with Razorpay instead of issuing a duplicate
    if (currentRefundStatus === 'PENDING') {
      if (existing.refund_id && String(existing.refund_id).startsWith('rfnd_')) {
        try {
          const liveRfnd = await fetchRefund(existing.refund_id);
          const liveMapped = mapRazorpayRefundStatus(liveRfnd?.status);
          await syncRefundStateInDb(
            {
              orderId: existing.id,
              refundId: liveRfnd.id,
              refundStatus: liveMapped,
              refundAmount: Number(liveRfnd.amount || paidInPaise) / 100,
              failureReason: liveMapped === 'FAILED' ? 'Razorpay reported refund failed' : null,
              idempotencyKey: existing.refund_idempotency_key || null,
              actor,
            },
            { db }
          );
          if (liveMapped !== 'FAILED') {
            throw createHttpError(
              `Refund ${liveRfnd.id} is already ${liveMapped} in Razorpay.`,
              409,
              'DUPLICATE_REFUND',
              { refund_id: liveRfnd.id, refund_status: liveMapped }
            );
          }
        } catch (syncErr) {
          if (syncErr?.statusCode === 409 || syncErr?.statusCode === 503) throw syncErr;
          throw createHttpError(
            `A refund (${existing.refund_id}) is already PENDING for order ${existing.order_number}.`,
            409,
            'DUPLICATE_REFUND',
            { refund_id: existing.refund_id, refund_status: 'PENDING' }
          );
        }
      } else {
        throw createHttpError(
          `A refund is already PENDING for order ${existing.order_number}.`,
          409,
          'DUPLICATE_REFUND'
        );
      }
    }

    // Reconcile with Razorpay's existing refunds list for this payment to avoid issuing duplicates across crashes/retries
    if (typeof fetchPaymentRefunds === 'function') {
      try {
        const listRes = await fetchPaymentRefunds(razorpayPaymentId);
        const existingGwRefund = Array.isArray(listRes?.items)
          ? listRes.items.find(
              (r) => r?.id && ['processed', 'pending', 'created'].includes(String(r.status || '').toLowerCase())
            )
          : null;

        if (existingGwRefund) {
          const mappedExisting = mapRazorpayRefundStatus(existingGwRefund.status);
          await syncRefundStateInDb(
            {
              orderId: existing.id,
              refundId: existingGwRefund.id,
              refundStatus: mappedExisting,
              refundAmount: Number(existingGwRefund.amount || paidInPaise) / 100,
              idempotencyKey: existing.refund_idempotency_key || `refund_${existing.id}_${razorpayPaymentId}`,
              actor,
            },
            { db }
          );
          throw createHttpError(
            `Razorpay already has a ${mappedExisting} refund (${existingGwRefund.id}) for payment ${razorpayPaymentId}.`,
            409,
            'DUPLICATE_REFUND',
            { refund_id: existingGwRefund.id, refund_status: mappedExisting }
          );
        }
      } catch (gwCheckErr) {
        if (gwCheckErr?.statusCode) throw gwCheckErr;
        console.warn('[Refund] Pre-flight payment refunds lookup warning:', gwCheckErr.message);
      }
    }

    const baseKey = `refund_${existing.id}_${razorpayPaymentId}`;
    const idempotencyKey =
      currentRefundStatus === 'FAILED'
        ? `${baseKey}_retry_${Date.now()}`.slice(0, 64)
        : baseKey.slice(0, 64);

    // Execute real refund call against Razorpay server-side API
    let gatewayRefund;
    try {
      gatewayRefund = await createRefund({
        paymentId: razorpayPaymentId,
        amountInPaise: paidInPaise,
        receipt: existing.order_number,
        idempotencyKey,
        notes: {
          order_id: existing.id,
          order_number: existing.order_number,
          reason: String(reason || '').slice(0, 200),
          actor_email: actor?.email || 'admin',
        },
      });
    } catch (gwErr) {
      await syncRefundStateInDb(
        {
          orderId: existing.id,
          refundId: existing.refund_id || null,
          refundStatus: 'FAILED',
          refundAmount: 0,
          failureReason: gwErr?.message || 'Razorpay refund initiation failed',
          idempotencyKey,
          actor,
        },
        { db }
      );
      throw createHttpError(
        `Razorpay refund request failed: ${gwErr.message}`,
        gwErr?.statusCode && gwErr.statusCode >= 400 && gwErr.statusCode < 500 ? 400 : 502,
        'REFUND_GATEWAY_ERROR'
      );
    }

    if (!gatewayRefund?.id || !String(gatewayRefund.id).startsWith('rfnd_')) {
      await syncRefundStateInDb(
        {
          orderId: existing.id,
          refundId: null,
          refundStatus: 'FAILED',
          refundAmount: 0,
          failureReason: 'Razorpay returned an invalid refund response without a refund ID.',
          idempotencyKey,
          actor,
        },
        { db }
      );
      throw createHttpError(
        'Razorpay did not return a valid refund ID.',
        502,
        'INVALID_REFUND_RESPONSE'
      );
    }

    const mappedStatus = mapRazorpayRefundStatus(gatewayRefund.status);
    const refundedInInr = Number(gatewayRefund.amount ?? paidInPaise) / 100;

    await syncRefundStateInDb(
      {
        orderId: existing.id,
        refundId: gatewayRefund.id,
        refundStatus: mappedStatus,
        refundAmount: refundedInInr,
        failureReason: mappedStatus === 'FAILED' ? 'Razorpay marked refund status as failed.' : null,
        idempotencyKey,
        actor,
      },
      { db }
    );

    if (mappedStatus === 'FAILED') {
      throw createHttpError(
        `Razorpay refund ${gatewayRefund.id} failed.`,
        502,
        'REFUND_FAILED_AT_GATEWAY'
      );
    }

    const order = await fetchAdminOrderById(existing.id, { db });
    return {
      success: true,
      refundId: gatewayRefund.id,
      refundStatus: mappedStatus,
      refundAmount: refundedInInr,
      order,
    };
  })();

  inFlightRefunds.set(key, execPromise);
  try {
    return await execPromise;
  } finally {
    if (inFlightRefunds.get(key) === execPromise) {
      inFlightRefunds.delete(key);
    }
  }
}

export async function syncRefundStateInDb(
  {
    orderId,
    refundId = null,
    refundStatus,
    refundAmount = 0,
    failureReason = null,
    idempotencyKey = null,
    actor = null,
  },
  { db = serverSupabase } = {}
) {
  const { data: rpcData, error: rpcErr } = await db.rpc('sync_online_order_refund', {
    p_order_id: orderId,
    p_refund_id: refundId,
    p_refund_status: refundStatus,
    p_refund_amount: refundAmount,
    p_failure_reason: failureReason,
    p_idempotency_key: idempotencyKey,
    p_actor_id: actor?.id || null,
    p_actor_email: actor?.email || null,
  });

  if (rpcErr) {
    if (isRpcUnavailableError(rpcErr)) {
      console.error(
        '[OrderManagement] CRITICAL: sync_online_order_refund RPC unavailable. Apply supabase/migrations/20261203_order_management_fulfillment_and_refunds.sql.',
        rpcErr
      );
      throw createHttpError(
        'Refund synchronization RPC is unavailable. Apply the order management database migration.',
        503,
        'RPC_UNAVAILABLE'
      );
    }
    throw createHttpError(`Failed to sync refund status: ${rpcErr.message}`, 500, 'RPC_ERROR');
  }

  return rpcData;
}

/**
 * Handles Razorpay refund.created, refund.processed, and refund.failed webhook retries safely.
 */
export async function handleRazorpayRefundWebhook(
  { eventType, refundEntity },
  { db = serverSupabase } = {}
) {
  const refundId = refundEntity?.id;
  const paymentId = refundEntity?.payment_id;

  if (!refundId || !String(refundId).startsWith('rfnd_') || !paymentId || !String(paymentId).startsWith('pay_')) {
    throw createHttpError('Webhook refund event missing valid rfnd_... or pay_... ID.', 400, 'INVALID_WEBHOOK_REFUND');
  }

  let { data: dbOrder, error: findErr } = await db
    .from('online_orders')
    .select('id, order_number, grand_total, payment_status, refund_status, refund_id, razorpay_payment_id')
    .eq('razorpay_payment_id', paymentId)
    .maybeSingle();

  if (!dbOrder && !findErr) {
    const { data: payRow } = await db
      .from('payments')
      .select('online_order_id')
      .eq('razorpay_payment_id', paymentId)
      .maybeSingle();

    if (payRow?.online_order_id) {
      const res = await db
        .from('online_orders')
        .select('id, order_number, grand_total, payment_status, refund_status, refund_id, razorpay_payment_id')
        .eq('id', payRow.online_order_id)
        .maybeSingle();
      dbOrder = res.data;
      findErr = res.error;
    }
  }

  if (findErr) {
    throw createHttpError(`Database error looking up order for refund webhook: ${findErr.message}`, 500, 'DB_ERROR');
  }

  if (!dbOrder) {
    throw createHttpError(`Order not found for Razorpay payment ${paymentId}.`, 500, 'ORDER_NOT_FOUND_RETRY');
  }

  if (dbOrder.razorpay_payment_id && dbOrder.razorpay_payment_id !== paymentId) {
    throw createHttpError(
      `Webhook refund payment_id (${paymentId}) mismatches order payment (${dbOrder.razorpay_payment_id}).`,
      400,
      'PAYMENT_MISMATCH'
    );
  }

  const paidPaise = Math.round(Number(dbOrder.grand_total || 0) * 100);
  const refundPaise = Math.round(Number(refundEntity.amount ?? paidPaise));
  if (refundPaise <= 0 || (paidPaise > 0 && refundPaise > paidPaise)) {
    throw createHttpError(
      `Webhook refund amount (${refundPaise} paise) invalid for paid amount (${paidPaise} paise).`,
      400,
      'INVALID_REFUND_AMOUNT'
    );
  }

  let mappedStatus;
  if (eventType === 'refund.processed') {
    mappedStatus = 'PROCESSED';
  } else if (eventType === 'refund.failed') {
    mappedStatus = 'FAILED';
  } else {
    mappedStatus = mapRazorpayRefundStatus(refundEntity.status || 'pending');
  }

  const failureReason =
    mappedStatus === 'FAILED'
      ? refundEntity?.notes?.reason || refundEntity?.speed_processed || 'Razorpay refund failed'
      : null;

  const syncRes = await syncRefundStateInDb(
    {
      orderId: dbOrder.id,
      refundId,
      refundStatus: mappedStatus,
      refundAmount: refundPaise / 100,
      failureReason,
      actor: null,
    },
    { db }
  );

  return {
    status: 'ok',
    event: eventType,
    refundId,
    refundStatus: syncRes?.refund_status || mappedStatus,
    alreadyProcessed: Boolean(syncRes?.already_processed),
  };
}
