import { serverSupabase } from './supabase.js';
import { validateAndCalculateCart } from './orders.js';

export function normalizeCouponCode(code) {
  return String(code || '').trim().toUpperCase();
}

export function sanitizeCouponPayload(body = {}) {
  const code = normalizeCouponCode(body.code);
  if (!code) {
    throw Object.assign(new Error('Coupon code is required.'), { statusCode: 400 });
  }

  const discountType = String(body.discount_type || '').trim().toLowerCase();
  if (!['percentage', 'flat', 'free_shipping'].includes(discountType)) {
    throw Object.assign(new Error('Invalid discount type.'), { statusCode: 400 });
  }

  let discountValue = 0;
  if (discountType !== 'free_shipping') {
    discountValue = Number(body.discount_value);
    if (!Number.isFinite(discountValue) || discountValue <= 0) {
      throw Object.assign(new Error('Discount value must be greater than 0.'), { statusCode: 400 });
    }
    if (discountType === 'percentage' && discountValue > 100) {
      throw Object.assign(new Error('Percentage discount cannot exceed 100%.'), { statusCode: 400 });
    }
  }

  const appliesTo = body.applies_to === 'selected' ? 'selected' : 'all';
  const applicableProductIds =
    appliesTo === 'selected' && Array.isArray(body.applicable_product_ids)
      ? Array.from(new Set(body.applicable_product_ids.map((id) => String(id).trim()).filter(Boolean)))
      : [];

  if (appliesTo === 'selected' && applicableProductIds.length === 0) {
    throw Object.assign(new Error('Select at least one product when Applies To is Selected Products.'), {
      statusCode: 400,
    });
  }

  const minOrderValue =
    body.min_order_value === '' || body.min_order_value === null || body.min_order_value === undefined
      ? 0
      : Number(body.min_order_value);
  if (!Number.isFinite(minOrderValue) || minOrderValue < 0) {
    throw Object.assign(new Error('Minimum order value must be 0 or greater.'), { statusCode: 400 });
  }

  let usageLimit = null;
  if (body.usage_limit !== '' && body.usage_limit !== null && body.usage_limit !== undefined) {
    const parsedLimit = Number(body.usage_limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
      throw Object.assign(new Error('Usage limit must be a positive integer.'), { statusCode: 400 });
    }
    usageLimit = parsedLimit;
  }

  let expiresAt = null;
  if (body.expires_at) {
    const d = new Date(body.expires_at);
    if (Number.isNaN(d.getTime())) {
      throw Object.assign(new Error('Invalid expiry date.'), { statusCode: 400 });
    }
    expiresAt = d.toISOString();
  }

  return {
    code,
    discount_type: discountType,
    discount_value: Math.round(discountValue * 100) / 100,
    applies_to: appliesTo,
    applicable_product_ids: applicableProductIds,
    min_order_value: Math.round(minOrderValue * 100) / 100,
    usage_limit: usageLimit,
    expires_at: expiresAt,
    is_active: body.is_active !== false,
    applies_to_combos: Boolean(body.applies_to_combos),
  };
}

/**
 * Validates a coupon against a server-calculated cart (trusted DB prices).
 * Never trusts client-supplied prices or discount amounts.
 */
export async function validateCouponForCart(
  { code, items = [], state = 'Tamil Nadu', orderId = null },
  { db = serverSupabase, cartCalculator = validateAndCalculateCart } = {}
) {
  const normalizedCode = normalizeCouponCode(code);
  if (!normalizedCode) {
    return { valid: false, error: 'Please enter a coupon code.' };
  }

  const validatedCart = await cartCalculator(items, state, { db });

  const { data: coupon, error: couponErr } = await db
    .from('coupons')
    .select('*')
    .eq('code', normalizedCode)
    .maybeSingle();

  if (couponErr) {
    throw Object.assign(new Error('Failed to verify coupon: ' + couponErr.message), { statusCode: 500 });
  }

  if (!coupon) {
    return { valid: false, error: 'Invalid coupon code.' };
  }

  if (!coupon.is_active) {
    return { valid: false, error: 'This coupon is currently inactive.' };
  }

  if (coupon.expires_at && new Date(coupon.expires_at).getTime() <= Date.now()) {
    return { valid: false, error: 'This coupon has expired.' };
  }

  if (coupon.usage_limit !== null && coupon.usage_limit !== undefined && coupon.usage_count >= coupon.usage_limit) {
    return { valid: false, error: 'This coupon has reached its usage limit.' };
  }

  if (orderId) {
    const { data: existingRedemption } = await db
      .from('coupon_redemptions')
      .select('id, status')
      .eq('order_id', orderId)
      .eq('status', 'redeemed')
      .maybeSingle();

    if (existingRedemption) {
      return { valid: false, error: 'A coupon has already been redeemed for this order.' };
    }
  }

  const offerDiscount = Math.max(0, Number(validatedCart.offerDiscount || 0));
  if (offerDiscount > 0 && validatedCart.offersAllowCoupons === false) {
    const offerName = validatedCart.blockingOffer?.name || 'the offer in your bag';
    return {
      valid: false,
      error: `Coupons can't be used together with "${offerName}". Your offer saving is already applied.`,
    };
  }
  const netSubtotal = Math.max(0, Math.round((validatedCart.subtotal - offerDiscount) * 100) / 100);

  if (netSubtotal < Number(coupon.min_order_value || 0)) {
    return {
      valid: false,
      error: `Minimum order value of ₹${Number(coupon.min_order_value).toLocaleString('en-IN')} is required.`,
    };
  }

  const selectedIds = new Set((coupon.applicable_product_ids || []).map(String));
  const cartLines = validatedCart.verifiedItems || validatedCart.resolvedItems || [];
  const eligibleItems = cartLines.filter((item) => {
    const isCombo = Boolean(item.is_combo ?? item.isCombo);
    const prodId = item.product_id ?? item.productId;
    if (isCombo && !coupon.applies_to_combos) {
      return false;
    }
    if (coupon.applies_to === 'selected') {
      return selectedIds.has(String(prodId));
    }
    return true;
  });

  const eligibleSubtotal = eligibleItems.reduce(
    (sum, item) =>
      sum + Number(item.line_total ?? item.lineTotal ?? 0) - Number(item.offer_discount || 0),
    0
  );

  if (eligibleItems.length === 0 || eligibleSubtotal <= 0) {
    return {
      valid: false,
      error: coupon.applies_to === 'selected'
        ? 'This coupon is not applicable to the selected products in your cart.'
        : 'No eligible items in your cart for this coupon.',
    };
  }

  let discountAmount = 0;
  let shippingFee = validatedCart.shippingFee;

  if (coupon.discount_type === 'percentage') {
    discountAmount = Math.round(((eligibleSubtotal * Number(coupon.discount_value || 0)) / 100) * 100) / 100;
    discountAmount = Math.min(discountAmount, eligibleSubtotal);
  } else if (coupon.discount_type === 'flat') {
    discountAmount = Math.min(Number(coupon.discount_value || 0), eligibleSubtotal);
  } else if (coupon.discount_type === 'free_shipping') {
    discountAmount = shippingFee;
    shippingFee = 0;
  }

  discountAmount = Math.max(0, Math.round(discountAmount * 100) / 100);
  const discountedSubtotal =
    coupon.discount_type === 'free_shipping'
      ? netSubtotal
      : Math.max(0, Math.round((netSubtotal - discountAmount) * 100) / 100);
  const grandTotal = Math.max(0, Math.round((discountedSubtotal + shippingFee) * 100) / 100);

  return {
    valid: true,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      discount_type: coupon.discount_type,
      discount_value: Number(coupon.discount_value || 0),
      applies_to: coupon.applies_to,
      applies_to_combos: Boolean(coupon.applies_to_combos),
      min_order_value: Number(coupon.min_order_value || 0),
    },
    eligibleSubtotal,
    discountAmount,
    shippingFee,
    subtotal: validatedCart.subtotal,
    offerDiscount,
    grandTotal,
    validatedCart,
  };
}

export async function listActivePublicOffers({ db = serverSupabase } = {}) {
  const { data, error } = await db
    .from('coupons')
    .select('id, code, discount_type, discount_value, applies_to, min_order_value, usage_limit, usage_count, expires_at, applies_to_combos')
    .eq('is_active', true)
    .order('created_at', { ascending: false });

  if (error) {
    throw Object.assign(new Error('Failed to load offers: ' + error.message), { statusCode: 500 });
  }

  const now = Date.now();
  return (data || []).filter((c) => {
    if (c.expires_at && new Date(c.expires_at).getTime() <= now) return false;
    if (c.usage_limit !== null && c.usage_limit !== undefined && c.usage_count >= c.usage_limit) return false;
    return true;
  });
}
