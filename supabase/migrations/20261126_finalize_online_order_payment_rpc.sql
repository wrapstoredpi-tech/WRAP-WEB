-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: ATOMIC ONLINE ORDER FINALIZATION RPC (HARDENED)
-- File: supabase/migrations/20261126_finalize_online_order_payment_rpc.sql
-- Depends on: supabase/migrations/20261201_razorpay_schema_dependencies.sql
--             supabase/migrations/20261201_harden_sell_combo_reserved_and_snapshot.sql (sell_combo)
-- Mode: [ADDITIVE / SECURITY DEFINER RPC]
--
-- Rollback:
--   REVOKE ALL ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) FROM service_role;
--   DROP FUNCTION IF EXISTS public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT);
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.finalize_online_order_payment(
  p_order_id UUID,
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_payment_method TEXT DEFAULT 'Online'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_prod RECORD;
  v_sellable_stock INT;
  v_next_stock INT;
  v_combo_res JSONB;
  v_item_count INT := 0;
  v_customer_id UUID;
  v_cust RECORD;
  v_order_ref TEXT;
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  -- 0. Input parameter sanity checks
  IF p_order_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order ID is required');
  END IF;

  IF p_razorpay_order_id IS NULL OR pg_catalog.btrim(p_razorpay_order_id) = '' OR p_razorpay_order_id NOT LIKE 'order_%' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Valid Razorpay Order ID is required');
  END IF;

  IF p_razorpay_payment_id IS NULL OR pg_catalog.btrim(p_razorpay_payment_id) = '' OR p_razorpay_payment_id NOT LIKE 'pay_%' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Valid Razorpay Payment ID (pay_...) is required');
  END IF;

  -- 1. Acquire exclusive row lock on the target internal order
  SELECT * INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order not found in database');
  END IF;

  -- 1b. Preserve legitimate POS/Cash/non-Razorpay orders; never convert them into Razorpay payments
  IF (
    v_order.payment_gateway IS NOT NULL
    AND pg_catalog.btrim(v_order.payment_gateway) != ''
    AND pg_catalog.upper(pg_catalog.btrim(v_order.payment_gateway)) IS DISTINCT FROM 'RAZORPAY'
  ) OR pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.payment_method, ''))) IN ('CASH', 'POS', 'COD')
    OR pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.source, ''))) = 'POS' THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'POS, Cash, or non-Razorpay orders cannot be finalized as Razorpay payments'
    );
  END IF;

  -- 2. Verify Razorpay order ID association on the locked internal order
  IF v_order.razorpay_order_id IS NULL OR v_order.razorpay_order_id != p_razorpay_order_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Mismatched or missing Razorpay Order ID on internal order'
    );
  END IF;

  -- 3. Reject terminal cancelled/returned order states
  IF v_order.order_status IN ('CANCELLED', 'RETURNED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Cannot finalize a cancelled or returned order'
    );
  END IF;

  -- 4. Payment status state machine & strict idempotency checks
  --    - 'PAID': idempotent exit ONLY when:
  --        (a) v_order.razorpay_payment_id is non-empty and exactly matches p_razorpay_payment_id, AND
  --        (b) public.payments contains a matching paid ledger record for (online_order_id, razorpay_payment_id).
  --      Orders marked PAID with NULL/empty or mismatched razorpay_payment_id, or without a matching
  --      payment ledger record, are strictly rejected without modifying inventory or records.
  --    - 'PENDING', 'AUTHORIZED', 'FAILED': permitted transitions to PAID
  --    - Terminal states ('REFUNDED', 'PARTIALLY_REFUNDED', 'VOID', etc.): strictly rejected
  IF v_order.payment_status = 'PAID' THEN
    IF v_order.razorpay_payment_id IS NULL OR pg_catalog.btrim(v_order.razorpay_payment_id) = '' THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Order is already marked PAID without a recorded Razorpay Payment ID'
      );
    END IF;

    IF v_order.razorpay_payment_id IS DISTINCT FROM p_razorpay_payment_id THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Order is already marked PAID with a different Razorpay Payment ID'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.payments p
      WHERE p.online_order_id = v_order.id
        AND p.razorpay_payment_id = p_razorpay_payment_id
        AND pg_catalog.upper(pg_catalog.btrim(p.payment_status)) = 'PAID'
    ) THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Order is marked PAID, but no matching payment ledger record exists for this Razorpay Payment ID'
      );
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'success', TRUE,
      'already_processed', TRUE,
      'message', 'Order already paid',
      'order_id', v_order.id,
      'order_number', v_order.order_number
    );
  END IF;

  IF COALESCE(v_order.payment_status, 'PENDING') NOT IN ('PENDING', 'AUTHORIZED', 'FAILED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Cannot finalize order with payment_status=' || COALESCE(v_order.payment_status, 'NULL')
    );
  END IF;

  -- 5. Prevent payment ID reuse across different internal orders or payments
  IF EXISTS (
    SELECT 1 FROM public.online_orders
    WHERE razorpay_payment_id = p_razorpay_payment_id
      AND id != p_order_id
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Payment ID has already been credited to another order'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE razorpay_payment_id = p_razorpay_payment_id
      AND (online_order_id IS NULL OR online_order_id != p_order_id)
  ) THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Payment ID already exists in payments ledger for another order'
    );
  END IF;

  -- 6. Confirm order items exist before deducting inventory or finalizing
  SELECT pg_catalog.count(*) INTO v_item_count
  FROM public.online_order_items
  WHERE order_id = p_order_id;

  IF v_item_count <= 0 THEN
    RAISE EXCEPTION 'Order % has no line items to fulfill', p_order_id;
  END IF;

  v_order_ref := COALESCE(
    NULLIF(pg_catalog.btrim(v_order.order_number), ''),
    'WS-ONL-' || pg_catalog.upper(pg_catalog.left(v_order.id::text, 6))
  );

  -- 7. Deterministic Atomic Inventory Validation & Deduction
  --    Lock rows in deterministic product_id / combo_id order to prevent deadlocks.
  --    Any RAISE EXCEPTION rolls back ALL deductions in this transaction.
  FOR v_item IN (
    SELECT *
    FROM public.online_order_items
    WHERE order_id = p_order_id
    ORDER BY
      COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid) ASC,
      COALESCE(combo_id, '00000000-0000-0000-0000-000000000000'::uuid) ASC,
      id ASC
  ) LOOP
    IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Invalid line item quantity (%) on order item %', v_item.quantity, v_item.id;
    END IF;

    IF v_item.is_combo IS TRUE THEN
      IF v_item.combo_id IS NULL THEN
        RAISE EXCEPTION 'Combo line item % is missing combo_id', v_item.id;
      END IF;

      -- Require stored DB-derived purchase snapshot so online payments never fall back to live combo_items
      IF v_item.combo_components IS NULL
         OR pg_catalog.jsonb_typeof(v_item.combo_components) IS DISTINCT FROM 'array'
         OR pg_catalog.jsonb_array_length(v_item.combo_components) <= 0 THEN
        RAISE EXCEPTION 'Combo line item % ("%") is missing valid stored combo_components snapshot',
          v_item.id,
          COALESCE(v_item.product_name, 'Combo');
      END IF;

      -- Delegate strictly to the existing atomic combo engine (public.sell_combo),
      -- passing the server-trusted purchase snapshot (combo_components) so mid-checkout
      -- combo edits cannot change which component products get deducted.
      -- Do NOT catch or suppress exceptions: any error or success=false aborts and rolls back.
      v_combo_res := public.sell_combo(
        v_item.combo_id,
        v_item.quantity,
        'ONLINE',
        v_order_ref,
        NULL,
        v_item.combo_components
      );

      IF v_combo_res IS NULL OR COALESCE((v_combo_res->>'success')::boolean, FALSE) IS NOT TRUE THEN
        RAISE EXCEPTION 'Combo inventory deduction failed for combo %: %',
          v_item.combo_id,
          COALESCE(v_combo_res->>'error', 'sell_combo returned unsuccessful result');
      END IF;

    ELSE
      IF v_item.product_id IS NULL THEN
        RAISE EXCEPTION 'Standalone line item % ("%") is missing product_id',
          v_item.id,
          COALESCE(v_item.product_name, 'Unknown');
      END IF;

      -- Lock product row exclusively
      SELECT id, name, current_stock, reserved_stock, is_active, online_visible, approval_status
      INTO v_prod
      FROM public.products
      WHERE id = v_item.product_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Product % ("%") not found in inventory',
          v_item.product_id,
          COALESCE(v_item.product_name, 'Unknown');
      END IF;

      -- Fail closed on NULL/FALSE flags and rejected/missing approval status
      IF v_prod.is_active IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Product "%" (%) is inactive and cannot be fulfilled',
          v_prod.name,
          v_prod.id;
      END IF;

      IF v_prod.online_visible IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Product "%" (%) is not enabled for online fulfillment',
          v_prod.name,
          v_prod.id;
      END IF;

      IF v_prod.approval_status IS DISTINCT FROM 'APPROVED' THEN
        RAISE EXCEPTION 'Product "%" (%) is not approved for online sale (approval_status=%)',
          v_prod.name,
          v_prod.id,
          COALESCE(v_prod.approval_status, '<NULL>');
      END IF;

      -- Use current_stock as authoritative available stock (no reserved-stock subtraction)
      v_sellable_stock := GREATEST(0, COALESCE(v_prod.current_stock, 0));
      IF v_sellable_stock < v_item.quantity THEN
        RAISE EXCEPTION 'Insufficient sellable stock for "%": requested %, available % (current_stock %)',
          v_prod.name,
          v_item.quantity,
          v_sellable_stock,
          COALESCE(v_prod.current_stock, 0);
      END IF;

      v_next_stock := COALESCE(v_prod.current_stock, 0) - v_item.quantity;

      UPDATE public.products
      SET current_stock = v_next_stock,
          updated_at = v_now
      WHERE id = v_item.product_id;

      -- Record inventory movement audit trail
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
        COALESCE(v_prod.current_stock, 0),
        v_next_stock,
        'ONLINE sale via Razorpay (' || p_razorpay_payment_id || ')',
        v_order_ref,
        'website'
      );
    END IF;
  END LOOP;

  -- 8. Upsert CRM customer stats in public.customers (omnichannel POS sync)
  --    Note: online_orders.customer_id references public.customers(id), while
  --    online_orders.online_user_id tracks authenticated public.online_user(id).
  IF v_order.customer_phone IS NOT NULL AND pg_catalog.btrim(v_order.customer_phone) != '' THEN
    SELECT * INTO v_cust
    FROM public.customers
    WHERE phone = v_order.customer_phone
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      v_customer_id := v_cust.id;
      UPDATE public.customers SET
        name = COALESCE(v_order.customer_name, name),
        email = COALESCE(v_order.customer_email, email),
        address = COALESCE(v_order.shipping_address, address),
        total_orders = COALESCE(total_orders, 0) + 1,
        total_spent = COALESCE(total_spent, 0) + COALESCE(v_order.grand_total, 0),
        last_purchase_at = v_now,
        updated_at = v_now
      WHERE id = v_customer_id;
    ELSE
      INSERT INTO public.customers (
        name, phone, email, address, total_orders, total_spent, last_purchase_at
      ) VALUES (
        v_order.customer_name, v_order.customer_phone, v_order.customer_email,
        v_order.shipping_address, 1, COALESCE(v_order.grand_total, 0), v_now
      ) RETURNING id INTO v_customer_id;
    END IF;
  END IF;

  -- 9. Insert payment record exactly once.
  -- Reject ANY pre-existing payment ID. Do not silently skip the ledger insert.
  IF EXISTS (
    SELECT 1
    FROM public.payments
    WHERE razorpay_payment_id = p_razorpay_payment_id
  ) THEN
    RAISE EXCEPTION
      'Razorpay Payment ID % already exists in payments ledger',
      p_razorpay_payment_id;
  END IF;

  INSERT INTO public.payments (
    invoice_id,
    online_order_id,
    amount,
    payment_method,
    reference,
    payment_status,
    refund_status,
    refund_amount,
    razorpay_order_id,
    razorpay_payment_id,
    updated_at
  ) VALUES (
    NULL,
    v_order.id,
    v_order.grand_total,
    COALESCE(NULLIF(pg_catalog.btrim(p_payment_method), ''), 'Online'),
    p_razorpay_payment_id,
    'PAID',
    'NONE',
    0,
    p_razorpay_order_id,
    p_razorpay_payment_id,
    v_now
  );

  -- 10. Update order to CONFIRMED & PAID only after all inventory & payment writes succeed
  UPDATE public.online_orders SET
    customer_id = COALESCE(v_order.customer_id, v_customer_id),
    payment_gateway = COALESCE(NULLIF(pg_catalog.btrim(payment_gateway), ''), 'Razorpay'),
    payment_status = 'PAID',
    order_status = 'CONFIRMED',
    payment_reference = p_razorpay_payment_id,
    razorpay_payment_id = p_razorpay_payment_id,
    payment_method = COALESCE(NULLIF(pg_catalog.btrim(p_payment_method), ''), 'Online'),
    payment_verified_at = v_now,
    updated_at = v_now
  WHERE id = v_order.id;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'already_processed', FALSE,
    'order_id', v_order.id,
    'order_number', v_order_ref,
    'customer_id', v_customer_id,
    'online_user_id', v_order.online_user_id
  );
END;
$$;

-- Strictly lock down execution privileges on SECURITY DEFINER RPC
REVOKE ALL ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_online_order_payment(UUID, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
