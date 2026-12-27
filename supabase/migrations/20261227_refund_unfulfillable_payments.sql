-- ============================================================================
-- Refund every payment the shop cannot fulfil, and close old unpaid orders
-- ============================================================================
--
-- NOT YET APPLIED TO LIVE. The API code works without it: a payment on an
-- already-cancelled order is then refused as before (no refund).
--
-- 1. cancel_paid_order_out_of_stock() also accepts an order the customer (or
--    the shop) cancelled before the payment arrived. It records the payment on
--    the cancelled order so the API can refund it in full. Before this, that
--    money stayed with the shop and nobody was told.
--    It also stops writing the status history twice (the history trigger
--    already writes a row when order_status changes).
-- 2. close_stale_unpaid_orders(): website orders still unpaid after 24 hours
--    are cancelled (their stock holds are released by the existing trigger).
--    pg_cron runs it every hour. A payment that still turns up later is
--    refunded by point 1.
-- ============================================================================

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
  v_was_cancelled BOOLEAN;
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

  IF COALESCE(v_order.payment_status, 'PENDING') NOT IN ('PENDING', 'FAILED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Order is not awaiting payment (payment ' || COALESCE(v_order.payment_status, 'NULL') || ')'
    );
  END IF;

  -- PENDING: sold out / unavailable while paying, cancel it now.
  -- CANCELLED with no payment yet: cancelled before the money arrived.
  v_was_cancelled := (v_order.order_status = 'CANCELLED' AND v_order.razorpay_payment_id IS NULL);
  IF v_order.order_status IS DISTINCT FROM 'PENDING' AND NOT v_was_cancelled THEN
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

  IF v_was_cancelled THEN
    -- Keep the original cancellation; only record that the money came in.
    UPDATE public.online_orders SET
      payment_gateway = COALESCE(NULLIF(pg_catalog.btrim(payment_gateway), ''), 'Razorpay'),
      payment_status = 'PAID',
      payment_reference = p_razorpay_payment_id,
      razorpay_payment_id = p_razorpay_payment_id,
      payment_method = v_method,
      payment_verified_at = v_now,
      updated_at = v_now
    WHERE id = v_order.id;

    -- order_status does not change, so the history trigger stays quiet: log it here.
    INSERT INTO public.online_order_status_history (
      order_id, from_status, to_status, payment_status, note, actor_type, created_at
    ) VALUES (
      v_order.id, 'CANCELLED', 'CANCELLED', 'PAID', v_reason, 'SYSTEM', v_now
    );
  ELSE
    PERFORM pg_catalog.set_config('wrapstore.status_note', v_reason, TRUE);
    PERFORM pg_catalog.set_config('wrapstore.actor_id', '', TRUE);
    PERFORM pg_catalog.set_config('wrapstore.actor_email', '', TRUE);
    PERFORM pg_catalog.set_config('wrapstore.actor_type', 'SYSTEM', TRUE);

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
  END IF;

  PERFORM public.release_online_order_stock_hold(v_order.id, 'order cancelled, payment refunded');

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE, 'already_cancelled', FALSE, 'was_cancelled', v_was_cancelled,
    'order_id', v_order.id, 'order_number', v_order.order_number,
    'refund_status', 'NONE'
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- Close website orders that were never paid
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_stale_unpaid_orders(p_hours INT DEFAULT 24)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_hours INT := GREATEST(COALESCE(p_hours, 24), 1);
  v_reason TEXT := 'Not paid within ' || v_hours || ' hours. Closed automatically.';
  v_count INT;
BEGIN
  PERFORM pg_catalog.set_config('wrapstore.status_note', v_reason, TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_id', '', TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_email', '', TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_type', 'SYSTEM', TRUE);

  UPDATE public.online_orders SET
    order_status = 'CANCELLED',
    cancelled_reason = v_reason,
    cancelled_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  WHERE order_status = 'PENDING'
    AND COALESCE(payment_status, 'PENDING') IN ('PENDING', 'FAILED')
    AND razorpay_payment_id IS NULL
    AND source = 'WEBSITE'
    AND created_at < pg_catalog.now() - pg_catalog.make_interval(hours => v_hours);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_paid_order_out_of_stock(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_stale_unpaid_orders(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_paid_order_out_of_stock(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.close_stale_unpaid_orders(INT) TO service_role;

-- Every hour, at 17 minutes past.
SELECT cron.schedule(
  'close-stale-unpaid-orders',
  '17 * * * *',
  $cron$SELECT public.close_stale_unpaid_orders(24);$cron$
);
