import crypto from 'node:crypto';
import { verifyWebhookSignature, fetchRazorpayOrderPayments } from '../_lib/razorpay.js';
import { finalizePaidOrder, markOrderPaymentFailed } from '../_lib/orders.js';
import { handleRazorpayRefundWebhook } from '../_lib/orderManagement.js';
import { serverSupabase } from '../_lib/supabase.js';
import { isRefundedErrorCode } from '../_lib/stockHolds.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawStream(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

async function withTimeout(promise, ms = 3500) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('RAZORPAY_API_TIMEOUT')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function persistDeferredWebhookEvent(
  db,
  { razorpayEventId = null, eventType, razorpayOrderId, razorpayPaymentId = null, reason, payload }
) {
  const effectiveEventId =
    (razorpayEventId && String(razorpayEventId).trim()) ||
    `sha256_${crypto.createHash('sha256').update(JSON.stringify(payload || {})).digest('hex')}`;

  const { error } = await db.from('razorpay_webhook_events').insert({
    razorpay_event_id: effectiveEventId,
    event_type: eventType,
    razorpay_order_id: razorpayOrderId || null,
    razorpay_payment_id: razorpayPaymentId || null,
    reason,
    payload,
    status: 'pending_reconciliation',
  });

  if (error) {
    if (error.code === '23505' || String(error.message || '').includes('duplicate')) {
      return { duplicate: true };
    }
    const err = new Error(`Failed to durably persist webhook event: ${error.message}`);
    err.statusCode = 500;
    throw err;
  }
  return { duplicate: false };
}

async function resolveCapturedPaymentAndValidate({
  db,
  razorpayOrderId,
  paymentEntity,
  fetchOrderPayments,
}) {
  let captured = null;
  if (paymentEntity && String(paymentEntity.id || '').startsWith('pay_') && paymentEntity.status === 'captured') {
    captured = paymentEntity;
  } else if (razorpayOrderId) {
    try {
      const paymentsRes = await withTimeout(fetchOrderPayments(razorpayOrderId), 3500);
      if (Array.isArray(paymentsRes?.items)) {
        captured = paymentsRes.items.find((p) => p?.status === 'captured' && String(p?.id || '').startsWith('pay_')) || null;
      }
    } catch (err) {
      if (err?.message === 'RAZORPAY_API_TIMEOUT') {
        return { deferred: true, reason: 'Razorpay payments lookup timed out within 3.5s.' };
      }
      throw err;
    }
  }

  if (!captured) {
    return { deferred: true, reason: 'No captured pay_... payment entity available yet.' };
  }

  if (captured.order_id && captured.order_id !== razorpayOrderId) {
    const err = new Error(`Webhook payment order_id (${captured.order_id}) mismatches order (${razorpayOrderId}).`);
    err.statusCode = 400;
    throw err;
  }

  // Validate amount & currency against stored internal order before finalizing
  const { data: dbOrder, error: fetchErr } = await db
    .from('online_orders')
    .select('id, grand_total, razorpay_order_id, payment_status, order_status')
    .eq('razorpay_order_id', razorpayOrderId)
    .maybeSingle();

  if (fetchErr) {
    const err = new Error(`Database error looking up order for webhook: ${fetchErr.message}`);
    err.statusCode = 500;
    throw err;
  }
  if (!dbOrder) {
    return {
      missingOrder: true,
      razorpayPaymentId: captured.id,
      reason: `Internal order not found for Razorpay order ${razorpayOrderId}.`,
    };
  }

  const expectedPaise = Math.round(Number(dbOrder.grand_total) * 100);
  if (Number(captured.amount) !== expectedPaise || captured.currency !== 'INR') {
    const err = new Error(
      `Webhook payment amount/currency mismatch for ${razorpayOrderId}: expected ${expectedPaise} INR, got ${captured.amount} ${captured.currency}`
    );
    err.statusCode = 400;
    throw err;
  }

  return {
    deferred: false,
    dbOrder,
    razorpayPaymentId: captured.id,
    paymentMethod: captured.method || 'Online',
  };
}

export function createWebhookHandler({
  db = serverSupabase,
  verifyWebhookSig = verifyWebhookSignature,
  fetchOrderPayments = fetchRazorpayOrderPayments,
  finalizeOrder = finalizePaidOrder,
  failOrder = markOrderPaymentFailed,
  processRefundWebhook = handleRazorpayRefundWebhook,
} = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    try {
      // 1. Resolve raw request body for exact HMAC verification
      let rawBody = req.rawBody;
      if (typeof rawBody !== 'string') {
        if (typeof req.body === 'string') {
          rawBody = req.body;
        } else if (Buffer.isBuffer(req.body)) {
          rawBody = req.body.toString('utf-8');
        } else {
          rawBody = await readRawStream(req);
        }
      }

      const signature =
        req.headers?.['x-razorpay-signature'] || req.headers?.['X-Razorpay-Signature'];

      // 2. Verify X-Razorpay-Signature using RAZORPAY_WEBHOOK_SECRET
      const isValid = verifyWebhookSig({ rawBody, signature });
      if (!isValid) {
        console.warn('[Webhook] Signature verification failed for Razorpay webhook event.');
        return res.status(400).json({ error: 'Invalid webhook signature.' });
      }

      let event;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return res.status(400).json({ error: 'Invalid JSON webhook payload.' });
      }

      const eventType = event.event;
      const razorpayEventId =
        req.headers?.['x-razorpay-event-id'] ||
        req.headers?.['X-Razorpay-Event-Id'] ||
        event.id ||
        null;
      console.log(`[Razorpay Webhook] Received event: ${eventType} (ID: ${razorpayEventId || 'n/a'})`);

      // 3. Process events idempotently
      if (eventType === 'payment.captured') {
        const payment = event.payload?.payment?.entity;
        const razorpayOrderId = payment?.order_id;
        const razorpayPaymentId = payment?.id;

        if (!razorpayOrderId || !String(razorpayOrderId).startsWith('order_') || !razorpayPaymentId || !String(razorpayPaymentId).startsWith('pay_')) {
          console.warn('[Webhook] payment.captured missing valid order_ or pay_ ID:', payment?.id);
          return res.status(400).json({ error: 'Missing valid Razorpay order_id or payment_id.' });
        }

        if (payment?.status !== 'captured') {
          console.warn(`[Webhook] Ignoring payment.captured with non-captured status=${payment?.status}`);
          return res.status(200).json({ status: 'ignored', event: eventType });
        }

        const resolved = await resolveCapturedPaymentAndValidate({
          db,
          razorpayOrderId,
          paymentEntity: payment,
          fetchOrderPayments,
        });

        if (resolved.missingOrder) {
          await persistDeferredWebhookEvent(db, {
            razorpayEventId,
            eventType,
            razorpayOrderId,
            razorpayPaymentId: resolved.razorpayPaymentId,
            reason: 'order_not_found',
            payload: event,
          });
          console.warn(`[Webhook] payment.captured persisted for reconciliation (order_not_found): ${razorpayOrderId} (pay: ${resolved.razorpayPaymentId})`);
          return res.status(200).json({ status: 'queued_for_reconciliation', reason: 'order_not_found', event: eventType });
        }

        const result = await finalizeOrder(
          {
            orderId: resolved.dbOrder.id,
            razorpayOrderId,
            razorpayPaymentId: resolved.razorpayPaymentId,
            paymentMethod: resolved.paymentMethod,
          },
          { db }
        );

        console.log(
          `[Webhook] payment.captured ${result.alreadyProcessed ? 'already processed' : 'finalized'} for order ${razorpayOrderId} (pay: ${resolved.razorpayPaymentId})`
        );
        return res.status(200).json({
          status: 'ok',
          event: eventType,
          alreadyProcessed: Boolean(result.alreadyProcessed),
        });
      }

      if (eventType === 'order.paid') {
        const order = event.payload?.order?.entity;
        const razorpayOrderId = order?.id;
        const paymentEntity = event.payload?.payment?.entity || null;

        if (!razorpayOrderId || !String(razorpayOrderId).startsWith('order_')) {
          return res.status(400).json({ error: 'Missing valid Razorpay order ID on order.paid.' });
        }

        const resolved = await resolveCapturedPaymentAndValidate({
          db,
          razorpayOrderId,
          paymentEntity,
          fetchOrderPayments,
        });

        if (resolved.deferred) {
          await persistDeferredWebhookEvent(db, {
            razorpayEventId,
            eventType,
            razorpayOrderId,
            reason: resolved.reason,
            payload: event,
          });
          console.warn(
            `[Webhook] order.paid persisted for reconciliation: ${resolved.reason} (${razorpayOrderId})`
          );
          return res.status(200).json({ status: 'deferred', persisted: true, event: eventType });
        }

        if (resolved.missingOrder) {
          await persistDeferredWebhookEvent(db, {
            razorpayEventId,
            eventType,
            razorpayOrderId,
            razorpayPaymentId: resolved.razorpayPaymentId,
            reason: 'order_not_found',
            payload: event,
          });
          console.warn(`[Webhook] order.paid persisted for reconciliation (order_not_found): ${razorpayOrderId} (pay: ${resolved.razorpayPaymentId})`);
          return res.status(200).json({ status: 'queued_for_reconciliation', reason: 'order_not_found', event: eventType });
        }

        const result = await finalizeOrder(
          {
            orderId: resolved.dbOrder.id,
            razorpayOrderId,
            razorpayPaymentId: resolved.razorpayPaymentId,
            paymentMethod: resolved.paymentMethod,
          },
          { db }
        );

        console.log(
          `[Webhook] order.paid ${result.alreadyProcessed ? 'already processed' : 'finalized'} for ${razorpayOrderId} (pay: ${resolved.razorpayPaymentId})`
        );
        return res.status(200).json({
          status: 'ok',
          event: eventType,
          alreadyProcessed: Boolean(result.alreadyProcessed),
        });
      }

      if (eventType === 'payment.failed') {
        const payment = event.payload?.payment?.entity;
        const razorpayOrderId = payment?.order_id;
        const reason = payment?.error_description || payment?.error_reason || 'Payment failed';

        if (razorpayOrderId) {
          await failOrder(
            {
              razorpayOrderId,
              reason,
            },
            { db }
          );
          console.log(`[Webhook] payment.failed processed safely for ${razorpayOrderId}: ${reason}`);
        }
        return res.status(200).json({ status: 'ok', event: eventType });
      }

      if (eventType === 'payment.authorized') {
        console.log(`[Webhook] payment.authorized observed; awaiting capture confirmation.`);
        return res.status(200).json({ status: 'pending_capture', event: eventType });
      }

      if (
        eventType === 'refund.created' ||
        eventType === 'refund.processed' ||
        eventType === 'refund.failed'
      ) {
        const refundEntity = event.payload?.refund?.entity;
        const refundResult = await processRefundWebhook(
          { eventType, refundEntity },
          { db }
        );
        console.log(
          `[Webhook] ${eventType} ${refundResult.alreadyProcessed ? 'already processed' : 'synced'} (rfnd: ${refundResult.refundId}, status: ${refundResult.refundStatus})`
        );
        return res.status(200).json(refundResult);
      }

      return res.status(200).json({ status: 'ok', event: eventType });
    } catch (err) {
      // Payment for an order we can't fulfil (sold out, product hidden, or
      // already cancelled): the order is cancelled and refunded. Answer 200 so
      // Razorpay stops retrying.
      if (isRefundedErrorCode(err?.code)) {
        console.warn('[Webhook] Payment for an order that cannot be fulfilled, cancelled and refunded:', err.message);
        return res.status(200).json({
          status: err.code === 'OUT_OF_STOCK_REFUNDED' ? 'cancelled_out_of_stock' : 'cancelled_refunded',
        });
      }
      const status = err?.statusCode || 500;
      console.error('[Webhook] Error processing Razorpay webhook:', err);
      return res.status(status).json({ error: err.message || 'Webhook processing error.' });
    }
  };
}

export default createWebhookHandler();
