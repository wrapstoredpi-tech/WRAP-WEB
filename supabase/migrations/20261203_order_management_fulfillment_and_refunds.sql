-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: ORDER MANAGEMENT, HISTORY, CANCELLATION & REFUNDS
-- File: supabase/migrations/20261203_order_management_fulfillment_and_refunds.sql
-- Purpose:
--   Additive, POS-compatible extensions for ecommerce order fulfillment progression
--   (CONFIRMED -> PACKED -> SHIPPED -> DELIVERED), immutable status history,
--   atomic snapshot-based restock on eligible cancellation, and Razorpay refund
--   synchronization.
--
-- POS & Shared Schema Compatibility Guarantees:
--   - Does NOT drop or rename any existing table, column, or RPC.
--   - Does NOT alter reserved_stock or sell_combo signatures.
--   - Does NOT overwrite finalize_online_order_payment.
--   - Leaves legacy cancel_and_restock_online_order in place while providing
--     service_role-restricted atomic RPCs for the Website backend.
--
-- Execution Order (requires prior migrations):
--   - 20261201_razorpay_schema_dependencies.sql
--   - 20261201_harden_sell_combo_reserved_and_snapshot.sql
--   - 20261126_finalize_online_order_payment_rpc.sql
--   - 20261126_secure_online_orders_rls.sql
--
-- Rollback Instructions:
--   BEGIN;
--   DROP TRIGGER IF EXISTS trg_online_orders_record_status_history ON public.online_orders;
--   DROP FUNCTION IF EXISTS public.trg_online_orders_record_status_history();
--   DROP FUNCTION IF EXISTS public.transition_online_order_status(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT);
--   DROP FUNCTION IF EXISTS public.cancel_online_order_and_restock(UUID, TEXT, UUID, TEXT, TEXT);
--   DROP FUNCTION IF EXISTS public.sync_online_order_refund(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT);
--   DROP TABLE IF EXISTS public.online_order_status_history;
--   COMMIT;
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Additive columns on public.online_orders (IF NOT EXISTS, non-breaking)
-- -----------------------------------------------------------------------------
ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS tracking_url TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancelled_by UUID,
  ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_initiated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_processed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS refund_idempotency_key TEXT;

CREATE INDEX IF NOT EXISTS idx_online_orders_refund_id
  ON public.online_orders (refund_id)
  WHERE refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_online_orders_refund_idempotency_key
  ON public.online_orders (refund_idempotency_key)
  WHERE refund_idempotency_key IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Immutable status history table + RLS + automatic transition trigger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.online_order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.online_orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  payment_status TEXT,
  note TEXT,
  changed_by UUID,
  changed_by_email TEXT,
  actor_type TEXT NOT NULL DEFAULT 'SYSTEM',
  tracking_number TEXT,
  courier_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_online_order_status_history_order_created
  ON public.online_order_status_history (order_id, created_at ASC);

ALTER TABLE public.online_order_status_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.online_order_status_history FROM PUBLIC;
REVOKE ALL ON TABLE public.online_order_status_history FROM anon;
GRANT SELECT ON TABLE public.online_order_status_history TO authenticated;
GRANT ALL ON TABLE public.online_order_status_history TO service_role;

DROP POLICY IF EXISTS "online_order_status_history_customer_select" ON public.online_order_status_history;
CREATE POLICY "online_order_status_history_customer_select"
ON public.online_order_status_history
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.online_orders o
    WHERE o.id = online_order_status_history.order_id
      AND o.online_user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "online_order_status_history_admin_all" ON public.online_order_status_history;
CREATE POLICY "online_order_status_history_admin_all"
ON public.online_order_status_history
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = TRUE
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = TRUE
  )
);

CREATE OR REPLACE FUNCTION public.trg_online_orders_record_status_history()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_note TEXT;
  v_actor_id_raw TEXT;
  v_actor_id UUID;
  v_actor_email TEXT;
  v_actor_type TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NOT (NEW.order_status IS DISTINCT FROM OLD.order_status) THEN
    RETURN NEW;
  END IF;

  v_note := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('wrapstore.status_note', TRUE)), '');
  v_actor_id_raw := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('wrapstore.actor_id', TRUE)), '');
  v_actor_email := NULLIF(pg_catalog.btrim(pg_catalog.current_setting('wrapstore.actor_email', TRUE)), '');
  v_actor_type := COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.current_setting('wrapstore.actor_type', TRUE)), ''), 'SYSTEM');

  IF v_actor_id_raw IS NOT NULL
     AND v_actor_id_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_actor_id := v_actor_id_raw::uuid;
  ELSE
    v_actor_id := auth.uid();
  END IF;

  IF v_note IS NULL AND NEW.order_status = 'CANCELLED' THEN
    v_note := NULLIF(pg_catalog.btrim(NEW.cancelled_reason), '');
  END IF;

  INSERT INTO public.online_order_status_history (
    order_id,
    from_status,
    to_status,
    payment_status,
    note,
    changed_by,
    changed_by_email,
    actor_type,
    tracking_number,
    courier_name,
    created_at
  ) VALUES (
    NEW.id,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.order_status END,
    NEW.order_status,
    NEW.payment_status,
    v_note,
    v_actor_id,
    v_actor_email,
    v_actor_type,
    NEW.tracking_number,
    NEW.courier_name,
    COALESCE(NEW.updated_at, NOW())
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_online_orders_record_status_history ON public.online_orders;
CREATE TRIGGER trg_online_orders_record_status_history
  AFTER INSERT OR UPDATE OF order_status ON public.online_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_online_orders_record_status_history();

-- Ensure realtime publication includes online_order_status_history when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'online_order_status_history'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.online_order_status_history;
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Strict fulfillment progression RPC: CONFIRMED -> PACKED -> SHIPPED -> DELIVERED
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_online_order_status(
  p_order_id UUID,
  p_target_status TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL,
  p_note TEXT DEFAULT NULL,
  p_tracking_number TEXT DEFAULT NULL,
  p_courier_name TEXT DEFAULT NULL,
  p_tracking_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.online_orders%ROWTYPE;
  v_curr TEXT;
  v_target TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_tracking_num TEXT := NULLIF(pg_catalog.btrim(p_tracking_number), '');
  v_courier TEXT := NULLIF(pg_catalog.btrim(p_courier_name), '');
  v_tracking_url TEXT := NULLIF(pg_catalog.btrim(p_tracking_url), '');
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'p_order_id is required';
  END IF;

  v_target := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_target_status, '')));
  IF v_target NOT IN ('PACKED', 'SHIPPED', 'DELIVERED') THEN
    RAISE EXCEPTION 'INVALID_TARGET_STATUS: Target fulfillment status must be PACKED, SHIPPED, or DELIVERED (got %)', COALESCE(v_target, 'NULL');
  END IF;

  SELECT *
  INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Online order % does not exist', p_order_id;
  END IF;

  v_curr := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.order_status, 'PENDING')));

  IF v_curr IN ('CANCELLED', 'RETURNED', 'DELIVERED') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition order from terminal status % to %', v_curr, v_target;
  END IF;

  IF pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.payment_status, 'PENDING'))) != 'PAID' THEN
    RAISE EXCEPTION 'ORDER_NOT_PAID: Cannot transition order to % while payment_status is %', v_target, COALESCE(v_order.payment_status, 'PENDING');
  END IF;

  -- Strict sequential transition validation: CONFIRMED -> PACKED -> SHIPPED -> DELIVERED
  -- Legacy PROCESSING maps alongside CONFIRMED; READY_FOR_PICKUP maps alongside PACKED.
  IF v_target = 'PACKED' AND v_curr NOT IN ('CONFIRMED', 'PROCESSING') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order in status % cannot move to PACKED (expected CONFIRMED)', v_curr;
  ELSIF v_target = 'SHIPPED' AND v_curr NOT IN ('PACKED', 'READY_FOR_PICKUP') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order in status % cannot move to SHIPPED (expected PACKED)', v_curr;
  ELSIF v_target = 'DELIVERED' AND v_curr != 'SHIPPED' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order in status % cannot move to DELIVERED (expected SHIPPED)', v_curr;
  END IF;

  PERFORM pg_catalog.set_config('wrapstore.status_note', COALESCE(NULLIF(pg_catalog.btrim(p_note), ''), 'Fulfillment status updated to ' || v_target), TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_id', COALESCE(p_actor_id::text, ''), TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_email', COALESCE(NULLIF(pg_catalog.btrim(p_actor_email), ''), ''), TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_type', 'ADMIN', TRUE);

  -- Preserve payment_status strictly untouched during fulfillment transitions.
  UPDATE public.online_orders SET
    order_status = v_target,
    tracking_number = COALESCE(v_tracking_num, tracking_number),
    courier_name = COALESCE(v_courier, courier_name),
    tracking_url = COALESCE(v_tracking_url, tracking_url),
    packed_at = CASE WHEN v_target = 'PACKED' THEN COALESCE(packed_at, v_now) ELSE packed_at END,
    shipped_at = CASE WHEN v_target = 'SHIPPED' THEN COALESCE(shipped_at, v_now) ELSE shipped_at END,
    delivered_at = CASE WHEN v_target = 'DELIVERED' THEN COALESCE(delivered_at, v_now) ELSE delivered_at END,
    updated_at = v_now
  WHERE id = p_order_id;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'from_status', v_curr,
    'order_status', v_target,
    'payment_status', v_order.payment_status,
    'tracking_number', COALESCE(v_tracking_num, v_order.tracking_number),
    'courier_name', COALESCE(v_courier, v_order.courier_name),
    'tracking_url', COALESCE(v_tracking_url, v_order.tracking_url)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transition_online_order_status(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.transition_online_order_status(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.transition_online_order_status(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.transition_online_order_status(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Atomic & Idempotent Cancellation + Inventory Restoration RPC
--    - Restores inventory ONLY when stock was actually deducted for this order.
--    - Uses saved combo_components snapshot (aggregated deterministically).
--    - Does NOT touch reserved_stock or auto-fake payment refund status.
--    - Blocks ordinary cancellation for SHIPPED, DELIVERED, or RETURNED orders.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_online_order_and_restock(
  p_order_id UUID,
  p_reason TEXT DEFAULT 'Cancelled by store admin',
  p_actor_id UUID DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL,
  p_actor_type TEXT DEFAULT 'ADMIN'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.online_orders%ROWTYPE;
  v_curr_status TEXT;
  v_curr_pay TEXT;
  v_order_ref TEXT;
  v_clean_reason TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'Cancelled');
  v_now TIMESTAMPTZ := NOW();
  v_stock_was_deducted BOOLEAN := FALSE;
  v_already_restored BOOLEAN := FALSE;
  v_restored_items JSONB := '[]'::jsonb;
  v_comp RECORD;
  v_prod public.products%ROWTYPE;
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'p_order_id is required';
  END IF;

  SELECT *
  INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Online order % does not exist', p_order_id;
  END IF;

  v_curr_status := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.order_status, 'PENDING')));
  v_curr_pay := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.payment_status, 'PENDING')));
  v_order_ref := COALESCE(NULLIF(pg_catalog.btrim(v_order.order_number), ''), v_order.id::text);

  IF v_curr_status = 'CANCELLED' THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', TRUE,
      'already_cancelled', TRUE,
      'stock_restored', FALSE,
      'order_id', v_order.id,
      'order_number', v_order_ref,
      'order_status', 'CANCELLED',
      'payment_status', v_order.payment_status,
      'refund_status', COALESCE(v_order.refund_status, 'NONE')
    );
  END IF;

  IF v_curr_status IN ('SHIPPED', 'DELIVERED', 'RETURNED') THEN
    RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE: Orders in % status cannot be cancelled directly', v_curr_status;
  END IF;

  -- Check if inventory was actually deducted for this order
  v_stock_was_deducted :=
    EXISTS (
      SELECT 1
      FROM public.inventory_movements im
      WHERE im.reference_id = v_order_ref
        AND im.movement_type IN ('ONLINE_SALE', 'SALE')
    )
    OR (
      v_curr_pay = 'PAID'
      AND v_curr_status IN ('CONFIRMED', 'PROCESSING', 'PACKED', 'READY_FOR_PICKUP')
    );

  -- Idempotency guard against duplicate stock restoration
  v_already_restored := EXISTS (
    SELECT 1
    FROM public.inventory_movements im
    WHERE im.reference_id = v_order_ref
      AND im.movement_type IN ('ONLINE_RETURN', 'CUSTOMER_RETURN')
  );

  IF v_stock_was_deducted AND NOT v_already_restored THEN
    FOR v_comp IN
      WITH raw_demand AS (
        -- 1. Standalone non-combo line items
        SELECT
          oi.product_id AS product_id,
          oi.quantity AS restore_qty
        FROM public.online_order_items oi
        WHERE oi.order_id = v_order.id
          AND COALESCE(oi.is_combo, FALSE) = FALSE
          AND oi.product_id IS NOT NULL
          AND oi.quantity > 0

        UNION ALL

        -- 2. Combo items using saved combo_components snapshot first
        SELECT
          (comp_elem->>'product_id')::uuid AS product_id,
          GREATEST(
            1,
            COALESCE(
              NULLIF(comp_elem->>'qty_per_combo', '')::int,
              NULLIF(comp_elem->>'quantity', '')::int,
              NULLIF(comp_elem->>'qty', '')::int,
              1
            )
          ) * oi.quantity AS restore_qty
        FROM public.online_order_items oi,
             pg_catalog.jsonb_array_elements(oi.combo_components) AS comp_elem
        WHERE oi.order_id = v_order.id
          AND oi.is_combo = TRUE
          AND oi.combo_components IS NOT NULL
          AND pg_catalog.jsonb_typeof(oi.combo_components) = 'array'
          AND pg_catalog.jsonb_array_length(oi.combo_components) > 0
          AND NULLIF(pg_catalog.btrim(comp_elem->>'product_id'), '') IS NOT NULL
          AND oi.quantity > 0

        UNION ALL

        -- 3. Fallback to combo_items only if legacy combo order row has no saved snapshot
        SELECT
          ci.product_id AS product_id,
          GREATEST(1, COALESCE(ci.qty_per_combo, 1)) * oi.quantity AS restore_qty
        FROM public.online_order_items oi
        JOIN public.combo_items ci ON ci.combo_id = oi.combo_id
        WHERE oi.order_id = v_order.id
          AND oi.is_combo = TRUE
          AND (
            oi.combo_components IS NULL
            OR pg_catalog.jsonb_typeof(oi.combo_components) != 'array'
            OR pg_catalog.jsonb_array_length(oi.combo_components) = 0
          )
          AND oi.combo_id IS NOT NULL
          AND oi.quantity > 0
      ),
      aggregated AS (
        SELECT
          product_id,
          SUM(restore_qty)::int AS total_restore_qty
        FROM raw_demand
        WHERE product_id IS NOT NULL
          AND restore_qty > 0
        GROUP BY product_id
      )
      SELECT product_id, total_restore_qty
      FROM aggregated
      ORDER BY product_id ASC
    LOOP
      SELECT *
      INTO v_prod
      FROM public.products
      WHERE id = v_comp.product_id
      FOR UPDATE;

      IF FOUND THEN
        UPDATE public.products
        SET current_stock = current_stock + v_comp.total_restore_qty,
            updated_at = v_now
        WHERE id = v_comp.product_id;

        INSERT INTO public.inventory_movements (
          product_id,
          movement_type,
          quantity,
          previous_stock,
          new_stock,
          reason,
          reference_id,
          channel,
          performed_by
        ) VALUES (
          v_comp.product_id,
          'ONLINE_RETURN',
          v_comp.total_restore_qty,
          v_prod.current_stock,
          v_prod.current_stock + v_comp.total_restore_qty,
          'Online order cancelled: ' || v_clean_reason,
          v_order_ref,
          'website',
          p_actor_id
        );

        v_restored_items := v_restored_items || pg_catalog.jsonb_build_object(
          'product_id', v_comp.product_id,
          'product_name', v_prod.name,
          'restored_quantity', v_comp.total_restore_qty,
          'previous_stock', v_prod.current_stock,
          'new_stock', v_prod.current_stock + v_comp.total_restore_qty
        );
      END IF;
    END LOOP;
  END IF;

  PERFORM pg_catalog.set_config('wrapstore.status_note', v_clean_reason, TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_id', COALESCE(p_actor_id::text, ''), TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_email', COALESCE(NULLIF(pg_catalog.btrim(p_actor_email), ''), ''), TRUE);
  PERFORM pg_catalog.set_config('wrapstore.actor_type', COALESCE(NULLIF(pg_catalog.btrim(p_actor_type), ''), 'ADMIN'), TRUE);

  -- Preserve payment_status and refund_status until verified Razorpay refund response updates them.
  UPDATE public.online_orders SET
    order_status = 'CANCELLED',
    cancelled_reason = v_clean_reason,
    cancelled_at = COALESCE(cancelled_at, v_now),
    cancelled_by = COALESCE(cancelled_by, p_actor_id),
    updated_at = v_now
  WHERE id = v_order.id;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'already_cancelled', FALSE,
    'stock_restored', (pg_catalog.jsonb_array_length(v_restored_items) > 0),
    'restored_items', v_restored_items,
    'order_id', v_order.id,
    'order_number', v_order_ref,
    'order_status', 'CANCELLED',
    'payment_status', v_order.payment_status,
    'refund_status', COALESCE(v_order.refund_status, 'NONE'),
    'refund_required', (v_curr_pay = 'PAID')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_online_order_and_restock(UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_online_order_and_restock(UUID, TEXT, UUID, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.cancel_online_order_and_restock(UUID, TEXT, UUID, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_online_order_and_restock(UUID, TEXT, UUID, TEXT, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 5. Razorpay Refund Ledger Sync RPC (driven ONLY by verified gateway responses/webhooks)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_online_order_refund(
  p_order_id UUID,
  p_refund_id TEXT,
  p_refund_status TEXT,
  p_refund_amount NUMERIC,
  p_failure_reason TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_order public.online_orders%ROWTYPE;
  v_curr_refund_status TEXT;
  v_target_refund_status TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_clean_refund_id TEXT := NULLIF(pg_catalog.btrim(p_refund_id), '');
  v_clean_reason TEXT := NULLIF(pg_catalog.btrim(p_failure_reason), '');
  v_clean_idem TEXT := NULLIF(pg_catalog.btrim(p_idempotency_key), '');
  v_paid_amount NUMERIC(10,2);
  v_eff_amount NUMERIC(10,2);
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'p_order_id is required';
  END IF;

  v_target_refund_status := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_refund_status, '')));
  IF v_target_refund_status NOT IN ('PENDING', 'PROCESSED', 'FAILED') THEN
    RAISE EXCEPTION 'INVALID_REFUND_STATUS: refund status must be PENDING, PROCESSED, or FAILED (got %)', COALESCE(v_target_refund_status, 'NULL');
  END IF;

  SELECT *
  INTO v_order
  FROM public.online_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Online order % does not exist', p_order_id;
  END IF;

  v_curr_refund_status := pg_catalog.upper(pg_catalog.btrim(COALESCE(v_order.refund_status, 'NONE')));
  v_paid_amount := COALESCE(v_order.grand_total, 0);
  v_eff_amount := GREATEST(0, COALESCE(p_refund_amount, 0));

  -- Terminal refund state guard: once PROCESSED, retries/late PENDING or FAILED events cannot downgrade it
  IF v_curr_refund_status = 'PROCESSED' THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', TRUE,
      'already_processed', TRUE,
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'refund_id', v_order.refund_id,
      'refund_status', 'PROCESSED',
      'refund_amount', COALESCE(v_order.refund_amount, 0),
      'payment_status', v_order.payment_status
    );
  END IF;

  -- Lock matching payments rows to synchronize refund ledger consistently
  PERFORM id FROM public.payments WHERE online_order_id = v_order.id FOR UPDATE;

  UPDATE public.payments SET
    refund_id = COALESCE(v_clean_refund_id, refund_id),
    refund_status = v_target_refund_status,
    refund_amount = CASE
      WHEN v_target_refund_status IN ('PENDING', 'PROCESSED') THEN v_eff_amount
      ELSE refund_amount
    END,
    payment_status = CASE
      WHEN v_target_refund_status = 'PROCESSED' AND v_eff_amount >= COALESCE(amount, v_paid_amount) THEN 'REFUNDED'
      ELSE payment_status
    END,
    updated_at = v_now
  WHERE online_order_id = v_order.id;

  UPDATE public.online_orders SET
    refund_id = COALESCE(v_clean_refund_id, refund_id),
    refund_status = v_target_refund_status,
    refund_amount = CASE
      WHEN v_target_refund_status IN ('PENDING', 'PROCESSED') THEN v_eff_amount
      ELSE refund_amount
    END,
    payment_status = CASE
      WHEN v_target_refund_status = 'PROCESSED' AND v_eff_amount >= v_paid_amount THEN 'REFUNDED'
      ELSE payment_status
    END,
    refund_initiated_at = CASE
      WHEN v_target_refund_status IN ('PENDING', 'PROCESSED') THEN COALESCE(refund_initiated_at, v_now)
      ELSE refund_initiated_at
    END,
    refund_processed_at = CASE
      WHEN v_target_refund_status = 'PROCESSED' THEN COALESCE(refund_processed_at, v_now)
      ELSE refund_processed_at
    END,
    refund_failure_reason = CASE
      WHEN v_target_refund_status = 'FAILED' THEN COALESCE(v_clean_reason, 'Razorpay refund failed')
      ELSE NULL
    END,
    refund_idempotency_key = COALESCE(v_clean_idem, refund_idempotency_key),
    updated_at = v_now
  WHERE id = v_order.id;

  -- Record refund event in order status history even when order_status itself stays CANCELLED/RETURNED
  INSERT INTO public.online_order_status_history (
    order_id,
    from_status,
    to_status,
    payment_status,
    note,
    changed_by,
    changed_by_email,
    actor_type,
    tracking_number,
    courier_name,
    created_at
  ) VALUES (
    v_order.id,
    v_order.order_status,
    v_order.order_status,
    CASE
      WHEN v_target_refund_status = 'PROCESSED' AND v_eff_amount >= v_paid_amount THEN 'REFUNDED'
      ELSE v_order.payment_status
    END,
    'Razorpay refund ' || v_target_refund_status ||
      CASE WHEN v_clean_refund_id IS NOT NULL THEN ' (' || v_clean_refund_id || ')' ELSE '' END ||
      CASE WHEN v_target_refund_status = 'FAILED' AND v_clean_reason IS NOT NULL THEN ': ' || v_clean_reason ELSE '' END,
    p_actor_id,
    NULLIF(pg_catalog.btrim(p_actor_email), ''),
    CASE WHEN p_actor_id IS NOT NULL THEN 'ADMIN' ELSE 'WEBHOOK' END,
    v_order.tracking_number,
    v_order.courier_name,
    v_now
  );

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'already_processed', FALSE,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'refund_id', COALESCE(v_clean_refund_id, v_order.refund_id),
    'refund_status', v_target_refund_status,
    'refund_amount', CASE WHEN v_target_refund_status IN ('PENDING', 'PROCESSED') THEN v_eff_amount ELSE COALESCE(v_order.refund_amount, 0) END,
    'payment_status', CASE
      WHEN v_target_refund_status = 'PROCESSED' AND v_eff_amount >= v_paid_amount THEN 'REFUNDED'
      ELSE v_order.payment_status
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_online_order_refund(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_online_order_refund(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.sync_online_order_refund(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.sync_online_order_refund(UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. Unified product availability view (current_stock only; reserved_stock preserved)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.products_with_availability AS
SELECT
  p.*,
  GREATEST(0, COALESCE(p.current_stock, 0)) AS available_stock,
  CASE
    WHEN GREATEST(0, COALESCE(p.current_stock, 0)) <= 0 THEN 'OUT_OF_STOCK'
    WHEN GREATEST(0, COALESCE(p.current_stock, 0)) <= COALESCE(p.min_stock_level, 0) THEN 'LOW_STOCK'
    ELSE 'IN_STOCK'
  END AS stock_status
FROM public.products p;

GRANT SELECT ON public.products_with_availability TO anon, authenticated, service_role;

COMMIT;
