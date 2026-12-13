import { serverSupabase } from '../_lib/supabase.js';
import { requireAdminUser, applyAdminCors } from '../_lib/adminAuth.js';
import { signCustomImagePaths } from '../_lib/customCase.js';
import {
  listAdminOrders,
  fetchAdminOrderById,
  updateAdminOrderFulfillment,
  updateAdminOrderTracking,
  cancelOrderSafely,
  initiateOrderRefund,
} from '../_lib/orderManagement.js';

/** Adds a short-lived custom_image_url to custom case lines so staff can see and download the photo. */
export async function attachCustomImageUrls(orders, db) {
  const list = (Array.isArray(orders) ? orders : [orders]).filter(Boolean);
  const paths = [];
  for (const o of list) {
    for (const it of o.items || []) {
      if (it?.custom_image_path) paths.push(it.custom_image_path);
    }
  }
  if (paths.length === 0) return orders;
  const urls = await signCustomImagePaths(db, paths);
  for (const o of list) {
    for (const it of o.items || []) {
      if (it?.custom_image_path) it.custom_image_url = urls[it.custom_image_path] || null;
    }
  }
  return orders;
}

export function createAdminOrdersHandler({
  db = serverSupabase,
  authenticateAdmin = requireAdminUser,
  listOrders = listAdminOrders,
  getOrderById = fetchAdminOrderById,
  updateFulfillment = updateAdminOrderFulfillment,
  updateTracking = updateAdminOrderTracking,
  cancelOrder = cancelOrderSafely,
  refundOrder = initiateOrderRefund,
} = {}) {
  return async function handler(req, res) {
    if (applyAdminCors(req, res)) {
      return;
    }
    if (!['GET', 'PATCH', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, PATCH, POST, OPTIONS');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    try {
      const { caller, callerProfile } = await authenticateAdmin(req, { db });
      const actor = {
        id: caller.id,
        email: callerProfile.email || caller.email || null,
      };

      if (req.method === 'GET') {
        const query = req.query || {};
        if (query.orderId) {
          const single = await getOrderById(query.orderId, { db });
          if (!single) {
            return res.status(404).json({ error: 'Order not found.' });
          }
          await attachCustomImageUrls(single, db);
          return res.status(200).json({ success: true, order: single });
        }

        const orders = await listOrders(
          {
            search: query.search || '',
            paymentStatus: query.paymentStatus || 'ALL',
            orderStatus: query.orderStatus || 'ALL',
            dateFrom: query.dateFrom || '',
            dateTo: query.dateTo || '',
          },
          { db }
        );
        await attachCustomImageUrls(orders, db);
        return res.status(200).json({ success: true, orders });
      }

      const body = req.body || {};
      const action = String(body.action || 'update_status').trim().toLowerCase();
      const orderId = body.orderId || body.id;

      if (!orderId) {
        return res.status(400).json({ error: 'orderId is required.' });
      }

      if (action === 'update_status') {
        const targetStatus = body.targetStatus || body.order_status || body.status;
        if (!targetStatus) {
          return res.status(400).json({ error: 'targetStatus is required.' });
        }

        const result = await updateFulfillment(
          {
            orderId,
            targetStatus,
            trackingNumber: body.trackingNumber ?? body.tracking_number ?? null,
            courierName: body.courierName ?? body.courier_name ?? null,
            trackingUrl: body.trackingUrl ?? body.tracking_url ?? null,
            note: body.note || null,
            actor,
          },
          { db }
        );

        return res.status(200).json({
          success: true,
          order: result.order,
          transition: result.rpc,
        });
      }

      if (action === 'update_tracking') {
        const updated = await updateTracking(
          {
            orderId,
            trackingNumber: body.trackingNumber ?? body.tracking_number ?? null,
            courierName: body.courierName ?? body.courier_name ?? null,
            trackingUrl: body.trackingUrl ?? body.tracking_url ?? null,
          },
          { db }
        );
        return res.status(200).json({ success: true, order: updated });
      }

      if (action === 'cancel') {
        const reason = String(body.reason || '').trim() || 'Cancelled by store admin';
        const cancelRes = await cancelOrder(
          {
            orderId,
            reason,
            actorId: actor.id,
            actorEmail: actor.email,
            actorType: 'ADMIN',
          },
          { db }
        );

        let refundResult = null;
        let refundError = null;

        if (body.initiateRefund === true && cancelRes.order?.payment_status === 'PAID') {
          try {
            refundResult = await refundOrder(
              {
                orderId: cancelRes.order.id,
                reason,
                actor,
              },
              { db }
            );
          } catch (refErr) {
            refundError = {
              message: refErr.message,
              code: refErr.code || 'REFUND_ERROR',
              statusCode: refErr.statusCode || 502,
            };
          }
        }

        const finalOrder = refundResult?.order || cancelRes.order;

        return res.status(200).json({
          success: true,
          alreadyCancelled: cancelRes.alreadyCancelled,
          stockRestored: cancelRes.stockRestored,
          restoredItems: cancelRes.restoredItems || [],
          refundRequired: cancelRes.refundRequired,
          refund: refundResult
            ? {
                refundId: refundResult.refundId,
                refundStatus: refundResult.refundStatus,
                refundAmount: refundResult.refundAmount,
              }
            : null,
          refundError,
          order: finalOrder,
        });
      }

      return res.status(400).json({ error: `Unsupported action "${action}".` });
    } catch (err) {
      const status = err?.statusCode || 500;
      if (status >= 500) {
        console.error('[API admin/orders] Error:', err);
      }
      return res.status(status).json({
        error: err.message || 'Internal server error handling admin order request.',
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.details ? { details: err.details } : {}),
      });
    }
  };
}

export default createAdminOrdersHandler();
