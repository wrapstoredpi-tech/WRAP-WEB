import { getRazorpayKeys, createRazorpayOrder } from '../_lib/razorpay.js';
import { validateAndCalculateCart, createPendingInternalOrder, linkRazorpayOrder } from '../_lib/orders.js';
import { checkRateLimit } from '../_lib/rateLimit.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  // 0. Rate limiting protection
  const rate = checkRateLimit(req, { limit: 25, windowMs: 60000 });
  if (rate.isRateLimited) {
    return res.status(429).json({ error: 'Too many order attempts. Please wait a moment before trying again.' });
  }

  try {
    const { contact, delivery, items } = req.body || {};

    // 1. Basic Payload Validation
    if (!contact || !contact.name || !contact.phone) {
      return res.status(400).json({ error: 'Valid customer name and phone are required.' });
    }

    if (!delivery || !delivery.address || !delivery.city || !delivery.pincode) {
      return res.status(400).json({ error: 'Complete delivery address and pincode are required.' });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Cart items cannot be empty.' });
    }

    // 2. Customer Authentication Validation (Server-side)
    let verifiedCustomerId = null;
    let verifiedCustomerEmail = null;

    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const { data: { user }, error: authErr } = await serverSupabase.auth.getUser(token);
        if (!authErr && user) {
          verifiedCustomerId = user.id;
          verifiedCustomerEmail = user.email;

          // Verify association with public.online_user
          const { data: onlineUser } = await serverSupabase
            .from('online_user')
            .select('id, email, phone, full_name')
            .eq('id', user.id)
            .maybeSingle();

          if (onlineUser) {
            verifiedCustomerId = onlineUser.id;
          }
        }
      } catch (authEx) {
        console.warn('[create-order] Auth token check note:', authEx.message);
      }
    }

    // 3. Fetch and calculate prices & availability securely from Supabase
    const validatedCart = await validateAndCalculateCart(items, delivery.state);

    if (validatedCart.grandTotal <= 0) {
      return res.status(400).json({ error: 'Calculated payable amount must be greater than zero.' });
    }

    // 4. Create Pending Internal Order in Database
    const orderContact = {
      ...contact,
      email: verifiedCustomerEmail || contact.email,
    };

    const { dbOrder } = await createPendingInternalOrder({
      contact: orderContact,
      delivery,
      validatedCart,
      customerId: verifiedCustomerId,
    });

    // 5. Create Order on Razorpay API (amount in paise)
    const amountInPaise = Math.round(validatedCart.grandTotal * 100);
    const rzpOrder = await createRazorpayOrder({
      amountInPaise,
      currency: 'INR',
      receipt: dbOrder.order_number,
      notes: {
        internal_order_id: dbOrder.id,
        order_number: dbOrder.order_number,
        customer_id: verifiedCustomerId || 'guest',
        customer_name: orderContact.name,
        customer_phone: orderContact.phone,
        customer_email: orderContact.email || '',
      },
    });

    // 6. Associate Razorpay Order ID with Internal Order (Strict, rollback on failure)
    try {
      await linkRazorpayOrder(dbOrder.id, rzpOrder.id);
    } catch (linkErr) {
      console.error('[create-order] Critical: linkRazorpayOrder failed, deleting pending order:', linkErr.message);
      await serverSupabase.from('online_orders').delete().eq('id', dbOrder.id);
      throw new Error(`Failed to associate payment gateway session: ${linkErr.message}`);
    }

    const { keyId } = getRazorpayKeys();

    return res.status(200).json({
      success: true,
      keyId,
      razorpayOrderId: rzpOrder.id,
      orderId: dbOrder.id,
      orderNumber: dbOrder.order_number,
      amount: rzpOrder.amount, // in paise
      currency: 'INR',
      subtotal: validatedCart.subtotal,
      shippingFee: validatedCart.shippingFee,
      total: validatedCart.grandTotal,
      contact: {
        name: contact.name,
        email: contact.email || '',
        phone: contact.phone,
      },
    });
  } catch (err) {
    console.error('[API create-order] Error creating order:', err);
    return res.status(500).json({
      error: err.message || 'An unexpected error occurred while creating order.',
    });
  }
}
