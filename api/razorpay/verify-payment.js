import { verifyPaymentSignature, fetchRazorpayPayment } from '../_lib/razorpay.js';
import { finalizePaidOrder, markOrderPaymentFailed } from '../_lib/orders.js';
import { serverSupabase } from '../_lib/supabase.js';

export function createVerifyPaymentHandler({
  db = serverSupabase,
  verifySig = verifyPaymentSignature,
  fetchPayment = fetchRazorpayPayment,
  finalizeOrder = finalizePaidOrder,
  failOrder = markOrderPaymentFailed,
} = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    try {
      const {
        razorpay_payment_id,
        razorpay_order_id,
        razorpay_signature,
        order_id,
        orderId,
      } = req.body || {};

      if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
        return res.status(400).json({
          error: 'Missing required Razorpay payment verification parameters.',
        });
      }

      if (!String(razorpay_payment_id).startsWith('pay_') || !String(razorpay_order_id).startsWith('order_')) {
        return res.status(400).json({
          error: 'Invalid Razorpay payment or order identifier format.',
        });
      }

      const targetOrderId = order_id || orderId;

      // 1. Retrieve the stored internal order from Supabase
      let query = db.from('online_orders').select('*');
      if (targetOrderId) {
        query = query.eq('id', targetOrderId);
      } else {
        query = query.eq('razorpay_order_id', razorpay_order_id);
      }

      const { data: dbOrder, error: fetchErr } = await query.maybeSingle();

      if (fetchErr || !dbOrder) {
        return res.status(404).json({
          error: 'Internal order not found for this payment.',
        });
      }

      if (['CANCELLED', 'RETURNED'].includes(String(dbOrder.order_status || '').toUpperCase())) {
        return res.status(409).json({
          error: 'Cannot verify payment for a cancelled or returned order.',
        });
      }

      // 2. Cross-check stored Razorpay order ID against caller (must exist and strictly match)
      if (!dbOrder.razorpay_order_id || dbOrder.razorpay_order_id !== razorpay_order_id) {
        console.error(
          `[Payment Verification] Razorpay order ID mismatch or missing: db=${dbOrder.razorpay_order_id}, client=${razorpay_order_id}`
        );
        return res.status(400).json({ error: 'Mismatched or missing payment order reference.' });
      }

      // 2b. Customer ownership verification if authenticated session provided
      const authHeader = req.headers?.authorization || req.headers?.Authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        try {
          const { data: { user }, error: authErr } = await db.auth.getUser(token);
          if (!authErr && user) {
            if (dbOrder.online_user_id && dbOrder.online_user_id !== user.id) {
              return res.status(403).json({ error: 'Unauthorized: Order belongs to another account.' });
            }
            if (dbOrder.customer_email && user.email && dbOrder.customer_email.toLowerCase() !== user.email.toLowerCase()) {
              return res.status(403).json({ error: 'Unauthorized: Order email does not match account.' });
            }
          }
        } catch (authEx) {
          console.warn('[Payment Verification] Auth token check note:', authEx.message);
        }
      }

      // 3. Verify HMAC-SHA256 signature using RAZORPAY_KEY_SECRET with constant-time comparison
      const isSignatureValid = verifySig({
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
      });

      if (!isSignatureValid) {
        console.error('[Payment Verification] Signature verification failed for order:', dbOrder.id);
        return res.status(400).json({ error: 'Payment signature verification failed.' });
      }

      // 3b. Ensure payment ID is not already claimed by another internal order
      const { data: duplicatePaymentOrder } = await db
        .from('online_orders')
        .select('id, order_number')
        .eq('razorpay_payment_id', razorpay_payment_id)
        .neq('id', dbOrder.id)
        .maybeSingle();

      if (duplicatePaymentOrder) {
        console.error(
          `[Payment Verification] Payment ID ${razorpay_payment_id} already credited to order ${duplicatePaymentOrder.order_number}`
        );
        return res.status(409).json({
          error: 'This payment ID has already been credited to another order.',
        });
      }

      // 4. Verify payment status directly with Razorpay's server-side API (never trust browser state)
      const payment = await fetchPayment(razorpay_payment_id);

      // Verify payment.order_id strictly exists and matches internal order's razorpay_order_id
      if (!payment || !payment.order_id || payment.order_id !== dbOrder.razorpay_order_id) {
        console.error(
          `[Payment Verification] Payment order ID mismatch: razorpay=${payment?.order_id}, db=${dbOrder.razorpay_order_id}`
        );
        return res.status(400).json({ error: 'Payment does not belong to this order.' });
      }

      // Authorized payments must remain pending and never finalize or mark order failed
      if (payment.status === 'authorized') {
        console.log(`[Payment Verification] Payment ${razorpay_payment_id} is authorized, awaiting capture confirmation.`);
        return res.status(200).json({
          success: false,
          pending: true,
          status: 'authorized',
          message: 'Payment is authorized and awaiting capture confirmation from Razorpay.',
        });
      }

      // Explicitly failed payment from Razorpay server-side API
      if (payment.status === 'failed') {
        console.error(`[Payment Verification] Payment failed on Razorpay: ${razorpay_payment_id}`);
        await failOrder(
          {
            orderId: dbOrder.id,
            razorpayOrderId: dbOrder.razorpay_order_id,
            reason: payment.error_description || payment.error_reason || 'Payment status is failed',
          },
          { db }
        );
        return res.status(400).json({
          error: 'Payment verification failed. Payment status is failed.',
        });
      }

      // Only accept payment.status === 'captured'
      if (payment.status !== 'captured') {
        console.error(`[Payment Verification] Payment not captured. Status: ${payment.status}`);
        return res.status(400).json({
          error: `Payment verification failed. Payment status is ${payment.status || 'unknown'}.`,
        });
      }

      // 5. Confirm payment amount & currency strictly match internal order
      const expectedAmountPaise = Math.round(Number(dbOrder.grand_total) * 100);
      if (Number(payment.amount) !== expectedAmountPaise || payment.currency !== 'INR') {
        console.error(
          `[Payment Verification] Amount/Currency mismatch: db=${expectedAmountPaise} INR, razorpay=${payment.amount} ${payment.currency}`
        );
        await failOrder(
          {
            orderId: dbOrder.id,
            razorpayOrderId: dbOrder.razorpay_order_id,
            reason: 'Amount or currency mismatch between order and Razorpay transaction',
          },
          { db }
        );
        return res.status(400).json({
          error: 'Payment amount or currency mismatch detected.',
        });
      }

      // 6. Idempotently and atomically mark order as PAID, deduct stock, and record payment via RPC
      const { alreadyProcessed, order: finalizedOrder } = await finalizeOrder(
        {
          orderId: dbOrder.id,
          razorpayOrderId: razorpay_order_id,
          razorpayPaymentId: razorpay_payment_id,
          paymentMethod: payment.method || 'Online',
        },
        { db }
      );

      const orderNumber = finalizedOrder.order_number || `WS-ONL-${finalizedOrder.id.slice(0, 6).toUpperCase()}`;

      return res.status(200).json({
        success: true,
        verified: true,
        alreadyProcessed,
        order: {
          id: finalizedOrder.id,
          orderId: orderNumber,
          order_number: orderNumber,
          createdAt: finalizedOrder.created_at,
          status: 'Payment received',
          order_status: 'CONFIRMED',
          payment_status: 'PAID',
          subtotal: Number(finalizedOrder.subtotal || 0),
          shippingFee: Number(finalizedOrder.shipping_amount || 0),
          total: Number(finalizedOrder.grand_total || 0),
          payment: 'Online Payment (Razorpay: UPI, Card, Net Banking)',
          payment_reference: razorpay_payment_id,
          payment_method: finalizedOrder.payment_method || 'Online',
          shipping_state: finalizedOrder.shipping_state,
          contact: {
            name: finalizedOrder.customer_name,
            phone: finalizedOrder.customer_phone,
            email: finalizedOrder.customer_email,
          },
          delivery: {
            address: finalizedOrder.shipping_address,
            state: finalizedOrder.shipping_state,
          },
        },
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      console.error('[API verify-payment] Error verifying payment:', err);
      return res.status(status).json({
        error: err.message || 'An error occurred during payment verification.',
        ...(err?.code === 'OUT_OF_STOCK_REFUNDED' ? { code: err.code } : {}),
      });
    }
  };
}

export default createVerifyPaymentHandler();
