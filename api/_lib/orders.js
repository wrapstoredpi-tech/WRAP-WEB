import { serverSupabase } from './supabase.js';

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

/**
 * Validates cart items against real database prices and stock levels.
 * Prevents client-side price tampering.
 */
export async function validateAndCalculateCart(items = [], rawState = 'Tamil Nadu') {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Cart is empty.');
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
    const isCombo = Boolean(it.is_combo || it.product?.is_combo);
    const id = it.productId || it.product?.id || it.id;
    if (isCombo) {
      if (id) comboIds.push(id);
    } else {
      if (id) productIds.push(id);
    }
  }

  // Fetch verified products from DB
  let dbProducts = [];
  if (productIds.length > 0) {
    const { data: prods, error: pErr } = await serverSupabase
      .from('products')
      .select('id, name, product_id, selling_price, current_stock, is_active, online_visible, mobile_brand, mobile_model')
      .in('id', productIds);

    if (pErr) {
      throw new Error('Database error validating products: ' + pErr.message);
    }
    dbProducts = prods || [];
  }

  // Fetch verified combos from DB
  let dbCombos = [];
  if (comboIds.length > 0) {
    const { data: combos, error: cErr } = await serverSupabase
      .from('combos')
      .select('id, name, selling_price, is_active, items')
      .in('id', comboIds);

    if (cErr) {
      throw new Error('Database error validating combos: ' + cErr.message);
    }
    dbCombos = combos || [];
  }

  const prodMap = new Map(dbProducts.map((p) => [p.id, p]));
  const comboMap = new Map(dbCombos.map((c) => [c.id, c]));

  const verifiedItems = [];
  let subtotal = 0;

  for (const item of items) {
    const isCombo = Boolean(item.is_combo || item.product?.is_combo);
    const id = item.productId || item.product?.id || item.id;
    const requestedQty = Math.max(1, Number(item.quantity) || 1);
    const selectedColor = item.selected_color || item.color || null;
    const rawModel = item.selected_model || item.mobile_model || item.product?.mobile_model || null;
    const selectedModel =
      rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal'
        ? rawModel.trim()
        : null;

    if (isCombo) {
      const combo = comboMap.get(id);
      if (!combo || combo.is_active === false) {
        throw new Error(`Combo "${item.name || 'Combo'}" is currently unavailable.`);
      }

      const unitPrice = Number(combo.selling_price);
      if (isNaN(unitPrice) || unitPrice <= 0) {
        throw new Error(`Invalid price for combo "${combo.name}".`);
      }

      const lineTotal = unitPrice * requestedQty;
      subtotal += lineTotal;

      let displayName = combo.name;
      if (selectedColor) displayName = `${displayName} - ${selectedColor}`;

      verifiedItems.push({
        product_id: null,
        combo_id: combo.id,
        is_combo: true,
        product_id_code: null,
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
        combo_items: combo.items || [],
      });
    } else {
      const product = prodMap.get(id);
      if (!product || product.is_active === false || product.online_visible === false) {
        throw new Error(`Product "${item.name || 'Item'}" is currently unavailable.`);
      }

      const availableStock = Number(product.current_stock) || 0;
      if (availableStock < requestedQty) {
        throw new Error(
          `Insufficient stock for "${product.name}". Only ${availableStock} unit(s) available.`
        );
      }

      const unitPrice = Number(product.selling_price);
      if (isNaN(unitPrice) || unitPrice <= 0) {
        throw new Error(`Invalid price for product "${product.name}".`);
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
      });
    }
  }

  const grandTotal = subtotal + shippingFee;
  const gstAmount = Math.round((subtotal * 0.18) / 1.18);

  return {
    verifiedItems,
    subtotal,
    shippingFee,
    grandTotal,
    gstAmount,
    validatedState,
    courierPartner,
  };
}

/**
 * Creates an internal order in Supabase with PENDING payment status before Razorpay order creation.
 */
export async function createPendingInternalOrder({ contact, delivery, validatedCart, customerId = null }) {
  const cleanPhone = (contact.phone || '').replace(/\D/g, '');
  const shippingAddress = [
    delivery.address,
    delivery.city,
    validatedCart.validatedState,
    delivery.pincode ? `PIN: ${delivery.pincode}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const notesSummary = validatedCart.verifiedItems
    .map((it) => `${it.quantity}x ${it.product_name}${it.mobile_model ? ` (${it.mobile_model})` : ''}`)
    .join(', ');

  const orderPayload = {
    customer_id: customerId || null,
    customer_name: contact.name.trim(),
    customer_phone: cleanPhone,
    customer_email: contact.email?.trim() || null,
    shipping_address: shippingAddress,
    billing_address: shippingAddress,
    shipping_state: validatedCart.validatedState,
    notes: notesSummary,
    subtotal: validatedCart.subtotal,
    discount_amount: 0,
    gst_amount: validatedCart.gstAmount,
    shipping_amount: validatedCart.shippingFee,
    grand_total: validatedCart.grandTotal,
    payment_method: 'Online',
    payment_gateway: 'Razorpay',
    payment_status: 'PENDING',
    order_status: 'PENDING',
    source: 'WEBSITE',
  };

  const { data: dbOrder, error: orderErr } = await serverSupabase
    .from('online_orders')
    .insert(orderPayload)
    .select()
    .single();

  if (orderErr) {
    console.error('[Orders] Failed to insert online_orders:', orderErr);
    throw new Error('Database failed to create order: ' + orderErr.message);
  }

  // Insert items using confirmed table schema
  const itemsToInsert = validatedCart.verifiedItems.map((it) => ({
    order_id: dbOrder.id,
    product_id: it.product_id,
    product_id_code: it.product_id_code,
    product_name: it.product_name,
    product_type: it.product_type || 'case',
    mobile_brand: it.mobile_brand || null,
    mobile_model: it.mobile_model || null,
    quantity: it.quantity,
    unit_price: it.unit_price,
    discount_pct: 0,
    gst_pct: 18,
    line_total: it.line_total,
  }));

  let { data: insertedItems, error: itemsErr } = await serverSupabase
    .from('online_order_items')
    .insert(itemsToInsert)
    .select();

  if (itemsErr && (itemsErr.code === '23503' || itemsErr.message?.includes('foreign key'))) {
    console.warn('[Orders] Foreign key violation on product_id. Retrying with product_id: null:', itemsErr.message);
    const sanitizedItems = itemsToInsert.map((it) => ({ ...it, product_id: null }));
    const retryRes = await serverSupabase
      .from('online_order_items')
      .insert(sanitizedItems)
      .select();
    insertedItems = retryRes.data;
    itemsErr = retryRes.error;
  }

  if (itemsErr) {
    console.error('[Orders] Failed to insert online_order_items, rolling back header:', itemsErr);
    await serverSupabase.from('online_orders').delete().eq('id', dbOrder.id);
    throw new Error('Database failed to save order items: ' + itemsErr.message);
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
export async function linkRazorpayOrder(orderId, razorpayOrderId) {
  if (!orderId || !razorpayOrderId) {
    throw new Error('Both orderId and razorpayOrderId are required to link order.');
  }

  // 1. Verify target order exists and check for prior conflicting linkage
  const { data: existing, error: fetchErr } = await serverSupabase
    .from('online_orders')
    .select('id, razorpay_order_id, payment_status')
    .eq('id', orderId)
    .single();

  if (fetchErr || !existing) {
    throw new Error(`Internal order ${orderId} not found in database: ${fetchErr?.message || 'Empty lookup'}`);
  }

  if (existing.razorpay_order_id && existing.razorpay_order_id !== razorpayOrderId) {
    throw new Error(
      `Order ${orderId} is already associated with another Razorpay order: ${existing.razorpay_order_id}`
    );
  }

  // 2. Perform linkage update
  const { data: updated, error } = await serverSupabase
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
    throw new Error(`Failed to link Razorpay Order ID to internal order: ${error?.message || 'No row updated'}`);
  }

  return updated;
}

/**
 * Idempotently and atomically marks an order as PAID, performs inventory deduction, and records payment.
 * Invokes the transactional PostgreSQL function finalize_online_order_payment.
 * Employs atomic conditional updates as a defense-in-depth barrier against concurrent double execution.
 */
export async function finalizePaidOrder({ orderId, razorpayOrderId, razorpayPaymentId, paymentMethod = 'Online' }) {
  if (!razorpayPaymentId || !razorpayPaymentId.startsWith('pay_')) {
    throw new Error(`Invalid Razorpay payment ID for finalization: ${razorpayPaymentId}`);
  }

  // 1. Resolve internal order ID
  let targetOrderId = orderId;
  let targetRzpOrderId = razorpayOrderId;

  let query = serverSupabase.from('online_orders').select('*, online_order_items(*)');
  if (targetOrderId) {
    query = query.eq('id', targetOrderId);
  } else if (targetRzpOrderId) {
    query = query.eq('razorpay_order_id', targetRzpOrderId);
  } else {
    throw new Error('orderId or razorpayOrderId must be provided to finalize order.');
  }

  const { data: order, error: fetchErr } = await query.maybeSingle();

  if (fetchErr || !order) {
    throw new Error('Order not found in database: ' + (fetchErr?.message || 'Empty lookup'));
  }

  targetOrderId = order.id;
  targetRzpOrderId = targetRzpOrderId || order.razorpay_order_id;

  // 2. Early Idempotency Check: If already marked PAID, exit immediately
  if (order.payment_status === 'PAID') {
    return {
      alreadyProcessed: true,
      order,
    };
  }

  // 3. Attempt Execution via Transactional PostgreSQL RPC
  try {
    const { data: rpcResult, error: rpcErr } = await serverSupabase.rpc('finalize_online_order_payment', {
      p_order_id: targetOrderId,
      p_razorpay_order_id: targetRzpOrderId,
      p_razorpay_payment_id: razorpayPaymentId,
      p_payment_method: paymentMethod,
    });

    if (!rpcErr && rpcResult?.success) {
      const { data: finalizedOrder } = await serverSupabase
        .from('online_orders')
        .select('*, online_order_items(*)')
        .eq('id', targetOrderId)
        .single();

      return {
        alreadyProcessed: Boolean(rpcResult.already_processed),
        order: finalizedOrder || order,
      };
    }

    if (rpcErr && !rpcErr.message?.includes('function') && !rpcErr.message?.includes('does not exist')) {
      console.error('[Orders] finalize_online_order_payment RPC reported error:', rpcErr);
      throw new Error(`Database transaction failed: ${rpcErr.message}`);
    }
  } catch (rpcEx) {
    if (!rpcEx.message?.includes('does not exist')) {
      throw rpcEx;
    }
  }

  // 4. Concurrency Guard: Atomic Conditional Transition
  // Uses payment_status != 'PAID' in WHERE clause so only ONE concurrent thread can succeed
  const now = new Date().toISOString();
  const { data: transitionedOrder, error: transErr } = await serverSupabase
    .from('online_orders')
    .update({
      payment_status: 'PAID',
      order_status: 'CONFIRMED',
      razorpay_payment_id: razorpayPaymentId,
      payment_reference: razorpayPaymentId,
      payment_method: paymentMethod,
      payment_verified_at: now,
      updated_at: now,
    })
    .eq('id', order.id)
    .neq('payment_status', 'PAID')
    .select()
    .maybeSingle();

  // If transitionedOrder is null, another concurrent thread already finalized the order
  if (!transitionedOrder) {
    const { data: currentPaidOrder } = await serverSupabase
      .from('online_orders')
      .select('*, online_order_items(*)')
      .eq('id', order.id)
      .single();

    return {
      alreadyProcessed: true,
      order: currentPaidOrder || order,
    };
  }

  const orderNumber = transitionedOrder.order_number || `WS-ONL-${transitionedOrder.id.slice(0, 6).toUpperCase()}`;

  // 5. Deduct inventory under single-thread guarantee
  const items = order.online_order_items || [];
  for (const item of items) {
    const itemQty = Math.max(1, Number(item.quantity) || 1);

    if (item.is_combo && item.combo_id) {
      try {
        await serverSupabase.rpc('sell_combo', {
          p_combo_id: item.combo_id,
          p_qty: itemQty,
          p_channel: 'ONLINE',
          p_reference: orderNumber,
          p_performed_by: null,
        });
      } catch (e) {
        console.warn('[Orders] sell_combo RPC note:', e.message);
      }
    } else if (item.product_id) {
      try {
        const { data: prod } = await serverSupabase
          .from('products')
          .select('current_stock')
          .eq('id', item.product_id)
          .single();

        if (prod) {
          const prev = Number(prod.current_stock) || 0;
          const next = Math.max(0, prev - itemQty);
          await serverSupabase.from('products').update({ current_stock: next }).eq('id', item.product_id);
          await serverSupabase.from('inventory_movements').insert({
            product_id: item.product_id,
            movement_type: 'ONLINE_SALE',
            quantity: itemQty,
            previous_stock: prev,
            new_stock: next,
            reason: `ONLINE sale via Razorpay (${razorpayPaymentId})`,
            reference_id: orderNumber,
            channel: 'website',
          });
        }
      } catch (e) {
        console.warn('[Orders] Inventory movement note:', e.message);
      }
    }
  }

  // 6. Record payment in payments table
  try {
    await serverSupabase.from('payments').insert({
      online_order_id: order.id,
      amount: order.grand_total,
      payment_method: paymentMethod,
      reference: razorpayPaymentId,
      payment_status: 'PAID',
      razorpay_order_id: targetRzpOrderId,
      razorpay_payment_id: razorpayPaymentId,
    });
  } catch (payErr) {
    console.warn('[Orders] Payments table insert note:', payErr.message);
  }

  return {
    alreadyProcessed: false,
    order: transitionedOrder,
  };
}

/**
 * Updates order to FAILED on payment failure.
 */
export async function markOrderPaymentFailed({ orderId, razorpayOrderId, reason }) {
  let query = serverSupabase.from('online_orders').update({
    payment_status: 'FAILED',
    notes: reason ? `Payment failed: ${reason}` : 'Payment failed on Razorpay checkout',
    updated_at: new Date().toISOString(),
  });

  if (orderId) {
    query = query.eq('id', orderId);
  } else if (razorpayOrderId) {
    query = query.eq('razorpay_order_id', razorpayOrderId);
  }

  // Only fail if not already confirmed/paid
  query = query.neq('payment_status', 'PAID');

  const { error } = await query;
  if (error) {
    console.warn('[Orders] Could not mark order as FAILED:', error.message);
  }
}
