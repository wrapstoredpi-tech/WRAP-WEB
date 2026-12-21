import { serverSupabase } from '../_lib/supabase.js';
import { validateCouponForCart, listActivePublicOffers } from '../_lib/coupons.js';

export function createCouponValidateHandler({ db = serverSupabase } = {}) {
  return async function handler(req, res) {
    if (req.method === 'GET') {
      try {
        const offers = await listActivePublicOffers({ db });
        return res.status(200).json({ success: true, offers });
      } catch (err) {
        return res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to fetch offers.' });
      }
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    try {
      const { code, items = [], state = 'Tamil Nadu', orderId = null } = req.body || {};
      const result = await validateCouponForCart({ code, items, state, orderId }, { db });

      if (!result.valid) {
        return res.status(200).json({
          valid: false,
          error: result.error,
        });
      }

      return res.status(200).json({
        valid: true,
        coupon: result.coupon,
        eligibleSubtotal: result.eligibleSubtotal,
        discountAmount: result.discountAmount,
        shippingFee: result.shippingFee,
        subtotal: result.subtotal,
        offerDiscount: result.offerDiscount,
        grandTotal: result.grandTotal,
      });
    } catch (err) {
      return res.status(err?.statusCode || 500).json({
        valid: false,
        error: err?.message || 'Failed to validate coupon.',
      });
    }
  };
}

export default createCouponValidateHandler();
