-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: RAZORPAY DEPENDENCY-AWARE SCHEMA UPDATES
-- File: supabase/migrations/20261201_razorpay_schema_dependencies.sql
-- Purpose: Adds ONLY the verified missing columns and unique indexes required
--          by the Razorpay checkout, webhook, and atomic finalization RPC on
--          the live database without re-running legacy/unsafe scripts.
--
-- Verified ALREADY present on live DB (excluded here):
--   - products: current_stock, reserved_stock, min_stock_level
--   - inventory_movements: all columns
--   - combos & combo_items: all columns including qty_per_combo
--   - Functions: sell_combo, return_combo, reserve_combo_stock, release_combo_stock, deduct_stock
--
-- Execution Order:
--   1. 20261201_razorpay_schema_dependencies.sql  (this file)
--   2. 20261201_harden_sell_combo_reserved_and_snapshot.sql
--   3. 20261126_finalize_online_order_payment_rpc.sql
--   4. 20261126_secure_online_orders_rls.sql
--
-- Rollback:
--   DROP INDEX IF EXISTS public.uq_payments_razorpay_payment_id;
--   DROP INDEX IF EXISTS public.idx_payments_online_order_id;
--   DROP INDEX IF EXISTS public.uq_online_orders_razorpay_payment_id;
--   DROP INDEX IF EXISTS public.uq_online_orders_razorpay_order_id;
--   DROP INDEX IF EXISTS public.idx_online_orders_online_user_id;
--   DROP INDEX IF EXISTS public.idx_online_order_items_combo_id;
--   DROP INDEX IF EXISTS public.idx_online_order_items_order_id;
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Extend public.online_orders with verified missing columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS online_user_id UUID REFERENCES public.online_user(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shipping_state TEXT,
  ADD COLUMN IF NOT EXISTS tracking_number TEXT,
  ADD COLUMN IF NOT EXISTS courier_name TEXT,
  ADD COLUMN IF NOT EXISTS refund_status TEXT DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS refund_id TEXT,
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_gateway TEXT,
  ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;

-- Ensure existing rows satisfy order_status check constraint before replacing it
DO $$
DECLARE
  v_invalid_statuses TEXT;
BEGIN
  SELECT string_agg(DISTINCT COALESCE(order_status, '<NULL>'), ', ')
  INTO v_invalid_statuses
  FROM public.online_orders
  WHERE order_status IS NULL
     OR order_status NOT IN (
       'PENDING', 'CONFIRMED', 'PROCESSING', 'PACKED',
       'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'
     );

  IF v_invalid_statuses IS NOT NULL THEN
    RAISE EXCEPTION 'Aborted: online_orders contains unexpected order_status values (%) not in allowed set', v_invalid_statuses;
  END IF;
END $$;

-- Ensure order_status check constraint includes PACKED
ALTER TABLE public.online_orders
  DROP CONSTRAINT IF EXISTS online_orders_order_status_check;

ALTER TABLE public.online_orders
  ADD CONSTRAINT online_orders_order_status_check
  CHECK (order_status IN (
    'PENDING', 'CONFIRMED', 'PROCESSING', 'PACKED',
    'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'RETURNED'
  ));

CREATE INDEX IF NOT EXISTS idx_online_orders_online_user_id
  ON public.online_orders (online_user_id)
  WHERE online_user_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Extend public.online_order_items with combo & variant columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.online_order_items
  ADD COLUMN IF NOT EXISTS selected_color TEXT,
  ADD COLUMN IF NOT EXISTS is_combo BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS combo_id UUID REFERENCES public.combos(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS combo_components JSONB;

CREATE INDEX IF NOT EXISTS idx_online_order_items_order_id
  ON public.online_order_items (order_id);

CREATE INDEX IF NOT EXISTS idx_online_order_items_combo_id
  ON public.online_order_items (combo_id)
  WHERE combo_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 3. Extend public.payments to support online Razorpay orders
-- -----------------------------------------------------------------------------
ALTER TABLE public.payments
  ALTER COLUMN invoice_id DROP NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS online_order_id UUID REFERENCES public.online_orders(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS payment_status TEXT,
  ADD COLUMN IF NOT EXISTS refund_status TEXT DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS refund_id TEXT,
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(10,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_payments_online_order_id
  ON public.payments (online_order_id)
  WHERE online_order_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. Duplicate-safe creation of partial unique indexes for Razorpay IDs
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_dup_orders_pay INT;
  v_dup_orders_ord INT;
  v_dup_payments_pay INT;
BEGIN
  SELECT COUNT(*) INTO v_dup_orders_pay FROM (
    SELECT razorpay_payment_id
    FROM public.online_orders
    WHERE razorpay_payment_id IS NOT NULL
    GROUP BY razorpay_payment_id
    HAVING COUNT(*) > 1
  ) d;

  IF v_dup_orders_pay > 0 THEN
    RAISE EXCEPTION 'Cannot create uq_online_orders_razorpay_payment_id: % duplicate non-null values exist in public.online_orders', v_dup_orders_pay;
  END IF;

  SELECT COUNT(*) INTO v_dup_orders_ord FROM (
    SELECT razorpay_order_id
    FROM public.online_orders
    WHERE razorpay_order_id IS NOT NULL
    GROUP BY razorpay_order_id
    HAVING COUNT(*) > 1
  ) d;

  IF v_dup_orders_ord > 0 THEN
    RAISE EXCEPTION 'Cannot create uq_online_orders_razorpay_order_id: % duplicate non-null values exist in public.online_orders', v_dup_orders_ord;
  END IF;

  SELECT COUNT(*) INTO v_dup_payments_pay FROM (
    SELECT razorpay_payment_id
    FROM public.payments
    WHERE razorpay_payment_id IS NOT NULL
    GROUP BY razorpay_payment_id
    HAVING COUNT(*) > 1
  ) d;

  IF v_dup_payments_pay > 0 THEN
    RAISE EXCEPTION 'Cannot create uq_payments_razorpay_payment_id: % duplicate non-null values exist in public.payments', v_dup_payments_pay;
  END IF;
END $$;

-- Drop older non-unique indexes from 20261126_razorpay_payment_integration.sql if present
DROP INDEX IF EXISTS public.idx_online_orders_razorpay_order_id;
DROP INDEX IF EXISTS public.idx_online_orders_razorpay_payment_id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_online_orders_razorpay_order_id
  ON public.online_orders (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_online_orders_razorpay_payment_id
  ON public.online_orders (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_razorpay_payment_id
  ON public.payments (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 5. Ensure realtime publication includes online_orders and online_order_items
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'online_orders'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.online_orders;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'online_order_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.online_order_items;
    END IF;
  END IF;
END $$;

COMMIT;
