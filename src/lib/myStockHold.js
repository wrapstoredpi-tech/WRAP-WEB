/**
 * Remembers the pieces this browser's own checkout is holding while the
 * customer pays (see api/_lib/stockHolds.js). The shop shows held pieces as
 * taken, so without this the customer's own bag would say "out of stock" for
 * up to 20 minutes after they close the payment window.
 */

const KEY = 'wrapstore_my_stock_hold_v1';

function read() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const hold = JSON.parse(raw);
    if (!hold || typeof hold !== 'object' || !hold.items) return null;
    if (!hold.expiresAt || Date.parse(hold.expiresAt) <= Date.now()) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return hold;
  } catch {
    return null;
  }
}

/** Saves the hold returned by /api/razorpay/create-order (ignored when nothing was held). */
export function rememberMyStockHold(session) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const items = {};
    for (const it of session?.heldItems || []) {
      const qty = Number(it?.quantity) || 0;
      if (it?.productId && qty > 0) items[it.productId] = (items[it.productId] || 0) + qty;
    }
    if (!session?.holdExpiresAt || Object.keys(items).length === 0) return;
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ orderId: session.orderId || null, expiresAt: session.holdExpiresAt, items })
    );
  } catch {
    // storage full or blocked: the bag just won't add the held pieces back
  }
}

export function forgetMyStockHold() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Units of this product held by this browser's own unpaid checkout (0 when none or expired). */
export function myHeldQuantity(productId) {
  const hold = read();
  if (!hold || !productId) return 0;
  return Math.max(0, Number(hold.items[productId]) || 0);
}
