import { serverSupabase } from '../_lib/supabase.js';
import { resolveOptionalCustomerUser } from '../_lib/adminAuth.js';
import { checkRateLimit, sendRateLimited } from '../_lib/rateLimit.js';
import {
  isOrderOwnedByUser,
  sanitizeCustomerOrder,
  sanitizeGuestOrder,
  cancelOrderSafely,
} from '../_lib/orderManagement.js';

// One answer for "no such order" and "wrong mobile number", so the reply never
// says which order numbers exist.
const NOT_FOUND_MESSAGE =
  "We couldn't find an order with that order number and mobile number. Please check both and try again.";
const TOO_MANY_MESSAGE = 'Too many order searches. Please wait a while and try again, or sign in to see your orders.';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createOrderLookupHandler({
  db = serverSupabase,
  resolveUser = resolveOptionalCustomerUser,
  cancelOrder = cancelOrderSafely,
  rateLimiter = checkRateLimit,
} = {}) {
  return async function handler(req, res) {
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed. Use GET or POST.' });
    }

    try {
      const authenticatedUser = await resolveUser(req, { db });

      // GET /api/orders/lookup — Returns authenticated customer's own order history only
      if (req.method === 'GET') {
        if (!authenticatedUser?.id) {
          return res.status(401).json({ error: 'Authentication required to view order history.' });
        }

        const emailVerified = Boolean(
          authenticatedUser.email_confirmed_at ||
            authenticatedUser.app_metadata?.provider === 'google'
        );
        const userEmail = String(authenticatedUser.email || '').trim().toLowerCase();

        let query = db
          .from('online_orders')
          .select('*, online_order_items(*)')
          .order('created_at', { ascending: false });

        if (emailVerified && userEmail) {
          query = query.or(
            `online_user_id.eq.${authenticatedUser.id},customer_email.ilike.${userEmail}`
          );
        } else {
          query = query.eq('online_user_id', authenticatedUser.id);
        }

        const { data: rows, error: listErr } = await query;
        if (listErr) {
          throw new Error(`Failed to load customer orders: ${listErr.message}`);
        }

        const ownedOrders = (rows || []).filter((o) => isOrderOwnedByUser(o, authenticatedUser));
        const orderIds = ownedOrders.map((o) => o.id).filter(Boolean);
        const historyMap = new Map();

        if (orderIds.length > 0) {
          const { data: histRows, error: histErr } = await db
            .from('online_order_status_history')
            .select('id, order_id, from_status, to_status, payment_status, note, actor_type, tracking_number, courier_name, created_at')
            .in('order_id', orderIds)
            .order('created_at', { ascending: true });

          if (!histErr && Array.isArray(histRows)) {
            for (const h of histRows) {
              const arr = historyMap.get(h.order_id) || [];
              arr.push(h);
              historyMap.set(h.order_id, arr);
            }
          }
        }

        return res.status(200).json({
          success: true,
          orders: ownedOrders.map((o) => sanitizeCustomerOrder(o, historyMap.get(o.id) || [])),
        });
      }

      // POST /api/orders/lookup — Order tracking lookup or authenticated unpaid-order cancellation
      const body = req.body || {};
      const action = String(body.action || 'lookup').trim().toLowerCase();
      const { orderId, orderNumber, phone, reason } = body;
      const cleanOrderId = String(orderId || '').trim();
      const cleanOrderNumber = String(orderNumber || '').trim();
      const cleanPhone = String(phone || '').trim().replace(/\D/g, '');

      if (!cleanOrderId && !cleanOrderNumber) {
        return res.status(400).json({ error: 'Order reference number is required.' });
      }

      // The order id is random and only ever given to the browser that placed
      // the order. Order numbers run in sequence, so searches by number are
      // limited per connection and per mobile number.
      const byId = Boolean(cleanOrderId && UUID_REGEX.test(cleanOrderId));
      const limits = byId
        ? [{ name: 'order-by-id', limit: 200, windowMs: 10 * 60000 }]
        : [{ name: 'order-by-number', limit: 30, windowMs: 10 * 60000 }];
      if (!byId && cleanPhone.length >= 10) {
        limits.push({
          name: 'order-by-number-phone',
          limit: 20,
          windowMs: 60 * 60000,
          subject: cleanPhone.slice(-10),
        });
      }
      for (const limit of limits) {
        const rate = await rateLimiter(req, { ...limit, db });
        if (rate.isRateLimited) return sendRateLimited(res, rate, TOO_MANY_MESSAGE);
      }

      let query = db
        .from('online_orders')
        .select('*, online_order_items(*)');

      if (byId) {
        query = query.eq('id', cleanOrderId);
      } else if (cleanOrderNumber) {
        query = query.eq('order_number', cleanOrderNumber);
      } else {
        query = query.eq('order_number', cleanOrderId);
      }

      const { data: order, error: fetchErr } = await query.maybeSingle();

      if (fetchErr) {
        console.error('[Order Lookup] Query failed:', fetchErr.message);
        return res.status(500).json({ error: 'We could not look up your order right now. Please try again.' });
      }

      const isOwner = Boolean(order) && isOrderOwnedByUser(order, authenticatedUser);

      // Customer-initiated cancellation (strictly authenticated owner only, unpaid PENDING/FAILED orders)
      if (action === 'cancel') {
        if (!authenticatedUser?.id || !isOwner) {
          return res.status(403).json({
            error: 'Only the verified customer account that owns this order may cancel it.',
          });
        }

        const currStatus = String(order.order_status || 'PENDING').toUpperCase();
        const currPay = String(order.payment_status || 'PENDING').toUpperCase();

        if (currStatus === 'CANCELLED') {
          return res.status(409).json({
            error: 'This order has already been cancelled.',
            code: 'ALREADY_CANCELLED',
          });
        }

        if (['SHIPPED', 'DELIVERED', 'RETURNED'].includes(currStatus)) {
          return res.status(409).json({
            error: `Orders in ${currStatus} status cannot be cancelled directly. Please contact support for returns.`,
            code: 'ORDER_NOT_CANCELLABLE',
          });
        }

        if (currPay === 'PAID') {
          return res.status(409).json({
            error: 'Paid orders require the cancellation and refund workflow through store admin support.',
            code: 'PAID_ORDER_REQUIRES_REFUND_WORKFLOW',
          });
        }

        const cancelRes = await cancelOrder(
          {
            orderId: order.id,
            reason: String(reason || '').trim() || 'Cancelled by customer before payment',
            actorId: authenticatedUser.id,
            actorEmail: authenticatedUser.email || null,
            actorType: 'CUSTOMER',
          },
          { db }
        );

        return res.status(200).json({
          success: true,
          alreadyCancelled: cancelRes.alreadyCancelled,
          stockRestored: cancelRes.stockRestored,
          order: sanitizeCustomerOrder(cancelRes.order || order, cancelRes.order?.status_history || []),
        });
      }

      // Guest verification: Caller must provide the 10-digit mobile number matching customer_phone
      const orderPhone = String(order?.customer_phone || '').replace(/\D/g, '');
      const isPhoneMatch =
        cleanPhone.length >= 10 &&
        orderPhone.length >= 10 &&
        cleanPhone.slice(-10) === orderPhone.slice(-10);

      if (!order || (!isOwner && !isPhoneMatch)) {
        return res.status(404).json({ error: NOT_FOUND_MESSAGE });
      }

      const { data: histRows } = await db
        .from('online_order_status_history')
        .select('id, order_id, from_status, to_status, payment_status, note, actor_type, tracking_number, courier_name, created_at')
        .eq('order_id', order.id)
        .order('created_at', { ascending: true });

      return res.status(200).json({
        success: true,
        order: isOwner || byId
          ? sanitizeCustomerOrder(order, histRows || [])
          : sanitizeGuestOrder(order, histRows || []),
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      console.error('[Order Lookup] Error:', err);
      return res.status(status).json({ error: err.message || 'Internal server error looking up order.' });
    }
  };
}

export default createOrderLookupHandler();
