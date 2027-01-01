import { serverSupabase } from './supabase.js';
import { CUSTOM_CASE_PRODUCT_CODE, isValidCustomImagePath, customImageExists } from './customCase.js';
import { loadActiveOffers, priceVerifiedItemsWithOffers } from './offers.js';
import {
  cancelAndRefundOutOfStockOrder,
  isMissingFunctionError,
  unfulfillableReason,
  refundCustomerMessage,
  refundedErrorCode,
} from './stockHolds.js';

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

export function calculateShippingFee(state) {
  if (!state) return 55;
  const s = String(state).trim().toLowerCase();
  if (s === 'tamil nadu' || s === 'puducherry') {
    return 55;
  }
  if (
    s === 'kerala' ||
    s === 'karnataka' ||
    s === 'andhra pradesh' ||
    s === 'telangana'
  ) {
    return 85;
  }
  return 100;
}

export function getCourierPartner(state) {
  if (!state) return 'ST Courier';
  const s = String(state).trim().toLowerCase();
  if (s === 'tamil nadu' || s === 'puducherry') {
    return 'ST Courier';
  }
  return 'India Post';
}

function makeHttpError(message, statusCode = 400, code = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

export const MAX_CART_LINES = 50;

/**
 * Validates cart items against real database prices and stock levels.
 * Prevents client-side price tampering and aggregates overlapping product demand across lines.
 */
export async function validateAndCalculateCart(
  items = [],
  rawState = 'Tamil Nadu',
  { db = serverSupabase, offers = null, now = Date.now() } = {}
) {
  if (!Array.isArray(items) || items.length === 0) {
    throw makeHttpError('Cart is empty.', 400, 'EMPTY_CART');
  }
  if (items.length > MAX_CART_LINES) {
    throw makeHttpError(`An order can have up to ${MAX_CART_LINES} different items.`, 400, 'TOO_MANY_ITEMS');
  }

  // Validate state
  const trimmedState = (rawState || '').trim();
  const validatedState = INDIAN_STATES.includes(trimmedState) ? trimmedState : 'Tamil Nadu';
  const shippingFee = calculateShippingFee(validatedState);
  const courierPartner = getCourierPartner(validatedState);

  // Collect product IDs and combo IDs
  const productIds = [];
  const comboIds = [];

  for (const it of items) {
    const isCombo = Boolean(it?.is_combo || it?.product?.is_combo);
    const id = it?.productId || it?.product?.id || it?.id;
    if (isCombo) {
      if (id) comboIds.push(id);
    } else {
      if (id) productIds.push(id);
    }
  }

  // Fetch verified products from DB (current_stock is the authoritative available stock)
  let dbProducts = [];
  if (productIds.length > 0) {
    const { data: prods, error: pErr } = await db
      .from('products')
      .select('id, name, product_id, selling_price, current_stock, is_active, online_visible, approval_status, mobile_brand, mobile_model, category_id, subcategory_id, collection')
      .in('id', [...new Set(productIds)]);

    if (pErr) {
      throw makeHttpError('Database error validating products: ' + pErr.message, 500, 'DB_ERROR');
    }
    dbProducts = prods || [];
  }

  // Fetch verified combos and trusted combo_items from DB
  let dbCombos = [];
  let dbComboItems = [];
  let comboComponentProdMap = new Map();

  if (comboIds.length > 0) {
    const uniqueComboIds = [...new Set(comboIds)];
    const [combosRes, comboItemsRes] = await Promise.all([
      db
        .from('combos')
        .select('id, combo_code, code, name, selling_price, is_active, items')
        .in('id', uniqueComboIds),
      db
        .from('combo_items')
        .select('id, combo_id, product_id, product_name, qty_per_combo')
        .in('combo_id', uniqueComboIds)
        .order('product_id', { ascending: true }),
    ]);

    if (combosRes.error) {
      throw makeHttpError('Database error validating combos: ' + combosRes.error.message, 500, 'DB_ERROR');
    }
    if (comboItemsRes.error) {
      throw makeHttpError('Database error validating combo items: ' + comboItemsRes.error.message, 500, 'DB_ERROR');
    }

    dbCombos = combosRes.data || [];
    dbComboItems = comboItemsRes.data || [];

    const compProdIds = [...new Set(dbComboItems.map((ci) => ci.product_id).filter(Boolean))];
    if (compProdIds.length > 0) {
      const { data: compProds, error: cpErr } = await db
        .from('products')
        .select('id, name, current_stock, is_active, online_visible, approval_status')
        .in('id', compProdIds);

      if (cpErr) {
        throw makeHttpError('Database error validating combo component stock: ' + cpErr.message, 500, 'DB_ERROR');
      }
      comboComponentProdMap = new Map((compProds || []).map((p) => [p.id, p]));
    }
  }

  const prodMap = new Map(dbProducts.map((p) => [p.id, p]));
  const comboMap = new Map(dbCombos.map((c) => [c.id, c]));
  const comboItemsByComboId = new Map();
  for (const ci of dbComboItems) {
    if (!comboItemsByComboId.has(ci.combo_id)) {
      comboItemsByComboId.set(ci.combo_id, []);
    }
    comboItemsByComboId.get(ci.combo_id).push(ci);
  }

  const verifiedItems = [];
  const totalDemandByProduct = new Map();
  const productInfoById = new Map();
  let subtotal = 0;

  for (const item of items) {
    const isCombo = Boolean(item?.is_combo || item?.product?.is_combo);
    const id = item?.productId || item?.product?.id || item?.id;
    const rawQty = Number(item?.quantity);
    if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 100) {
      throw makeHttpError(`Invalid quantity for "${item?.name || 'Item'}". Quantity must be a whole number between 1 and 100.`, 400, 'INVALID_QUANTITY');
    }
    const requestedQty = rawQty;
    const selectedColor = item?.selected_color || item?.color || null;
    const rawModel = item?.selected_model || item?.mobile_model || item?.product?.mobile_model || null;
    const selectedModel =
      rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal'
        ? rawModel.trim()
        : null;

    if (isCombo) {
      const combo = comboMap.get(id);
      if (!combo || combo.is_active !== true) {
        throw makeHttpError(`Combo "${item?.name || 'Combo'}" is currently unavailable.`, 400, 'UNAVAILABLE_COMBO');
      }

      // Derive trusted combo components exclusively from database combo_items (never trust client quantities)
      const dbComponents = comboItemsByComboId.get(combo.id) || [];
      if (dbComponents.length === 0) {
        throw makeHttpError(`Combo "${combo.name}" has no active constituent products configured.`, 400, 'INVALID_COMBO');
      }

      const trustedComponents = [];
      const aggregatedCompQty = new Map();
      for (const comp of dbComponents) {
        if (!comp.product_id) {
          throw makeHttpError(`Combo "${combo.name}" has an invalid component configuration.`, 400, 'INVALID_COMBO');
        }
        const compProd = comboComponentProdMap.get(comp.product_id);
        if (
          !compProd ||
          compProd.is_active !== true ||
          compProd.online_visible !== true ||
          compProd.approval_status !== 'APPROVED'
        ) {
          throw makeHttpError(`Component in combo "${combo.name}" is currently unavailable.`, 400, 'UNAVAILABLE_COMPONENT');
        }

        const rawQtyPerCombo = Number(comp.qty_per_combo);
        const qtyPerCombo = Number.isInteger(rawQtyPerCombo) && rawQtyPerCombo >= 1 ? rawQtyPerCombo : 1;
        aggregatedCompQty.set(comp.product_id, (aggregatedCompQty.get(comp.product_id) || 0) + qtyPerCombo);

        trustedComponents.push({
          product_id: comp.product_id,
          product_name: compProd.name || comp.product_name || 'Item',
          qty_per_combo: qtyPerCombo,
          quantity: qtyPerCombo,
        });
      }

      for (const [compProdId, totalPerCombo] of aggregatedCompQty.entries()) {
        const compProd = comboComponentProdMap.get(compProdId);
        const requiredUnits = totalPerCombo * requestedQty;
        productInfoById.set(compProdId, compProd);
        totalDemandByProduct.set(compProdId, (totalDemandByProduct.get(compProdId) || 0) + requiredUnits);

        const sellableCompStock = Math.max(0, Number(compProd.current_stock) || 0);
        if (sellableCompStock < requiredUnits) {
          throw makeHttpError(
            `Insufficient stock for combo "${combo.name}" (component "${compProd.name}": ${sellableCompStock} available, ${requiredUnits} required).`,
            409,
            'INSUFFICIENT_STOCK'
          );
        }
      }

      const unitPrice = Number(combo.selling_price);
      if (isNaN(unitPrice) || unitPrice <= 0) {
        throw makeHttpError(`Invalid price for combo "${combo.name}".`, 400, 'INVALID_PRICE');
      }

      const lineTotal = unitPrice * requestedQty;
      subtotal += lineTotal;

      let displayName = combo.name;
      if (selectedColor) displayName = `${displayName} - ${selectedColor}`;

      verifiedItems.push({
        product_id: null,
        combo_id: combo.id,
        is_combo: true,
        product_id_code: combo.combo_code || combo.code || null,
        product_name: displayName,
        product_type: 'combo',
        mobile_brand: null,
        mobile_model: selectedModel,
        selected_color: selectedColor,
        quantity: requestedQty,
        unit_price: unitPrice,
        discount_pct: 0,
        gst_pct: 18,
        line_total: lineTotal,
        combo_components: trustedComponents,
      });
    } else {
      const product = prodMap.get(id);
      if (
        !product ||
        product.is_active !== true ||
        product.online_visible !== true ||
        product.approval_status !== 'APPROVED'
      ) {
        throw makeHttpError(`Product "${item?.name || 'Item'}" is currently unavailable.`, 400, 'UNAVAILABLE_PRODUCT');
      }

      // Custom printed case: must carry the customer's uploaded photo and a model
      const isCustomCase = product.product_id === CUSTOM_CASE_PRODUCT_CODE;
      let customImagePath = null;
      if (isCustomCase) {
        customImagePath = item?.custom_image_path || null;
        if (!isValidCustomImagePath(customImagePath) || !(await customImageExists(db, customImagePath))) {
          throw makeHttpError('Your custom case photo is missing. Please upload it again on the Customise page.', 400, 'CUSTOM_IMAGE_MISSING');
        }
        if (!selectedModel) {
          throw makeHttpError('Please choose your phone model for the custom case.', 400, 'CUSTOM_MODEL_MISSING');
        }
      }

      productInfoById.set(product.id, product);
      totalDemandByProduct.set(product.id, (totalDemandByProduct.get(product.id) || 0) + requestedQty);

      const sellableStock = Math.max(0, Number(product.current_stock) || 0);
      if (sellableStock < requestedQty) {
        throw makeHttpError(
          `Insufficient stock for "${product.name}". Only ${sellableStock} unit(s) available.`,
          409,
          'INSUFFICIENT_STOCK'
        );
      }

      const unitPrice = Number(product.selling_price);
      if (isNaN(unitPrice) || unitPrice <= 0) {
        throw makeHttpError(`Invalid price for product "${product.name}".`, 400, 'INVALID_PRICE');
      }

      const lineTotal = unitPrice * requestedQty;
      subtotal += lineTotal;

      let displayName = product.name;
      if (selectedColor && !displayName.toLowerCase().includes(selectedColor.toLowerCase())) {
        displayName = `${displayName} - ${selectedColor}`;
      }

      verifiedItems.push({
        product_id: product.id,
        combo_id: null,
        is_combo: false,
        product_id_code: product.product_id,
        product_name: displayName,
        product_type: 'case',
        mobile_brand: product.mobile_brand || null,
        mobile_model: selectedModel,
        selected_color: selectedColor,
        quantity: requestedQty,
        unit_price: unitPrice,
        discount_pct: 0,
        gst_pct: 18,
        line_total: lineTotal,
        custom_image_path: customImagePath,
        // Used only for offer matching; not written to online_order_items
        category_id: product.category_id || null,
        subcategory_id: product.subcategory_id || null,
        collection: product.collection || null,
      });
    }
  }

  // Enforce aggregate stock check across all lines sharing any product_id (e.g. multiple models/combos)
  for (const [prodId, aggregateQty] of totalDemandByProduct.entries()) {
    const prod = productInfoById.get(prodId);
    const sellableStock = Math.max(0, Number(prod?.current_stock) || 0);
    if (sellableStock < aggregateQty) {
      throw makeHttpError(
        `Insufficient combined stock for "${prod?.name || prodId}": ${sellableStock} available, ${aggregateQty} required across cart items.`,
        409,
        'INSUFFICIENT_STOCK'
      );
    }
  }

  // Product offers (Buy X Get Y, bundles, qty discounts) priced on trusted DB prices
  const activeOffers = Array.isArray(offers) ? offers : await loadActiveOffers({ db });
  const offerResult = priceVerifiedItemsWithOffers(verifiedItems, activeOffers, { now });
  verifiedItems.forEach((it, idx) => {
    it.offer_discount = offerResult.lineDiscounts[String(idx)] || 0;
  });
  const offerDiscount = offerResult.discount;
  const netSubtotal = Math.round((subtotal - offerDiscount) * 100) / 100;

  const grandTotal = Math.round((netSubtotal + shippingFee) * 100) / 100;
  const gstAmount = Math.round((netSubtotal * 0.18) / 1.18);

  return {
    verifiedItems,
    subtotal,
    offerDiscount,
    appliedOffers: offerResult.applied,
    offersAllowCoupons: offerResult.allowCoupons,
    blockingOffer: offerResult.blockingOffer,
    shippingFee,
    grandTotal,
    gstAmount,
    validatedState,
    courierPartner,
  };
}

function normalizeComparableItems(items = []) {
  return (items || [])
    .map((it) => ({
      product_id: it.product_id || null,
      combo_id: it.combo_id || null,
      is_combo: Boolean(it.is_combo),
      quantity: Number(it.quantity) || 1,
      selected_color: (it.selected_color || '').trim().toLowerCase(),
      mobile_model: (it.mobile_model || '').trim().toLowerCase(),
      unit_price: Number(it.unit_price) || 0,
      custom_image_path: it.custom_image_path || null,
    }))
    .sort((a, b) =>
      `${a.product_id || ''}:${a.combo_id || ''}:${a.selected_color}:${a.mobile_model}:${a.quantity}:${a.custom_image_path || ''}`
        .localeCompare(`${b.product_id || ''}:${b.combo_id || ''}:${b.selected_color}:${b.mobile_model}:${b.quantity}:${b.custom_image_path || ''}`)
    );
}

export function buildShippingAddress(delivery = {}, validatedState) {
  return [
    String(delivery.address || '').trim(),
    String(delivery.city || '').trim(),
    validatedState,
    delivery.pincode ? `PIN: ${String(delivery.pincode).trim()}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * Reuses an identical recent PENDING online order (created within the last 15 minutes)
 * or creates a fresh PENDING order + online_order_items in Supabase.
 * Never deducts stock during order creation.
 */
export async function findOrCreatePendingOrder(
  { contact, delivery, validatedCart, onlineUserId = null, coupon = null },
  { db = serverSupabase } = {}
) {
  const effectiveGrandTotal = coupon
    ? Math.max(0, Number(coupon.grandTotal ?? validatedCart.grandTotal))
    : validatedCart.grandTotal;
  const cleanPhone = (contact.phone || '').replace(/\D/g, '');
  const cleanEmail = contact.email?.trim() ? contact.email.trim().toLowerCase() : null;
  const shippingAddress = buildShippingAddress(delivery, validatedCart.validatedState);

  const windowStart = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  try {
    const { data: recentPending, error: lookupErr } = await db
      .from('online_orders')
      .select('*, online_order_items(*)')
      .eq('customer_phone', cleanPhone)
      .eq('grand_total', effectiveGrandTotal)
      .eq('payment_status', 'PENDING')
      .eq('order_status', 'PENDING')
      .eq('source', 'WEBSITE')
      .gte('created_at', windowStart)
      .order('created_at', { ascending: false })
      .limit(5);

    if (!lookupErr && Array.isArray(recentPending) && recentPending.length > 0) {
      const targetItemsJson = JSON.stringify(normalizeComparableItems(validatedCart.verifiedItems));
      const matched = recentPending.find((ord) => {
        if ((ord.shipping_address || '').trim() !== shippingAddress) return false;
        if (onlineUserId && ord.online_user_id && ord.online_user_id !== onlineUserId) return false;
        const ordItemsJson = JSON.stringify(normalizeComparableItems(ord.online_order_items || []));
        return ordItemsJson === targetItemsJson;
      });

      if (matched) {
        const orderNumber = matched.order_number || `WS-ONL-${matched.id.slice(0, 6).toUpperCase()}`;
        return {
          dbOrder: {
            ...matched,
            order_number: orderNumber,
          },
          items: matched.online_order_items || [],
          reused: true,
        };
      }
    }
  } catch (dedupErr) {
    console.warn('[Orders] Pending-order dedup lookup note:', dedupErr.message);
  }

  const created = await createPendingInternalOrder(
    { contact: { ...contact, email: cleanEmail }, delivery, validatedCart, onlineUserId, coupon },
    { db }
  );
  return {
    ...created,
    reused: false,
  };
}

/**
 * Creates an internal order in Supabase with PENDING payment status before Razorpay order creation.
 */
export async function createPendingInternalOrder(
  { contact, delivery, validatedCart, onlineUserId = null, coupon = null },
  { db = serverSupabase } = {}
) {
  const offerDiscount = Math.max(0, Number(validatedCart.offerDiscount || 0));
  const couponDiscount = coupon ? Math.max(0, Number(coupon.discountAmount || 0)) : 0;
  const effectiveDiscount = Math.round((offerDiscount + couponDiscount) * 100) / 100;
  const effectiveShipping = coupon
    ? Math.max(0, Number(coupon.shippingFee ?? validatedCart.shippingFee))
    : validatedCart.shippingFee;
  const effectiveGrandTotal = coupon
    ? Math.max(0, Number(coupon.grandTotal ?? validatedCart.grandTotal))
    : validatedCart.grandTotal;
  const cleanPhone = (contact.phone || '').replace(/\D/g, '');
  const shippingAddress = buildShippingAddress(delivery, validatedCart.validatedState);

  const notesSummary = validatedCart.verifiedItems
    .map((it) => `${it.quantity}x ${it.product_name}${it.mobile_model ? ` (${it.mobile_model})` : ''}`)
    .join(', ');

  const orderPayload = {
    customer_id: null,
    online_user_id: onlineUserId || null,
    customer_name: contact.name.trim(),
    customer_phone: cleanPhone,
    customer_email: contact.email?.trim() || null,
    shipping_address: shippingAddress,
    billing_address: shippingAddress,
    shipping_state: validatedCart.validatedState,
    notes: notesSummary,
    subtotal: validatedCart.subtotal,
    discount_amount: effectiveDiscount,
    // Offer columns are only sent when an offer applied, so checkout keeps working
    // on a database where the product_offers migration has not been applied.
    ...(offerDiscount > 0
      ? {
          offer_discount_amount: offerDiscount,
          applied_offers: (validatedCart.appliedOffers || []).map((o) => ({
            offerId: o.offerId,
            name: o.name,
            offerType: o.offerType,
            discount: o.discount,
            units: o.units,
          })),
        }
      : {}),
    coupon_id: coupon?.id || null,
    coupon_code: coupon?.code || null,
    gst_amount: validatedCart.gstAmount,
    shipping_amount: effectiveShipping,
    grand_total: effectiveGrandTotal,
    payment_method: 'Online',
    payment_gateway: 'Razorpay',
    payment_status: 'PENDING',
    order_status: 'PENDING',
    source: 'WEBSITE',
  };

  const { data: dbOrder, error: orderErr } = await db
    .from('online_orders')
    .insert(orderPayload)
    .select()
    .single();

  if (orderErr) {
    console.error('[Orders] Failed to insert online_orders:', orderErr);
    throw makeHttpError('Database failed to create order: ' + orderErr.message, 500, 'DB_ERROR');
  }

  // Insert items preserving standalone vs combo identity & DB-derived combo_components
  const itemsToInsert = validatedCart.verifiedItems.map((it) => ({
    order_id: dbOrder.id,
    product_id: it.is_combo ? null : it.product_id,
    product_id_code: it.product_id_code || null,
    product_name: it.product_name,
    product_type: it.is_combo ? 'combo' : (it.product_type || 'case'),
    mobile_brand: it.mobile_brand || null,
    mobile_model: it.mobile_model || null,
    selected_color: it.selected_color || null,
    is_combo: Boolean(it.is_combo),
    combo_id: it.is_combo ? it.combo_id : null,
    combo_components: it.is_combo ? (it.combo_components || []) : null,
    quantity: it.quantity,
    unit_price: it.unit_price,
    discount_pct: 0,
    gst_pct: 18,
    line_total: it.line_total,
    ...(it.custom_image_path ? { custom_image_path: it.custom_image_path } : {}),
    ...(Number(it.offer_discount) > 0 ? { offer_discount: it.offer_discount } : {}),
  }));

  const { data: insertedItems, error: itemsErr } = await db
    .from('online_order_items')
    .insert(itemsToInsert)
    .select();

  if (itemsErr) {
    console.error('[Orders] Failed to insert online_order_items, rolling back header:', itemsErr);
    await db.from('online_orders').delete().eq('id', dbOrder.id);
    throw makeHttpError('Database failed to save order items: ' + itemsErr.message, 500, 'DB_ERROR');
  }

  const orderNumber = dbOrder.order_number || `WS-ONL-${dbOrder.id.slice(0, 6).toUpperCase()}`;

  return {
    dbOrder: {
      ...dbOrder,
      order_number: orderNumber,
    },
    items: insertedItems || [],
  };
}

/**
 * Links Razorpay Order ID to the internal order.
 * Strictly verifies and throws if linkage cannot be confirmed.
 */
export async function linkRazorpayOrder(orderId, razorpayOrderId, { db = serverSupabase } = {}) {
  if (!orderId || !razorpayOrderId) {
    throw makeHttpError('Both orderId and razorpayOrderId are required to link order.', 400, 'INVALID_INPUT');
  }

  // 1. Verify target order exists and check for prior conflicting linkage
  const { data: existing, error: fetchErr } = await db
    .from('online_orders')
    .select('id, razorpay_order_id, payment_status')
    .eq('id', orderId)
    .single();

  if (fetchErr || !existing) {
    throw makeHttpError(`Internal order ${orderId} not found in database: ${fetchErr?.message || 'Empty lookup'}`, 404, 'ORDER_NOT_FOUND');
  }

  if (existing.razorpay_order_id && existing.razorpay_order_id !== razorpayOrderId) {
    throw makeHttpError(
      `Order ${orderId} is already associated with another Razorpay order: ${existing.razorpay_order_id}`,
      409,
      'ORDER_LINK_CONFLICT'
    );
  }

  // 2. Perform linkage update
  const { data: updated, error } = await db
    .from('online_orders')
    .update({
      razorpay_order_id: razorpayOrderId,
      payment_reference: razorpayOrderId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .select()
    .single();

  if (error || !updated) {
    console.error('[Orders] Critical: Failed to link razorpay_order_id to order:', error?.message);
    throw makeHttpError(`Failed to link Razorpay Order ID to internal order: ${error?.message || 'No row updated'}`, 500, 'DB_ERROR');
  }

  return updated;
}

/**
 * Idempotently and atomically marks an order as PAID, deducts product/combo inventory,
 * and records the payment ledger strictly through the PostgreSQL finalize_online_order_payment RPC.
 * Never falls back to non-atomic client/JS inventory mutations.
 */
/**
 * Normalizes Razorpay payment.method values to match online_orders_payment_method_check:
 *   ('Online', 'COD', 'UPI', 'Card', 'Wallet')
 */
export function normalizeOnlinePaymentMethod(method) {
  const normalized = String(method || '').trim().toLowerCase();
  if (normalized === 'upi') return 'UPI';
  if (normalized === 'card') return 'Card';
  if (normalized === 'wallet') return 'Wallet';
  return 'Online';
}

export async function finalizePaidOrder(
  { orderId, razorpayOrderId, razorpayPaymentId, paymentMethod = 'Online' },
  { db = serverSupabase, refundOrder } = {}
) {
  if (!razorpayPaymentId || !String(razorpayPaymentId).startsWith('pay_')) {
    throw makeHttpError(`Invalid Razorpay payment ID for finalization: ${razorpayPaymentId}`, 400, 'INVALID_PAYMENT_ID');
  }

  // 1. Resolve internal order ID
  let targetOrderId = orderId;
  let targetRzpOrderId = razorpayOrderId;

  let query = db.from('online_orders').select('*, online_order_items(*)');
  if (targetOrderId) {
    query = query.eq('id', targetOrderId);
  } else if (targetRzpOrderId) {
    query = query.eq('razorpay_order_id', targetRzpOrderId);
  } else {
    throw makeHttpError('orderId or razorpayOrderId must be provided to finalize order.', 400, 'MISSING_ORDER_REF');
  }

  const { data: order, error: fetchErr } = await query.maybeSingle();

  if (fetchErr) {
    throw makeHttpError('Database error loading order: ' + fetchErr.message, 500, 'DB_ERROR');
  }
  if (!order) {
    throw makeHttpError('Order not found in database.', 404, 'ORDER_NOT_FOUND');
  }

  targetOrderId = order.id;
  targetRzpOrderId = targetRzpOrderId || order.razorpay_order_id;

  if (!targetRzpOrderId || !order.razorpay_order_id || order.razorpay_order_id !== targetRzpOrderId) {
    throw makeHttpError('Mismatched or missing Razorpay Order ID on internal order.', 400, 'ORDER_ID_MISMATCH');
  }

  // 1b. The order is already cancelled or returned.
  const currentStatus = String(order.order_status || '').toUpperCase();
  if (['CANCELLED', 'RETURNED'].includes(currentStatus)) {
    const samePayment = Boolean(order.razorpay_payment_id) && order.razorpay_payment_id === razorpayPaymentId;
    const unpaidCancel =
      currentStatus === 'CANCELLED' &&
      !order.razorpay_payment_id &&
      ['PENDING', 'FAILED'].includes(String(order.payment_status || 'PENDING').toUpperCase());

    // Second arrival of a payment we already cancelled (verify-payment and the
    // webhook both come in): tell the customer where their refund stands.
    // Never start a refund here; the shop may have settled it another way.
    if (samePayment && currentStatus === 'CANCELLED') {
      const refundStatus = String(order.refund_status || 'NONE').toUpperCase();
      const kind = /sold out/i.test(order.cancelled_reason || '')
        ? 'sold_out'
        : /unavailable/i.test(order.cancelled_reason || '')
          ? 'unavailable'
          : 'cancelled';
      throw makeHttpError(
        refundCustomerMessage({
          kind,
          orderNumber: order.order_number,
          amount: Number(order.grand_total || 0),
          refundStarted: refundStatus === 'PENDING' || refundStatus === 'PROCESSED',
        }),
        409,
        refundedErrorCode(kind)
      );
    }

    // Cancelled before the money arrived (customer or shop cancelled the unpaid
    // order while the payment was going through): record it and refund it.
    if (unpaidCancel) {
      console.warn(`[Orders] Payment ${razorpayPaymentId} arrived for cancelled order ${order.order_number}; refunding.`);
      const outcome = await cancelAndRefundOutOfStockOrder(
        {
          order,
          razorpayOrderId: targetRzpOrderId,
          razorpayPaymentId,
          paymentMethod: normalizeOnlinePaymentMethod(paymentMethod),
          kind: 'cancelled',
        },
        { db, refundOrder }
      );
      if (outcome) {
        throw makeHttpError(
          refundCustomerMessage({ ...outcome, kind: 'cancelled' }),
          409,
          refundedErrorCode('cancelled')
        );
      }
    }

    throw makeHttpError('Cannot finalize a cancelled or returned order.', 409, 'ORDER_CANCELLED_OR_RETURNED');
  }

  // 2. Always delegate to authoritative transactional PostgreSQL RPC (uses FOR UPDATE locking).
  //    The _with_hold version also turns this order's checkout hold into the
  //    real deduction in the same transaction; fall back if it isn't installed.
  const finalizeArgs = {
    p_order_id: targetOrderId,
    p_razorpay_order_id: targetRzpOrderId,
    p_razorpay_payment_id: razorpayPaymentId,
    p_payment_method: normalizeOnlinePaymentMethod(paymentMethod),
  };
  let { data: rpcResult, error: rpcErr } = await db.rpc('finalize_online_order_payment_with_hold', finalizeArgs);
  if (rpcErr && isMissingFunctionError(rpcErr)) {
    ({ data: rpcResult, error: rpcErr } = await db.rpc('finalize_online_order_payment', finalizeArgs));
  }

  // 2b. The money is in but the order can't be fulfilled: the stock is gone
  //     (another customer or the shop counter got the last piece), or the
  //     product was hidden, paused or removed while the customer paid.
  //     Cancel the order and refund in full.
  const finalizeMessage = rpcErr ? rpcErr.message : (!rpcResult?.success ? rpcResult?.error : null);
  const failKind = finalizeMessage ? unfulfillableReason(finalizeMessage) : null;
  if (failKind) {
    console.warn(`[Orders] Order ${order.order_number} cannot be fulfilled (${failKind}) after payment ${razorpayPaymentId}: ${finalizeMessage}`);
    const outcome = await cancelAndRefundOutOfStockOrder(
      {
        order,
        razorpayOrderId: targetRzpOrderId,
        razorpayPaymentId,
        paymentMethod: normalizeOnlinePaymentMethod(paymentMethod),
        kind: failKind,
      },
      { db, refundOrder }
    );
    if (outcome) {
      throw makeHttpError(refundCustomerMessage({ ...outcome, kind: failKind }), 409, refundedErrorCode(failKind));
    }
    // Database part not installed yet: keep the old behaviour below.
  }

  if (rpcErr) {
    const msg = String(rpcErr.message || '');
    const isRpcMissing =
      rpcErr.code === 'PGRST202' ||
      rpcErr.code === '42883' ||
      msg.includes('Could not find the function') ||
      (msg.includes('finalize_online_order_payment') && msg.includes('does not exist'));

    if (isRpcMissing) {
      console.error(
        '[Orders] CRITICAL ACTION REQUIRED: PostgreSQL RPC finalize_online_order_payment is unavailable. Refusing non-atomic fallback so inventory cannot diverge. Deploy supabase/migrations/20261126_finalize_online_order_payment_rpc.sql.',
        rpcErr
      );
      throw makeHttpError(
        'Atomic order finalization RPC is unavailable. Apply the finalize_online_order_payment database migration.',
        503,
        'RPC_UNAVAILABLE'
      );
    }

    const lowerMsg = msg.toLowerCase();
    const isConflict =
      lowerMsg.includes('insufficient') ||
      lowerMsg.includes('already exists in payments') ||
      lowerMsg.includes('already marked paid') ||
      lowerMsg.includes('credited to another order') ||
      lowerMsg.includes('cancelled or returned');

    console.error('[Orders] finalize_online_order_payment RPC reported error:', rpcErr);
    throw makeHttpError(
      `Database transaction failed: ${msg}`,
      isConflict ? 409 : 500,
      isConflict ? 'FINALIZATION_CONFLICT' : 'RPC_FAILURE'
    );
  }

  if (!rpcResult?.success) {
    const reason = rpcResult?.error || 'Order finalization rejected by database transaction.';
    const lowerReason = reason.toLowerCase();
    const isConflict =
      lowerReason.includes('already') ||
      lowerReason.includes('cancelled') ||
      lowerReason.includes('insufficient') ||
      lowerReason.includes('ledger');
    throw makeHttpError(reason, isConflict ? 409 : 400, 'FINALIZATION_REJECTED');
  }

  if (!rpcResult.already_processed && order.coupon_id) {
    const { data: redeemRes, error: redeemErr } = await db.rpc('redeem_coupon_for_order', {
      p_order_id: targetOrderId,
      p_coupon_id: order.coupon_id,
      p_coupon_code: order.coupon_code || '',
      p_customer_id: order.customer_id || null,
      // discount_amount also holds offer savings; the coupon's share is the rest
      p_discount_amount: Math.max(
        0,
        Number(order.discount_amount || 0) - Number(order.offer_discount_amount || 0)
      ),
    });
    if (redeemErr) {
      console.error('[orders.js] Coupon redemption RPC error:', redeemErr.message);
    } else if (redeemRes && redeemRes.success === false) {
      console.warn('[orders.js] Coupon redemption notice:', redeemRes.error);
    }
  }

  const { data: finalizedOrder } = await db
    .from('online_orders')
    .select('*, online_order_items(*)')
    .eq('id', targetOrderId)
    .single();

  return {
    alreadyProcessed: Boolean(rpcResult.already_processed),
    order: finalizedOrder || order,
  };
}

/**
 * Updates order to FAILED on confirmed payment failure.
 * Never overwrites an already-PAID or non-PENDING/fulfilled order.
 */
export async function markOrderPaymentFailed(
  { orderId, razorpayOrderId, reason },
  { db = serverSupabase } = {}
) {
  if (!orderId && !razorpayOrderId) return;

  let query = db.from('online_orders').update({
    payment_status: 'FAILED',
    notes: reason ? `Payment failed: ${reason}` : 'Payment failed on Razorpay checkout',
    updated_at: new Date().toISOString(),
  });

  if (orderId) {
    query = query.eq('id', orderId);
  } else {
    query = query.eq('razorpay_order_id', razorpayOrderId);
  }

  // Never downgrade already-paid or post-confirmation orders on late/out-of-order failure events
  query = query.neq('payment_status', 'PAID').in('order_status', ['PENDING', 'AWAITING_PAYMENT']);

  const { error } = await query;
  if (error) {
    console.warn('[Orders] Could not mark order as FAILED:', error.message);
  }
}
