import { getRazorpayKeys, createRazorpayOrder } from '../_lib/razorpay.js';
import {
  validateAndCalculateCart,
  findOrCreatePendingOrder,
  linkRazorpayOrder,
  buildShippingAddress,
} from '../_lib/orders.js';
import { checkRateLimit, sendRateLimited } from '../_lib/rateLimit.js';
import { serverSupabase } from '../_lib/supabase.js';
import { validateCouponForCart } from '../_lib/coupons.js';
import { holdOrderStock, heldItemsFromCart, HOLD_MINUTES } from '../_lib/stockHolds.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PINCODE_REGEX = /^\d{6}$/;

// Units one connection can have set aside for it while it pays. Past this the
// order still goes through, only without a hold: payment checks the stock again
// and refunds if it is gone.
export const HOLD_UNITS_PER_CALLER = 40;

function buildCreateOrderFingerprint({
  verifiedOnlineUserId,
  cleanPhone,
  cleanEmail,
  shippingAddress,
  items,
  explicitKey,
}) {
  const canonicalItems = (items || [])
    .map((it) => ({
      id: it?.productId || it?.product?.id || it?.id || '',
      isCombo: Boolean(it?.is_combo || it?.product?.is_combo),
      qty: Number(it?.quantity) || 0,
      model: String(it?.selected_model || it?.mobile_model || it?.product?.mobile_model || '').trim().toLowerCase(),
      color: String(it?.selected_color || it?.color || '').trim().toLowerCase(),
      customImage: it?.custom_image_path ? String(it.custom_image_path) : null,
    }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  return JSON.stringify({
    key: explicitKey ? String(explicitKey).trim() : null,
    user: verifiedOnlineUserId || null,
    phone: cleanPhone,
    email: cleanEmail || null,
    address: shippingAddress,
    items: canonicalItems,
  });
}

export function createOrderHandler({
  db = serverSupabase,
  createRzpOrder = createRazorpayOrder,
  getRzpKeys = getRazorpayKeys,
  rateLimiter = checkRateLimit,
  holdStock = holdOrderStock,
} = {}) {
  const inFlightOrders = new Map();

  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    // 0. Rate limiting protection
    const rate = await rateLimiter(req, { name: 'create-order', limit: 40, windowMs: 10 * 60000, db });
    if (rate.isRateLimited) {
      return sendRateLimited(res, rate, 'Too many order attempts. Please wait a few minutes before trying again.');
    }

    try {
      const { contact, delivery, items, idempotencyKey } = req.body || {};

      // 1. Strict Customer & Delivery Validation
      const cleanName = String(contact?.name || '').trim();
      const cleanPhone = String(contact?.phone || '').replace(/\D/g, '');
      const cleanEmail = String(contact?.email || '').trim().toLowerCase();
      const cleanAddress = String(delivery?.address || '').trim();
      const cleanCity = String(delivery?.city || '').trim();
      const cleanPincode = String(delivery?.pincode || '').trim();

      if (cleanName.length < 2 || cleanName.length > 120) {
        return res.status(400).json({ error: 'Valid customer name (2-120 characters) is required.' });
      }
      if (cleanPhone.length < 10 || cleanPhone.length > 15) {
        return res.status(400).json({ error: 'Valid 10-digit customer phone number is required.' });
      }
      if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({ error: 'Valid customer email address is required.' });
      }
      if (!cleanAddress || !cleanCity || !PINCODE_REGEX.test(cleanPincode)) {
        return res.status(400).json({ error: 'Complete delivery address, city, and 6-digit pincode are required.' });
      }
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Cart items cannot be empty.' });
      }

      // 2. Customer Authentication Validation (Server-side)
      let verifiedOnlineUserId = null;
      let verifiedCustomerEmail = null;

      const authHeader = req.headers?.authorization || req.headers?.Authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        try {
          const { data: { user }, error: authErr } = await db.auth.getUser(token);
          if (!authErr && user) {
            verifiedCustomerEmail = user.email;
            const { data: onlineUser } = await db
              .from('online_user')
              .select('id, email, phone, full_name')
              .eq('id', user.id)
              .maybeSingle();

            if (onlineUser) {
              verifiedOnlineUserId = onlineUser.id;
            }
          }
        } catch (authEx) {
          console.warn('[create-order] Auth token check note:', authEx.message);
        }
      }

      const effectiveEmail = (verifiedCustomerEmail || cleanEmail || '').trim().toLowerCase() || null;
      const headerIdemKey = req.headers?.['idempotency-key'] || req.headers?.['Idempotency-Key'] || idempotencyKey;
      const previewAddress = buildShippingAddress(
        { address: cleanAddress, city: cleanCity, pincode: cleanPincode },
        String(delivery?.state || 'Tamil Nadu').trim() || 'Tamil Nadu'
      );

      const inFlightKey = buildCreateOrderFingerprint({
        verifiedOnlineUserId,
        cleanPhone,
        cleanEmail: effectiveEmail,
        shippingAddress: previewAddress,
        items,
        explicitKey: headerIdemKey,
      });

      let workPromise = inFlightOrders.get(inFlightKey);
      if (!workPromise) {
        workPromise = (async () => {
          // 3. Fetch and calculate prices & availability securely from Supabase
          const validatedCart = await validateAndCalculateCart(items, delivery.state, { db });

          let appliedCoupon = null;
          let finalGrandTotal = validatedCart.grandTotal;
          const rawCouponCode = req.body?.couponCode;
          if (rawCouponCode && String(rawCouponCode).trim()) {
            const couponResult = await validateCouponForCart(
              { code: rawCouponCode, items, state: delivery.state },
              { db, cartCalculator: async () => validatedCart }
            );
            if (!couponResult.valid) {
              const err = new Error(couponResult.error || 'Invalid coupon code.');
              err.statusCode = 400;
              throw err;
            }
            appliedCoupon = {
              id: couponResult.coupon.id,
              code: couponResult.coupon.code,
              discountAmount: couponResult.discountAmount,
              shippingFee: couponResult.shippingFee,
              grandTotal: couponResult.grandTotal,
            };
            finalGrandTotal = couponResult.grandTotal;
          }

          if (finalGrandTotal <= 0) {
            const err = new Error('Calculated payable amount must be greater than zero.');
            err.statusCode = 400;
            throw err;
          }

          // 4. Reuse matching recent PENDING order or create a fresh PENDING order (zero stock deduction)
          const orderContact = {
            name: cleanName,
            phone: cleanPhone,
            email: effectiveEmail,
          };

          const { dbOrder, reused } = await findOrCreatePendingOrder(
            {
              contact: orderContact,
              delivery: {
                ...delivery,
                address: cleanAddress,
                city: cleanCity,
                pincode: cleanPincode,
              },
              validatedCart,
              onlineUserId: verifiedOnlineUserId,
              coupon: appliedCoupon,
            },
            { db }
          );

          // 4b. Hold the stock while the customer pays, so two people can't
          //     pay for the last piece. Tell the second one now, not after paying.
          let holdResult = null;
          try {
            const units = heldItemsFromCart(validatedCart.verifiedItems).reduce((sum, it) => sum + it.quantity, 0);
            const holdAllowance = await rateLimiter(req, {
              name: 'hold-units',
              limit: HOLD_UNITS_PER_CALLER,
              windowMs: HOLD_MINUTES * 60000,
              cost: Math.max(1, units),
              db,
            });
            holdResult = holdAllowance.isRateLimited
              ? { held: false, skipped: 'hold_allowance_used' }
              : await holdStock(dbOrder.id, { db });
          } catch (holdErr) {
            if (!reused) {
              await db.from('online_orders').delete().eq('id', dbOrder.id);
            }
            throw holdErr;
          }

          const amountInPaise = Math.round(finalGrandTotal * 100);
          let razorpayOrderId = dbOrder.razorpay_order_id || null;
          let razorpayAmount = amountInPaise;

          // 5. Create Order on Razorpay API only if pending DB order does not already have one linked
          if (!razorpayOrderId) {
            let rzpOrder;
            try {
              rzpOrder = await createRzpOrder({
                amountInPaise,
                currency: 'INR',
                receipt: dbOrder.order_number,
                notes: {
                  internal_order_id: dbOrder.id,
                  order_number: dbOrder.order_number,
                  online_user_id: verifiedOnlineUserId || 'guest',
                  customer_name: orderContact.name,
                  customer_phone: orderContact.phone,
                  customer_email: orderContact.email || '',
                },
              });
            } catch (rzpErr) {
              if (!reused) {
                await db.from('online_orders').delete().eq('id', dbOrder.id);
              }
              throw rzpErr;
            }

            razorpayOrderId = rzpOrder.id;
            razorpayAmount = rzpOrder.amount ?? amountInPaise;

            // 6. Associate Razorpay Order ID with Internal Order (Strict, rollback new order on failure)
            try {
              await linkRazorpayOrder(dbOrder.id, razorpayOrderId, { db });
            } catch (linkErr) {
              console.error('[create-order] Critical: linkRazorpayOrder failed:', linkErr.message);
              if (!reused) {
                await db.from('online_orders').delete().eq('id', dbOrder.id);
              }
              throw new Error(`Failed to associate payment gateway session: ${linkErr.message}`);
            }
          }

          const { keyId } = getRzpKeys();

          return {
            success: true,
            reused: Boolean(reused && dbOrder.razorpay_order_id),
            keyId,
            razorpayOrderId,
            orderId: dbOrder.id,
            orderNumber: dbOrder.order_number,
            amount: razorpayAmount,
            currency: 'INR',
            subtotal: validatedCart.subtotal,
            offerDiscount: validatedCart.offerDiscount || 0,
            appliedOffers: validatedCart.appliedOffers || [],
            couponDiscount: appliedCoupon?.discountAmount || 0,
            shippingFee: appliedCoupon ? appliedCoupon.shippingFee : validatedCart.shippingFee,
            total: finalGrandTotal,
            // What this checkout holds, so the customer's own bag doesn't show it as sold out
            holdExpiresAt: holdResult?.held ? holdResult.expiresAt || null : null,
            heldItems: holdResult?.held ? heldItemsFromCart(validatedCart.verifiedItems) : [],
            contact: {
              name: cleanName,
              email: cleanEmail || '',
              phone: cleanPhone,
            },
          };
        })().finally(() => {
          inFlightOrders.delete(inFlightKey);
        });

        inFlightOrders.set(inFlightKey, workPromise);
      }

      const payload = await workPromise;
      return res.status(200).json(payload);
    } catch (err) {
      const status = err?.statusCode || 500;
      console.error('[API create-order] Error creating order:', err);
      return res.status(status).json({
        error: err.message || 'An unexpected error occurred while creating order.',
      });
    }
  };
}

export default createOrderHandler();
