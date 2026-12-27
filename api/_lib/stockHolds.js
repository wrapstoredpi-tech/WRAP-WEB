// Checkout stock holds and the automatic refund when stock runs out after
// payment. Database side: supabase/migrations/20261226_checkout_stock_holds.sql.
//
// Everything here works before that migration is applied: a missing function
// means "no holds" and the old behaviour (order stays PENDING) is kept.

import { serverSupabase } from './supabase.js';
import { initiateOrderRefund } from './orderManagement.js';

export const HOLD_MINUTES = 15;

function httpError(message, statusCode, code, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

export function isMissingFunctionError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    (msg.includes('function') && msg.includes('does not exist'))
  );
}

/** True when finalize refused the order because the stock is no longer there. */
export function isOutOfStockFinalizeError(errOrMessage) {
  const msg = String(errOrMessage?.message ?? errOrMessage ?? '').toLowerCase();
  return msg.includes('insufficient') && msg.includes('stock');
}

// Finalize messages for a product the shop hid, paused or removed while the
// customer was paying (finalize_online_order_payment and sell_combo wording).
const UNAVAILABLE_PATTERNS = [
  /is inactive and cannot be fulfilled/,
  /is not enabled for online fulfillment/,
  /is not approved for online sale/,
  /is inactive or unapproved/,
  /is not visible for online sales/,
  /not found in inventory/,
  /product not found:/,
];

/**
 * Why finalize could not fulfil a paid order, or null when it is some other
 * error. 'sold_out': the stock is gone. 'unavailable': the product was hidden,
 * paused or removed while the customer was paying.
 */
export function unfulfillableReason(errOrMessage) {
  if (isOutOfStockFinalizeError(errOrMessage)) return 'sold_out';
  const msg = String(errOrMessage?.message ?? errOrMessage ?? '').toLowerCase();
  if (UNAVAILABLE_PATTERNS.some((re) => re.test(msg))) return 'unavailable';
  return null;
}

const CANCEL_REASONS = {
  sold_out: 'Sold out while the customer was paying. Refunded in full automatically.',
  unavailable: 'An item became unavailable while the customer was paying. Refunded in full automatically.',
  cancelled: 'Payment arrived after the order was cancelled. Refunded in full automatically.',
};

const CUSTOMER_LEADS = {
  sold_out: 'Sorry, an item in your order sold out while you were paying.',
  unavailable: 'Sorry, an item in your order stopped being available while you were paying.',
  cancelled: 'This order was cancelled before your payment came through.',
};

function formatInr(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function holdUnavailableMessage(result = {}) {
  const name = result.product_name ? `"${result.product_name}"` : 'an item in your bag';
  const available = Number(result.available);
  if (Number.isFinite(available) && available > 0) {
    return `Only ${available} of ${name} can be ordered right now: other customers are paying for the rest. Lower the quantity, or try again in about ${HOLD_MINUTES} minutes.`;
  }
  return `Sorry, someone else is paying for the last ${name} right now. If their payment doesn't go through it frees up within ${HOLD_MINUTES} minutes.`;
}

export function refundCustomerMessage({ kind = 'sold_out', orderNumber, amount, refundStarted }) {
  const lead = CUSTOMER_LEADS[kind] || CUSTOMER_LEADS.sold_out;
  const ref = orderNumber
    ? kind === 'cancelled'
      ? ` (order ${orderNumber})`
      : ` Order ${orderNumber} has been cancelled.`
    : '';
  const sentence = kind === 'cancelled' ? `${lead.replace(/\.$/, '')}${ref}.` : `${lead}${ref}`;
  if (refundStarted) {
    return `${sentence} We have refunded ${formatInr(amount)} in full; it usually reaches your account in 5 to 7 working days.`;
  }
  return `${sentence} Your ${formatInr(amount)} will be refunded in full by our team within 24 hours.`;
}

export function outOfStockCustomerMessage(args) {
  return refundCustomerMessage({ ...args, kind: 'sold_out' });
}

/** Error code the checkout page and webhook look for: the payment is being refunded. */
export function refundedErrorCode(kind) {
  return kind === 'sold_out' ? 'OUT_OF_STOCK_REFUNDED' : 'PAYMENT_REFUNDED';
}

export function isRefundedErrorCode(code) {
  return code === 'OUT_OF_STOCK_REFUNDED' || code === 'PAYMENT_REFUNDED';
}

/**
 * Holds the order's units while the customer pays.
 * Returns { held, skipped }. Throws a 409 (HOLD_UNAVAILABLE) when another
 * customer already holds the stock.
 */
export async function holdOrderStock(orderId, { db = serverSupabase, minutes = HOLD_MINUTES } = {}) {
  const { data, error } = await db.rpc('hold_online_order_stock', {
    p_order_id: orderId,
    p_minutes: minutes,
  });

  if (error) {
    if (isMissingFunctionError(error)) {
      return { held: false, skipped: 'not_installed' };
    }
    // Do not block a sale on an unexpected hold error: payment finalization
    // still checks stock, and refunds automatically if it is gone.
    console.error('[StockHold] hold_online_order_stock failed, continuing without a hold:', error);
    return { held: false, skipped: 'error' };
  }

  if (data?.success) {
    return { held: true, extended: Boolean(data.extended), expiresAt: data.expires_at || null };
  }

  if (data?.error === 'not_enough_free_stock') {
    throw httpError(holdUnavailableMessage(data), 409, 'HOLD_UNAVAILABLE', { hold: data });
  }

  console.warn('[StockHold] hold refused, continuing without a hold:', data?.error);
  return { held: false, skipped: data?.error || 'refused' };
}

/**
 * Payment captured, but finalize found the stock gone. Cancel the order
 * (recorded as paid), then refund the customer in full.
 *
 * Returns null when the database part is not installed, so the caller can
 * keep its old behaviour. Otherwise returns
 * { orderNumber, amount, refundStarted, refundId, alreadyCancelled }.
 */
export async function cancelAndRefundOutOfStockOrder(
  { order, razorpayOrderId, razorpayPaymentId, paymentMethod = 'Online', reason = null, kind = 'sold_out' },
  { db = serverSupabase, refundOrder = initiateOrderRefund } = {}
) {
  const { data, error } = await db.rpc('cancel_paid_order_out_of_stock', {
    p_order_id: order.id,
    p_razorpay_order_id: razorpayOrderId,
    p_razorpay_payment_id: razorpayPaymentId,
    p_payment_method: paymentMethod,
    p_reason: reason || CANCEL_REASONS[kind] || null,
  });

  if (error) {
    if (isMissingFunctionError(error)) return null;
    throw httpError(`Could not cancel sold-out order: ${error.message}`, 500, 'OUT_OF_STOCK_CANCEL_FAILED');
  }
  if (!data?.success) {
    throw httpError(
      `Could not cancel sold-out order: ${data?.error || 'refused'}`,
      409,
      'OUT_OF_STOCK_CANCEL_REFUSED'
    );
  }

  const orderNumber = data.order_number || order.order_number || null;
  const amount = Number(order.grand_total || 0);
  const existingRefund = String(data.refund_status || 'NONE').toUpperCase();

  if (existingRefund === 'PENDING' || existingRefund === 'PROCESSED') {
    return { orderNumber, amount, refundStarted: true, refundId: null, alreadyCancelled: true };
  }

  try {
    const refund = await refundOrder(
      {
        orderId: order.id,
        reason: CANCEL_REASONS[kind] || CANCEL_REASONS.sold_out,
        actor: null,
      },
      { db }
    );
    return {
      orderNumber,
      amount,
      refundStarted: true,
      refundId: refund?.refundId || null,
      alreadyCancelled: Boolean(data.already_cancelled),
    };
  } catch (refundErr) {
    // Someone (the webhook or verify-payment) already started it.
    if (refundErr?.code === 'DUPLICATE_REFUND') {
      return { orderNumber, amount, refundStarted: true, refundId: null, alreadyCancelled: true };
    }
    console.error(
      `[StockHold] CRITICAL: order ${orderNumber} (${kind}) could not be fulfilled after payment ${razorpayPaymentId} and the automatic refund failed. Refund it from the admin Orders page.`,
      refundErr
    );
    return {
      orderNumber,
      amount,
      refundStarted: false,
      refundId: null,
      alreadyCancelled: Boolean(data.already_cancelled),
      refundError: refundErr?.message || String(refundErr),
    };
  }
}

/** Units per product an order holds: standalone lines plus each combo's components. */
export function heldItemsFromCart(verifiedItems = []) {
  const byProduct = new Map();
  for (const it of verifiedItems) {
    const qty = Number(it?.quantity) || 0;
    if (qty <= 0) continue;
    if (it.is_combo) {
      for (const c of it.combo_components || []) {
        const per = Math.max(1, Number(c?.qty_per_combo ?? c?.quantity ?? 1) || 1);
        if (c?.product_id) byProduct.set(c.product_id, (byProduct.get(c.product_id) || 0) + per * qty);
      }
    } else if (it.product_id) {
      byProduct.set(it.product_id, (byProduct.get(it.product_id) || 0) + qty);
    }
  }
  return [...byProduct.entries()].map(([productId, quantity]) => ({ productId, quantity }));
}
