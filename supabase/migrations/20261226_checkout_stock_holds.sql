-- ============================================================================
-- Checkout stock holds + automatic refund when stock runs out after payment
-- ============================================================================
--
-- NOT APPLIED TO LIVE YET. Apply only after the owner approves; then log it in
-- supabase/APPLIED_TO_LIVE.md. The API code works without it (no holds, and an
-- out-of-stock payment stays PENDING as before).
--
-- Problem this fixes: two customers could pay for the last piece at the same
-- time. The first payment took the stock; the second customer's money was
-- captured, finalize_online_order_payment refused the order ("Insufficient
-- sellable stock"), and the order sat in PENDING with nobody refunding it.
--
-- 1. Hold: /api/razorpay/create-order calls hold_online_order_stock() before
--    opening Razorpay. It adds the order's units to products.reserved_stock
--    for 15 minutes, so the website shows them as taken and a second buyer is
--    told straight away instead of after paying.
-- 2. Release: the hold goes away when the order is paid (it becomes a real
--    deduction), cancelled, deleted, or after 15 minutes (pg_cron, every 5
--    minutes, plus a sweep on every new hold).
-- 3. Refund: if a payment still arrives for stock that is gone (the hold ran
--    out, or the shop counter sold it), cancel_paid_order_out_of_stock() marks
--    the order CANCELLED + PAID with a payments row, and the API refunds it
--    in full through Razorpay.
--
-- POS counter sales ignore reserved_stock, as before: the counter is never
-- blocked by a website hold. If the counter sells a held piece, step 3 refunds
-- the website customer.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Holds table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.online_order_stock_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.online_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity INT NOT NULL CHECK (quantity > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  released_at TIMESTAMPTZ,
  release_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS online_order_stock_holds_active_uq
  ON public.online_order_stock_holds (order_id, product_id)
  WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS online_order_stock_holds_expiry_idx
  ON public.online_order_stock_holds (expires_at)
  WHERE released_at IS NULL;

ALTER TABLE public.online_order_stock_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.online_order_stock_holds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.online_order_stock_holds TO service_role;

-- ---------------------------------------------------------------------------
-- Release one order's holds
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_online_order_stock_hold(
  p_order_id UUID,
  p_reason TEXT DEFAULT 'released'
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_hold RECORD;
  v_count INT := 0;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN 0;
  END IF;

  -- product_id order keeps lock order the same as finalize_online_order_payment
  FOR v_hold IN
    SELECT h.id, h.product_id, h.quantity
    FROM public.online_order_stock_holds h
    WHERE h.order_id = p_order_id
      AND h.released_at IS NULL
    ORDER BY h.product_id
    FOR UPDATE
  LOOP
    UPDATE public.products
    SET reserved_stock = GREATEST(0, COALESCE(reserved_stock, 0) - v_hold.quantity)
    WHERE id = v_hold.product_id;

    UPDATE public.online_order_stock_holds
    SET released_at = pg_catalog.now(),
        release_reason = COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'released')
    WHERE id = v_hold.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Release every hold past its expiry
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_expired_stock_holds()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_order_id UUID;
  v_count INT := 0;
BEGIN
  FOR v_order_id IN
    SELECT DISTINCT h.order_id
    FROM public.online_order_stock_holds h
    WHERE h.released_at IS NULL
      AND h.expires_at < pg_catalog.now()
  LOOP
    v_count := v_count + public.release_online_order_stock_hold(v_order_id, 'expired');
  END LOOP;
  RETURN v_count;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Hold an order's stock while the customer pays
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hold_online_order_stock(
  p_order_id UUID,
  p_minutes INT DEFAULT 15
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_order RECORD;
  v_need RECORD;
  v_prod RECORD;
  v_available INT;
  v_minutes INT := LEAST(GREATEST(COALESCE(p_minutes, 15), 1), 60);
  v_expires TIMESTAMPTZ;
  v_other UUID;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order ID is required');
  END IF;

  PERFORM public.release_expired_stock_holds();

  SELECT id, order_status, payment_status, customer_phone
  INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order not found');
  END IF;

  IF v_order.order_status IS DISTINCT FROM 'PENDING'
     OR COALESCE(v_order.payment_status, 'PENDING') NOT IN ('PENDING', 'FAILED') THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order is not awaiting payment');
  END IF;

  v_expires := pg_catalog.now() + pg_catalog.make_interval(mins => v_minutes);

  -- Same order again (customer pressed Pay again): just extend the hold.
  IF EXISTS (
    SELECT 1 FROM public.online_order_stock_holds
    WHERE order_id = p_order_id AND released_at IS NULL
  ) THEN
    UPDATE public.online_order_stock_holds
    SET expires_at = v_expires
    WHERE order_id = p_order_id AND released_at IS NULL;
    RETURN pg_catalog.jsonb_build_object('success', TRUE, 'extended', TRUE, 'expires_at', v_expires);
  END IF;

  -- The same customer's earlier unpaid attempts must not block this one.
  IF v_order.customer_phone IS NOT NULL AND pg_catalog.btrim(v_order.customer_phone) <> '' THEN
    FOR v_other IN
      SELECT DISTINCT h.order_id
      FROM public.online_order_stock_holds h
      JOIN public.online_orders o ON o.id = h.order_id
      WHERE h.released_at IS NULL
        AND h.order_id <> p_order_id
        AND o.customer_phone = v_order.customer_phone
        AND o.order_status = 'PENDING'
        AND o.payment_status IN ('PENDING', 'FAILED')
    LOOP
      PERFORM public.release_online_order_stock_hold(v_other, 'replaced by a newer checkout');
    END LOOP;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS pg_temp.ws_hold_needs (
    product_id UUID PRIMARY KEY,
    quantity INT NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM pg_temp.ws_hold_needs;

  INSERT INTO pg_temp.ws_hold_needs (product_id, quantity)
  SELECT n.product_id, SUM(n.qty)::INT
  FROM (
    SELECT i.product_id, i.quantity AS qty
    FROM public.online_order_items i
    WHERE i.order_id = p_order_id
      AND i.is_combo IS NOT TRUE
      AND i.product_id IS NOT NULL
    UNION ALL
    SELECT (e->>'product_id')::UUID,
           GREATEST(1, COALESCE(
             NULLIF(pg_catalog.btrim(e->>'qty_per_combo'), '')::INT,
             NULLIF(pg_catalog.btrim(e->>'quantity'), '')::INT,
             1
           )) * i.quantity
    FROM public.online_order_items i
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
      CASE WHEN pg_catalog.jsonb_typeof(i.combo_components) = 'array'
           THEN i.combo_components ELSE '[]'::JSONB END
    ) AS e
    WHERE i.order_id = p_order_id
      AND i.is_combo IS TRUE
      AND (e->>'product_id') IS NOT NULL
  ) n
  JOIN public.products p ON p.id = n.product_id
  GROUP BY n.product_id;

  -- Pass 1: lock every product (product_id order) and check it is free.
  FOR v_need IN SELECT * FROM pg_temp.ws_hold_needs ORDER BY product_id LOOP
    SELECT id, name, current_stock, reserved_stock
    INTO v_prod
    FROM public.products
    WHERE id = v_need.product_id
    FOR UPDATE;

    v_available := COALESCE(v_prod.current_stock, 0) - COALESCE(v_prod.reserved_stock, 0);
    IF v_available < v_need.quantity THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'not_enough_free_stock',
        'product_id', v_prod.id,
        'product_name', v_prod.name,
        'available', GREATEST(0, v_available),
        'requested', v_need.quantity
      );
    END IF;
  END LOOP;

  -- Pass 2: all free, take them.
  FOR v_need IN SELECT * FROM pg_temp.ws_hold_needs ORDER BY product_id LOOP
    UPDATE public.products
    SET reserved_stock = COALESCE(reserved_stock, 0) + v_need.quantity
    WHERE id = v_need.product_id;

    INSERT INTO public.online_order_stock_holds (order_id, product_id, quantity, expires_at)
    VALUES (p_order_id, v_need.product_id, v_need.quantity, v_expires);
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'extended', FALSE,
    'expires_at', v_expires,
    'products', (SELECT pg_catalog.count(*) FROM pg_temp.ws_hold_needs)
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Finalize a payment, turning this order's hold into the real deduction.
-- Runs in one transaction: the hold is released and the stock deducted
-- together, so nobody can take the piece in between. If finalize refuses,
-- the hold is put back as it was.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_online_order_payment_with_hold(
  p_order_id UUID,
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_payment_method TEXT DEFAULT 'Online'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_res JSONB;
  v_detail TEXT;
BEGIN
  BEGIN
    PERFORM public.release_online_order_stock_hold(p_order_id, 'paid');
    v_res := public.finalize_online_order_payment(
      p_order_id, p_razorpay_order_id, p_razorpay_payment_id, p_payment_method
    );
    IF v_res IS NULL OR COALESCE((v_res->>'success')::BOOLEAN, FALSE) IS NOT TRUE THEN
      RAISE EXCEPTION USING
        ERRCODE = 'WSF01',
        MESSAGE = 'finalize_rejected',
        DETAIL = COALESCE(v_res::TEXT, '{"success":false,"error":"finalize returned nothing"}');
    END IF;
    RETURN v_res;
  EXCEPTION WHEN SQLSTATE 'WSF01' THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RETURN v_detail::JSONB;
  END;
END;
$function$;

-- ---------------------------------------------------------------------------
-- Payment arrived but the stock is gone: record the payment, cancel the
-- order, and let the API refund it. Idempotent for the same payment.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_paid_order_out_of_stock(
  p_order_id UUID,
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_payment_method TEXT DEFAULT 'Online',
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_order RECORD;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_reason TEXT := COALESCE(
    NULLIF(pg_catalog.btrim(p_reason), ''),
    'Sold out while the customer was paying. Refunded in full automatically.'
  );
  v_method TEXT := CASE
    WHEN p_payment_method IN ('Online', 'UPI', 'Card', 'Wallet') THEN p_payment_method
    ELSE 'Online'
  END;
BEGIN
  IF p_razorpay_payment_id IS NULL OR p_razorpay_payment_id NOT LIKE 'pay_%' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Valid Razorpay Payment ID (pay_...) is required');
  END IF;

  SELECT * INTO v_order FROM public.online_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order not found');
  END IF;

  IF v_order.razorpay_order_id IS NULL OR v_order.razorpay_order_id IS DISTINCT FROM p_razorpay_order_id THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Mismatched Razorpay Order ID');
  END IF;

  -- Already handled for this payment (verify-payment and the webhook both arrive).
  IF v_order.order_status = 'CANCELLED'
     AND v_order.razorpay_payment_id = p_razorpay_payment_id THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', TRUE, 'already_cancelled', TRUE,
      'order_id', v_order.id, 'order_number', v_order.order_number,
      'refund_status', v_order.refund_status
    );
  END IF;

  IF v_order.payment_status = 'PAID' THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Order is already paid');
  END IF;

  IF v_order.order_status IS DISTINCT FROM 'PENDING'
     OR COALESCE(v_order.payment_status, 'PENDING') NOT IN ('PENDING', 'FAILED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Order is not awaiting payment (status ' || COALESCE(v_order.order_status, 'NULL') || ')'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.online_orders
    WHERE razorpay_payment_id = p_razorpay_payment_id AND id <> p_order_id
  ) OR EXISTS (
    SELECT 1 FROM public.payments
    WHERE razorpay_payment_id = p_razorpay_payment_id
      AND (online_order_id IS NULL OR online_order_id <> p_order_id)
  ) THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Payment ID already belongs to another order');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.payments WHERE razorpay_payment_id = p_razorpay_payment_id
  ) THEN
    INSERT INTO public.payments (
      invoice_id, online_order_id, amount, payment_method, reference,
      payment_status, refund_status, refund_amount,
      razorpay_order_id, razorpay_payment_id, updated_at
    ) VALUES (
      NULL, v_order.id, v_order.grand_total, v_method, p_razorpay_payment_id,
      'PAID', 'NONE', 0,
      p_razorpay_order_id, p_razorpay_payment_id, v_now
    );
  END IF;

  UPDATE public.online_orders SET
    payment_gateway = COALESCE(NULLIF(pg_catalog.btrim(payment_gateway), ''), 'Razorpay'),
    payment_status = 'PAID',
    order_status = 'CANCELLED',
    payment_reference = p_razorpay_payment_id,
    razorpay_payment_id = p_razorpay_payment_id,
    payment_method = v_method,
    payment_verified_at = v_now,
    cancelled_at = v_now,
    cancelled_reason = v_reason,
    updated_at = v_now
  WHERE id = v_order.id;

  INSERT INTO public.online_order_status_history (
    order_id, from_status, to_status, payment_status, note, actor_type, created_at
  ) VALUES (
    v_order.id, v_order.order_status, 'CANCELLED', 'PAID', v_reason, 'SYSTEM', v_now
  );

  PERFORM public.release_online_order_stock_hold(v_order.id, 'sold out, order cancelled');

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE, 'already_cancelled', FALSE,
    'order_id', v_order.id, 'order_number', v_order.order_number,
    'refund_status', 'NONE'
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Release holds when an order is cancelled, returned or deleted
-- (create-order deletes a new order if Razorpay fails to open).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_online_orders_release_stock_hold()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.release_online_order_stock_hold(OLD.id, 'order deleted');
    RETURN OLD;
  END IF;

  IF NEW.order_status IN ('CANCELLED', 'RETURNED')
     AND OLD.order_status IS DISTINCT FROM NEW.order_status THEN
    PERFORM public.release_online_order_stock_hold(NEW.id, 'order cancelled');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS online_orders_release_stock_hold_on_delete ON public.online_orders;
CREATE TRIGGER online_orders_release_stock_hold_on_delete
  BEFORE DELETE ON public.online_orders
  FOR EACH ROW EXECUTE FUNCTION public.trg_online_orders_release_stock_hold();

DROP TRIGGER IF EXISTS online_orders_release_stock_hold_on_cancel ON public.online_orders;
CREATE TRIGGER online_orders_release_stock_hold_on_cancel
  AFTER UPDATE OF order_status ON public.online_orders
  FOR EACH ROW EXECUTE FUNCTION public.trg_online_orders_release_stock_hold();

-- ---------------------------------------------------------------------------
-- Only the server (service role) may call these.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.release_online_order_stock_hold(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_expired_stock_holds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hold_online_order_stock(UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_online_order_payment_with_hold(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_paid_order_out_of_stock(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_online_orders_release_stock_hold() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.release_online_order_stock_hold(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_expired_stock_holds() TO service_role;
GRANT EXECUTE ON FUNCTION public.hold_online_order_stock(UUID, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_online_order_payment_with_hold(UUID, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_paid_order_out_of_stock(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- Every 5 minutes, release holds older than their expiry.
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

SELECT cron.schedule(
  'release-expired-stock-holds',
  '*/5 * * * *',
  $cron$SELECT public.release_expired_stock_holds();$cron$
);
