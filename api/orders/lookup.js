import { serverSupabase } from '../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  try {
    const { orderId, orderNumber, phone } = req.body || {};
    const cleanOrderId = (orderId || '').trim();
    const cleanOrderNumber = (orderNumber || '').trim();
    const cleanPhone = (phone || '').trim().replace(/\D/g, '');

    if (!cleanOrderId && !cleanOrderNumber) {
      return res.status(400).json({ error: 'Order reference number is required.' });
    }

    // 1. Check if caller has an active authenticated customer session
    let authenticatedUser = null;
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const { data: { user }, error: authErr } = await serverSupabase.auth.getUser(token);
        if (!authErr && user) {
          authenticatedUser = user;
        }
      } catch (authEx) {
        console.warn('[Order Lookup] Auth check note:', authEx.message);
      }
    }

    // 2. Query target order from database
    let query = serverSupabase
      .from('online_orders')
      .select('*, online_order_items(*)');

    if (cleanOrderId && cleanOrderId.length === 36 && cleanOrderId.includes('-')) {
      query = query.eq('id', cleanOrderId);
    } else if (cleanOrderNumber) {
      query = query.eq('order_number', cleanOrderNumber);
    } else {
      query = query.eq('order_number', cleanOrderId);
    }

    const { data: order, error: fetchErr } = await query.maybeSingle();

    if (fetchErr || !order) {
      return res.status(404).json({ error: 'Order not found. Please verify your order reference.' });
    }

    // 3. Authorization Check:
    // A. Authenticated customer who owns the order
    const isOwner =
      authenticatedUser &&
      ((order.customer_id && order.customer_id === authenticatedUser.id) ||
        (order.customer_email &&
          authenticatedUser.email &&
          order.customer_email.toLowerCase() === authenticatedUser.email.toLowerCase()));

    // B. Guest verification: Caller must provide the phone number that matches customer_phone
    const orderPhone = (order.customer_phone || '').replace(/\D/g, '');
    const isPhoneMatch =
      cleanPhone.length >= 10 &&
      orderPhone.length >= 10 &&
      (cleanPhone.slice(-10) === orderPhone.slice(-10));

    if (!isOwner && !isPhoneMatch) {
      return res.status(403).json({
        error: 'Phone number verification failed. Please enter the 10-digit mobile number used when ordering.',
      });
    }

    // 4. Return sanitized order details
    const sanitizedItems = (order.online_order_items || []).map((it) => {
      const rawModel = it.mobile_model || it.selected_model || null;
      const model =
        rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal'
          ? rawModel.trim()
          : null;
      return {
        id: it.id,
        name: it.product_name,
        product_name: it.product_name,
        product_id: it.product_id,
        product_id_code: it.product_id_code,
        selected_model: model,
        mobile_model: model,
        quantity: it.quantity,
        unit_price: Number(it.unit_price || 0),
        price: Number(it.unit_price || 0),
        color: it.selected_color || it.color || null,
        line_total: Number(it.line_total || (it.quantity * (it.unit_price || 0))),
        is_combo: it.product_type === 'combo' || it.is_combo,
      };
    });

    return res.status(200).json({
      success: true,
      order: {
        id: order.id,
        orderId: order.order_number,
        order_number: order.order_number,
        createdAt: order.created_at,
        created_at: order.created_at,
        order_status: order.order_status,
        status: order.order_status,
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        payment_reference: order.payment_reference,
        razorpay_payment_id: order.razorpay_payment_id,
        shipping_address: order.shipping_address,
        shipping_state: order.shipping_state,
        subtotal: Number(order.subtotal || 0),
        shippingFee: Number(order.shipping_amount || 0),
        shipping_amount: Number(order.shipping_amount || 0),
        total: Number(order.grand_total || 0),
        grand_total: Number(order.grand_total || 0),
        tracking_number: order.tracking_number,
        courier_partner: order.courier_name || order.courier_partner,
        courier_name: order.courier_name || order.courier_partner,
        tracking_url: order.tracking_url,
        cancelled_reason: order.cancelled_reason,
        refund_status: order.refund_status,
        items: sanitizedItems,
        contact: {
          name: order.customer_name,
          phone: order.customer_phone,
          email: order.customer_email,
        },
        delivery: {
          address: order.shipping_address,
          state: order.shipping_state,
        },
      },
    });
  } catch (err) {
    console.error('[Order Lookup] Error:', err);
    return res.status(500).json({ error: 'Internal server error looking up order.' });
  }
}
