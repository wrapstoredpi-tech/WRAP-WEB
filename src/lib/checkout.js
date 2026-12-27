/**
 * src/lib/checkout.js
 * ───────────────────
 * Checkout and order tracking service connected live to Supabase.
 * Payment is online only via Razorpay (UPI, card, net banking, wallet).
 * Orders, stock and payments are written only by the server API (/api).
 */

import { supabase } from './supabase.js';

const LOCAL_STORAGE_ORDERS_KEY = 'wrapstore_orders_v2';

export const ORDER_STATUS_STEPS = [
  'Awaiting payment',
  'Payment received',
  'Processing',
  'Packed',
  'Shipped',
  'Delivered',
];

export const ADMIN_FULFILLMENT_TRANSITIONS = {
  CONFIRMED: 'PACKED',
  PROCESSING: 'PACKED',
  PACKED: 'SHIPPED',
  READY_FOR_PICKUP: 'SHIPPED',
  SHIPPED: 'DELIVERED',
};

export function getAllowedNextFulfillmentStatus(orderStatus, paymentStatus) {
  const pay = String(paymentStatus || 'PENDING').trim().toUpperCase();
  const status = String(orderStatus || 'PENDING').trim().toUpperCase();
  if (pay !== 'PAID') return null;
  return ADMIN_FULFILLMENT_TRANSITIONS[status] || null;
}

export function canCancelOrderInAdmin(orderStatus) {
  const status = String(orderStatus || 'PENDING').trim().toUpperCase();
  return ['PENDING', 'CONFIRMED', 'PROCESSING', 'PACKED', 'READY_FOR_PICKUP'].includes(status);
}

export function filterAdminOrders(
  orders = [],
  { search = '', orderStatus = 'ALL', paymentStatus = 'ALL', dateFrom = '', dateTo = '' } = {}
) {
  let result = Array.isArray(orders) ? [...orders] : [];

  if (orderStatus && orderStatus !== 'ALL') {
    const targetOrderStatus = String(orderStatus).trim().toUpperCase();
    result = result.filter(
      (o) => String(o.order_status || o.status || '').trim().toUpperCase() === targetOrderStatus
    );
  }

  if (paymentStatus && paymentStatus !== 'ALL') {
    const targetPaymentStatus = String(paymentStatus).trim().toUpperCase();
    result = result.filter(
      (o) => String(o.payment_status || 'PENDING').trim().toUpperCase() === targetPaymentStatus
    );
  }

  if (dateFrom) {
    const startMs = new Date(`${dateFrom}T00:00:00.000Z`).getTime();
    if (!Number.isNaN(startMs)) {
      result = result.filter((o) => {
        const createdMs = new Date(o.createdAt || o.created_at || 0).getTime();
        return createdMs >= startMs;
      });
    }
  }

  if (dateTo) {
    const endMs = new Date(`${dateTo}T23:59:59.999Z`).getTime();
    if (!Number.isNaN(endMs)) {
      result = result.filter((o) => {
        const createdMs = new Date(o.createdAt || o.created_at || 0).getTime();
        return createdMs <= endMs;
      });
    }
  }

  const q = String(search || '').trim().toLowerCase();
  if (q) {
    result = result.filter((o) => {
      const fields = [
        o.order_number,
        o.orderId,
        o.contact?.name,
        o.customer_name,
        o.contact?.phone,
        o.customer_phone,
        o.contact?.email,
        o.customer_email,
        o.payment_reference,
        o.razorpay_payment_id,
        o.razorpay_order_id,
        o.tracking_number,
        o.delivery?.city,
        o.shipping_address,
      ];
      if (fields.some((val) => String(val || '').toLowerCase().includes(q))) {
        return true;
      }
      return (o.items || []).some((it) => String(it.name || it.product_name || '').toLowerCase().includes(q));
    });
  }

  return result;
}

async function getClientAuthHeaders() {
  try {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) {
      return { Authorization: `Bearer ${data.session.access_token}` };
    }
  } catch (e) {
    // guest user
  }
  return {};
}

/**
 * Loads the official Razorpay Checkout.js script dynamically if not already on window.
 */
export function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve(false);
    if (window.Razorpay) return resolve(true);

    const existingScript = document.getElementById('razorpay-checkout-js');
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(true));
      existingScript.addEventListener('error', () => resolve(false));
      return;
    }

    const script = document.createElement('script');
    script.id = 'razorpay-checkout-js';
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

/**
 * Calls backend POST /api/razorpay/create-order to validate cart, compute prices server-side,
 * insert internal order and create Razorpay order.
 * Forwards current Supabase session token when authenticated.
 */
export async function createRazorpayCheckoutOrder(orderPayload) {
  const authHeaders = await getClientAuthHeaders();
  const response = await fetch('/api/razorpay/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(orderPayload),
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.error || 'Failed to initialize payment with Razorpay.');
  }

  return data;
}

/**
 * Calls backend POST /api/razorpay/verify-payment to securely verify signature,
 * confirm payment with Razorpay server-side API, mark order PAID and deduct stock.
 * Forwards current Supabase session token when authenticated.
 */
export async function verifyRazorpayPayment(paymentDetails) {
  const authHeaders = await getClientAuthHeaders();
  const response = await fetch('/api/razorpay/verify-payment', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(paymentDetails),
  });

  const data = await response.json();
  // Authorised but not captured yet: not a failure, the caller waits for it.
  if (response.ok && data.pending) {
    return data;
  }
  if (!response.ok || !data.success) {
    const err = new Error(data.error || 'Payment verification failed on server.');
    if (data.code) err.code = data.code;
    throw err;
  }

  // Hydrate local storage with the verified order so it immediately appears in My Orders
  if (data.order && typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function') {
    try {
      const existingOrders = JSON.parse(window.localStorage.getItem(LOCAL_STORAGE_ORDERS_KEY) || '[]');
      const filtered = existingOrders.filter((o) => o.id !== data.order.id && o.orderId !== data.order.orderId);
      filtered.unshift(data.order);
      window.localStorage.setItem(LOCAL_STORAGE_ORDERS_KEY, JSON.stringify(filtered));
    } catch (e) {
      console.warn('Could not save verified order to localStorage:', e);
    }
  }

  return data;
}

/**
 * Secure order lookup helper used by OrderConfirmation and tracking.
 */
export async function fetchConfirmedOrder({ orderId, orderNumber, phone }) {
  const authHeaders = await getClientAuthHeaders();
  const response = await fetch('/api/orders/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({ orderId, orderNumber, phone }),
  });

  const data = await response.json();
  if (!response.ok || !data.success) {
    throw new Error(data.error || 'Could not retrieve verified order details.');
  }

  return data.order;
}

export function mapDbStatusToDisplay(dbStatus, paymentStatus) {
  const s = (dbStatus || '').toUpperCase();
  if (s === 'CANCELLED') return 'Cancelled';
  if (s === 'RETURNED') return 'Returned';
  if (s === 'DELIVERED') return 'Delivered';
  if (s === 'SHIPPED') return 'Shipped';
  if (s === 'PACKED' || s === 'READY_FOR_PICKUP') return 'Packed';
  if (s === 'PROCESSING') return 'Processing';
  if (s === 'CONFIRMED' || paymentStatus === 'PAID') return 'Payment received';
  return 'Awaiting payment';
}

export async function trackOrder(orderId, phone) {
  const cleanOrderId = (orderId || '').trim();
  const cleanPhone = (phone || '').trim().replace(/\D/g, '');

  if (!cleanOrderId) {
    return {
      success: false,
      message: 'Please enter a valid order number.',
    };
  }

  // 1. Query secure server-side endpoint /api/orders/lookup
  try {
    const authHeaders = await getClientAuthHeaders();
    const res = await fetch('/api/orders/lookup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        orderNumber: cleanOrderId,
        orderId: cleanOrderId,
        phone: cleanPhone,
      }),
    });

    const data = await res.json();
    if (res.ok && data.success && data.order) {
      const ord = data.order;
      const displayStatus = mapDbStatusToDisplay(ord.order_status || ord.status, ord.payment_status);
      return {
        success: true,
        order: {
          ...ord,
          status: displayStatus,
        },
        status: displayStatus,
        allSteps: ORDER_STATUS_STEPS,
      };
    }
    return {
      success: false,
      message: data.error || 'No order found with this order number and phone number.',
    };
  } catch (apiErr) {
    console.warn('API order lookup error:', apiErr.message);
  }

  return {
    success: false,
    message: 'No order found with this order number and phone number.',
  };
}

/**
 * Fetches authenticated customer's own order history directly from server-side Supabase lookup.
 */
export async function fetchCustomerOrderHistory() {
  const authHeaders = await getClientAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error('Authentication required to view order history.');
  }

  const res = await fetch('/api/orders/lookup', {
    method: 'GET',
    headers: {
      ...authHeaders,
    },
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Unable to load customer order history.');
  }
  return data.orders || [];
}

/**
 * Cancels an unpaid PENDING customer order owned by the signed-in user.
 */
export async function cancelCustomerPendingOrder({ orderId, reason }) {
  const authHeaders = await getClientAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new Error('Please sign in to cancel your order.');
  }

  const res = await fetch('/api/orders/lookup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      action: 'cancel',
      orderId,
      reason,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Unable to cancel order.');
  }
  return data;
}

/**
 * Admin order management API clients (backed by Supabase via /api/admin/orders & /api/razorpay/refund).
 */
export async function fetchAdminOrders({ search = '', orderStatus = 'ALL', paymentStatus = 'ALL', dateFrom = '', dateTo = '' } = {}) {
  const authHeaders = await getClientAuthHeaders();
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (orderStatus && orderStatus !== 'ALL') params.set('orderStatus', orderStatus);
  if (paymentStatus && paymentStatus !== 'ALL') params.set('paymentStatus', paymentStatus);
  if (dateFrom) params.set('dateFrom', dateFrom);
  if (dateTo) params.set('dateTo', dateTo);

  const qs = params.toString();
  const res = await fetch(`/api/admin/orders${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    headers: {
      ...authHeaders,
    },
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to load admin orders from Supabase.');
  }
  return data.orders || [];
}

export async function transitionAdminOrderStatus({
  orderId,
  targetStatus,
  trackingNumber = null,
  courierName = null,
  trackingUrl = null,
  note = null,
}) {
  const authHeaders = await getClientAuthHeaders();
  const res = await fetch('/api/admin/orders', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      action: 'update_status',
      orderId,
      targetStatus,
      trackingNumber,
      courierName,
      trackingUrl,
      note,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to update fulfillment status.');
  }
  return data;
}

export async function saveAdminOrderTracking({ orderId, trackingNumber, courierName, trackingUrl }) {
  const authHeaders = await getClientAuthHeaders();
  const res = await fetch('/api/admin/orders', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      action: 'update_tracking',
      orderId,
      trackingNumber,
      courierName,
      trackingUrl,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to save tracking details.');
  }
  return data;
}

export async function cancelAdminOrder({ orderId, reason, initiateRefund = false }) {
  const authHeaders = await getClientAuthHeaders();
  const res = await fetch('/api/admin/orders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      action: 'cancel',
      orderId,
      reason,
      initiateRefund,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to cancel order.');
  }
  return data;
}

export async function initiateAdminRazorpayRefund({ orderId, amount = null, reason = '' }) {
  const authHeaders = await getClientAuthHeaders();
  const res = await fetch('/api/razorpay/refund', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      orderId,
      ...(amount !== null && amount !== undefined ? { amount } : {}),
      reason,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Failed to initiate Razorpay refund.');
  }
  return data;
}
