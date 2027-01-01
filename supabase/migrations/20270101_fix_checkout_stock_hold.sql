-- ============================================================================
-- Checkout stock hold: fix "DELETE requires a WHERE clause"
-- ============================================================================
--
-- Supabase loads the safeupdate extension for API connections. It refuses a
-- DELETE without a WHERE, even on a temporary table inside a function, so
-- hold_online_order_stock() always failed when the API called it and checkout
-- carried on without a hold. It worked from the SQL editor, which does not load
-- safeupdate.
--
-- Same function as 20261226_checkout_stock_holds.sql with one change:
-- "WHERE TRUE" on that DELETE. Permissions are kept by CREATE OR REPLACE and
-- stated again below.
-- ============================================================================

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
  DELETE FROM pg_temp.ws_hold_needs WHERE TRUE;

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

REVOKE ALL ON FUNCTION public.hold_online_order_stock(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hold_online_order_stock(UUID, INT) TO service_role;
