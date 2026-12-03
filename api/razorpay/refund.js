import { serverSupabase } from '../_lib/supabase.js';
import { requireAdminUser, applyAdminCors } from '../_lib/adminAuth.js';
import { initiateOrderRefund } from '../_lib/orderManagement.js';
import {
  createRazorpayRefund,
  fetchRazorpayPaymentRefunds,
  fetchRazorpayRefund,
} from '../_lib/razorpay.js';

export function createRefundHandler({
  db = serverSupabase,
  authenticateAdmin = requireAdminUser,
  initiateRefund = initiateOrderRefund,
  createRefund = createRazorpayRefund,
  fetchRefund = fetchRazorpayRefund,
  fetchPaymentRefunds = fetchRazorpayPaymentRefunds,
} = {}) {
  return async function handler(req, res) {
    if (applyAdminCors(req, res)) {
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS');
      return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    try {
      const { caller, callerProfile } = await authenticateAdmin(req, { db });
      const actor = {
        id: caller.id,
        email: callerProfile.email || caller.email || null,
      };

      const { orderId, amount, reason } = req.body || {};
      if (!orderId) {
        return res.status(400).json({ error: 'orderId is required.' });
      }

      const result = await initiateRefund(
        {
          orderId,
          amount: amount ?? null,
          reason: reason || 'Customer refund initiated by admin',
          actor,
        },
        {
          db,
          createRefund,
          fetchRefund,
          fetchPaymentRefunds,
        }
      );

      return res.status(200).json({
        success: true,
        refundId: result.refundId,
        refundStatus: result.refundStatus,
        refundAmount: result.refundAmount,
        order: result.order,
      });
    } catch (err) {
      const status = err?.statusCode || 500;
      if (status >= 500) {
        console.error('[API razorpay/refund] Error:', err);
      }
      return res.status(status).json({
        error: err.message || 'Unable to process Razorpay refund.',
        ...(err?.code ? { code: err.code } : {}),
        ...(err?.details ? { details: err.details } : {}),
      });
    }
  };
}

export default createRefundHandler();
