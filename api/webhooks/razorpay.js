import { verifyWebhookSignature, fetchRazorpayOrderPayments } from '../_lib/razorpay.js';
import { finalizePaidOrder, markOrderPaymentFailed } from '../_lib/orders.js';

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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    // 1. Resolve raw request body (check req.rawBody first for dev middleware compatibility)
    let rawBody = req.rawBody;
    if (!rawBody) {
      if (typeof req.body === 'string') {
        rawBody = req.body;
      } else if (Buffer.isBuffer(req.body)) {
        rawBody = req.body.toString('utf-8');
      } else if (req.body && typeof req.body === 'object') {
        rawBody = JSON.stringify(req.body);
      } else {
        rawBody = await readRawStream(req);
      }
    }

    const signature = req.headers['x-razorpay-signature'];

    // 2. Verify X-Razorpay-Signature using RAZORPAY_WEBHOOK_SECRET
    const isValid = verifyWebhookSignature({ rawBody, signature });
    if (!isValid) {
      console.warn('[Webhook] Signature verification failed for Razorpay webhook event.');
      return res.status(400).json({ error: 'Invalid webhook signature.' });
    }

    const event = JSON.parse(rawBody);
    const eventType = event.event;

    console.log(`[Razorpay Webhook] Received event: ${eventType} (ID: ${event.id || 'n/a'})`);

    // 3. Process events idempotently
    if (eventType === 'payment.captured') {
      const payment = event.payload?.payment?.entity;
      const razorpayOrderId = payment?.order_id;
      const razorpayPaymentId = payment?.id;
      const paymentMethod = payment?.method || 'Online';

      if (razorpayOrderId && razorpayPaymentId && razorpayPaymentId.startsWith('pay_')) {
        await finalizePaidOrder({
          razorpayOrderId,
          razorpayPaymentId,
          paymentMethod,
        });
        console.log(`[Webhook] payment.captured successfully finalized for order ${razorpayOrderId} (pay: ${razorpayPaymentId})`);
      } else {
        console.warn('[Webhook] payment.captured missing valid pay_ ID:', payment?.id);
      }
    } else if (eventType === 'order.paid') {
      const order = event.payload?.order?.entity;
      const razorpayOrderId = order?.id;
      let razorpayPaymentId = event.payload?.payment?.entity?.id;
      let paymentMethod = event.payload?.payment?.entity?.method || 'Online';

      // If payment.entity not attached in order.paid, fetch from Razorpay API
      if (!razorpayPaymentId && razorpayOrderId) {
        try {
          const paymentsRes = await fetchRazorpayOrderPayments(razorpayOrderId);
          if (Array.isArray(paymentsRes?.items)) {
            const captured = paymentsRes.items.find((p) => p.status === 'captured');
            if (captured) {
              razorpayPaymentId = captured.id;
              paymentMethod = captured.method || paymentMethod;
            }
          }
        } catch (fetchErr) {
          console.warn('[Webhook] Could not fetch payments for order.paid:', fetchErr.message);
        }
      }

      // STRICT VALIDATION: Never write an order_... into razorpay_payment_id
      if (razorpayOrderId && razorpayPaymentId && razorpayPaymentId.startsWith('pay_')) {
        await finalizePaidOrder({
          razorpayOrderId,
          razorpayPaymentId,
          paymentMethod,
        });
        console.log(`[Webhook] order.paid successfully finalized for ${razorpayOrderId} (pay: ${razorpayPaymentId})`);
      } else {
        console.warn(
          `[Webhook] order.paid event deferred: No captured pay_... ID found for Razorpay order ${razorpayOrderId}.`
        );
      }
    } else if (eventType === 'payment.failed') {
      const payment = event.payload?.payment?.entity;
      const razorpayOrderId = payment?.order_id;
      const reason = payment?.error_description || payment?.error_reason || 'Payment failed';

      if (razorpayOrderId) {
        await markOrderPaymentFailed({
          razorpayOrderId,
          reason,
        });
        console.log(`[Webhook] Payment.failed marked for ${razorpayOrderId}: ${reason}`);
      }
    }

    // Always acknowledge 200 OK to Razorpay
    return res.status(200).json({ status: 'ok', event: eventType });
  } catch (err) {
    console.error('[Webhook] Unhandled error in Razorpay webhook handler:', err);
    return res.status(500).json({ error: 'Webhook processing error.' });
  }
}
