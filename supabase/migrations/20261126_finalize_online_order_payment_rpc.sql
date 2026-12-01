-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: ATOMIC ONLINE ORDER FINALIZATION RPC
-- File: supabase/migrations/20261126_finalize_online_order_payment_rpc.sql
-- Mode: [ADDITIVE / RPC] Creates concurrency-safe order finalization function.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT);
-- =============================================================================

CREATE OR REPLACE FUNCTION public.finalize_online_order_payment(
  p_order_id UUID,
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_payment_method TEXT DEFAULT 'Online'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_curr_stock INT;
  v_next_stock INT;
  v_customer_id UUID;
  v_cust RECORD;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  -- 1. Acquire exclusive row lock on the target order (blocks concurrent finalization threads)
  SELECT * INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Order not found in database');
  END IF;

  -- 2. Idempotency Check: if already PAID, exit cleanly with zero duplicate operations
  IF v_order.payment_status = 'PAID' THEN
    RETURN jsonb_build_object(
      'success', TRUE,
      'already_processed', TRUE,
      'message', 'Order already paid',
      'order_id', v_order.id,
      'order_number', v_order.order_number
    );
  END IF;

  -- 3. Verify Razorpay order ID association
  IF v_order.razorpay_order_id IS NULL OR v_order.razorpay_order_id != p_razorpay_order_id THEN
    RETURN jsonb_build_object(
      'success', FALSE,
      'error', 'Mismatched or missing Razorpay Order ID on internal order'
    );
  END IF;

  -- 4. Check that order is not in a terminal cancelled state
  IF v_order.order_status IN ('CANCELLED', 'RETURNED') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Cannot finalize a cancelled or returned order');
  END IF;

  -- 5. Check payment ID uniqueness across other orders
  IF EXISTS (
    SELECT 1 FROM public.online_orders
    WHERE razorpay_payment_id = p_razorpay_payment_id
      AND id != p_order_id
  ) THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Payment ID has already been credited to another order');
  END IF;

  -- 6. Atomic Inventory Deduction
  -- Lock each product row deterministically (ORDER BY product_id ASC) to prevent deadlocks
  FOR v_item IN (
    SELECT * FROM public.online_order_items
    WHERE order_id = p_order_id
    ORDER BY COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid) ASC
  ) LOOP
    IF v_item.is_combo IS TRUE AND v_item.combo_id IS NOT NULL THEN
      -- Deduct combo via sell_combo RPC if available
      BEGIN
        PERFORM public.sell_combo(
          v_item.combo_id,
          v_item.quantity,
          'ONLINE',
          v_order.order_number,
          NULL
        );
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'sell_combo notice for combo %: %', v_item.combo_id, SQLERRM;
      END;
    ELSIF v_item.product_id IS NOT NULL THEN
      -- Standalone product: lock product row and deduct current_stock atomically
      SELECT current_stock INTO v_curr_stock
      FROM public.products
      WHERE id = v_item.product_id
      FOR UPDATE;

      IF FOUND THEN
        v_next_stock := GREATEST(0, v_curr_stock - v_item.quantity);

        UPDATE public.products
        SET current_stock = v_next_stock,
            updated_at = v_now
        WHERE id = v_item.product_id;

        -- Record inventory audit trail
        INSERT INTO public.inventory_movements (
          product_id,
          movement_type,
          quantity,
          previous_stock,
          new_stock,
          reason,
          reference_id,
          channel
        ) VALUES (
          v_item.product_id,
          'ONLINE_SALE',
          v_item.quantity,
          v_curr_stock,
          v_next_stock,
          'ONLINE sale via Razorpay (' || p_razorpay_payment_id || ')',
          v_order.order_number,
          'website'
        );
      END IF;
    END IF;
  END LOOP;

  -- 7. Upsert customer stats in customers table (omnichannel sync)
  IF v_order.customer_phone IS NOT NULL AND TRIM(v_order.customer_phone) != '' THEN
    SELECT * INTO v_cust FROM public.customers WHERE phone = v_order.customer_phone LIMIT 1;
    IF FOUND THEN
      v_customer_id := v_cust.id;
      UPDATE public.customers SET
        name = COALESCE(v_order.customer_name, name),
        email = COALESCE(v_order.customer_email, email),
        address = COALESCE(v_order.shipping_address, address),
        total_orders = total_orders + 1,
        total_spent = total_spent + v_order.grand_total,
        last_purchase_at = v_now,
        updated_at = v_now
      WHERE id = v_customer_id;
    ELSE
      INSERT INTO public.customers (
        name, phone, email, address, total_orders, total_spent, last_purchase_at
      ) VALUES (
        v_order.customer_name, v_order.customer_phone, v_order.customer_email,
        v_order.shipping_address, 1, v_order.grand_total, v_now
      ) RETURNING id INTO v_customer_id;
    END IF;
  END IF;

  -- 8. Insert record into payments table
  INSERT INTO public.payments (
    online_order_id,
    amount,
    payment_method,
    reference,
    payment_status,
    razorpay_order_id,
    razorpay_payment_id
  ) VALUES (
    v_order.id,
    v_order.grand_total,
    COALESCE(p_payment_method, 'Online'),
    p_razorpay_payment_id,
    'PAID',
    p_razorpay_order_id,
    p_razorpay_payment_id
  );

  -- 9. Update order to CONFIRMED and payment to PAID
  UPDATE public.online_orders SET
    customer_id = COALESCE(v_order.customer_id, v_customer_id),
    payment_status = 'PAID',
    order_status = 'CONFIRMED',
    payment_reference = p_razorpay_payment_id,
    razorpay_payment_id = p_razorpay_payment_id,
    payment_method = COALESCE(p_payment_method, 'Online'),
    payment_verified_at = v_now,
    updated_at = v_now
  WHERE id = v_order.id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'already_processed', FALSE,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'customer_id', v_customer_id
  );
END;
$$;

-- Grant execution to service_role (used by serverless API)
GRANT EXECUTE ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) TO service_role;
