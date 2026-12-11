-- ============================================================================
-- Coupon & Offers Management System Migration
-- Target: WRAP-WEB (shared Supabase database; preserves all POS tables/RPCs)
-- ============================================================================

-- 1. Coupons table
CREATE TABLE IF NOT EXISTS public.coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'flat', 'free_shipping')),
  discount_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  applies_to TEXT NOT NULL DEFAULT 'all' CHECK (applies_to IN ('all', 'selected')),
  applicable_product_ids UUID[] NOT NULL DEFAULT '{}',
  min_order_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_order_value >= 0),
  usage_limit INTEGER NULL CHECK (usage_limit IS NULL OR usage_limit > 0),
  usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  expires_at TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  applies_to_combos BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coupons_code_normalized_check CHECK (
    code = UPPER(BTRIM(code)) AND LENGTH(BTRIM(code)) > 0
  ),
  CONSTRAINT coupons_percentage_range_check CHECK (
    discount_type <> 'percentage' OR (discount_value > 0 AND discount_value <= 100)
  ),
  CONSTRAINT coupons_flat_positive_check CHECK (
    discount_type <> 'flat' OR discount_value > 0
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_coupons_code_unique ON public.coupons (code);
CREATE INDEX IF NOT EXISTS idx_coupons_active_expires ON public.coupons (is_active, expires_at);

-- 2. Coupon redemptions table (one coupon per order enforced by UNIQUE(order_id))
CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id UUID NOT NULL REFERENCES public.coupons(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES public.online_orders(id) ON DELETE RESTRICT,
  customer_id UUID NULL,
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  coupon_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'redeemed', 'reversed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT coupon_redemptions_order_unique UNIQUE (order_id)
);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_id ON public.coupon_redemptions (coupon_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_customer_id ON public.coupon_redemptions (customer_id);

-- 3. Narrowly scoped columns on online_orders (preserves POS compatibility)
ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS coupon_id UUID NULL REFERENCES public.coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code TEXT NULL;

-- 4. Enable RLS
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;

-- Coupons: no direct public/anon/authenticated SELECT; customers use /api/coupons/validate
DROP POLICY IF EXISTS "Public can read active valid coupons" ON public.coupons;

-- Coupons: service_role has full access (admin APIs use service_role after JWT + profile check)
DROP POLICY IF EXISTS "Service role full access on coupons" ON public.coupons;
CREATE POLICY "Service role full access on coupons"
  ON public.coupons
  FOR ALL
  TO service_role
  USING (TRUE)
  WITH CHECK (TRUE);

-- Coupon redemptions: customers can read only their own redemptions
DROP POLICY IF EXISTS "Customers can read own coupon redemptions" ON public.coupon_redemptions;
CREATE POLICY "Customers can read own coupon redemptions"
  ON public.coupon_redemptions
  FOR SELECT
  TO authenticated
  USING (customer_id = auth.uid());

-- Coupon redemptions: service_role has full access
DROP POLICY IF EXISTS "Service role full access on coupon_redemptions" ON public.coupon_redemptions;
CREATE POLICY "Service role full access on coupon_redemptions"
  ON public.coupon_redemptions
  FOR ALL
  TO service_role
  USING (TRUE)
  WITH CHECK (TRUE);

-- 5. Atomic & idempotent coupon redemption RPC (called only after payment capture)
CREATE OR REPLACE FUNCTION public.redeem_coupon_for_order(
  p_order_id UUID,
  p_coupon_id UUID,
  p_coupon_code TEXT,
  p_customer_id UUID DEFAULT NULL,
  p_discount_amount NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_coupon public.coupons%ROWTYPE;
  v_existing public.coupon_redemptions%ROWTYPE;
BEGIN
  IF p_order_id IS NULL OR p_coupon_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Missing order_id or coupon_id');
  END IF;

  -- Serialize concurrent redemption attempts for the same order
  PERFORM pg_advisory_xact_lock(hashtext(p_order_id::TEXT));

  -- Lock existing redemption row if any
  SELECT * INTO v_existing
  FROM public.coupon_redemptions
  WHERE order_id = p_order_id
  FOR UPDATE;

  IF FOUND AND v_existing.status = 'redeemed' THEN
    RETURN jsonb_build_object('success', TRUE, 'already_redeemed', TRUE, 'redemption_id', v_existing.id);
  END IF;

  IF FOUND AND v_existing.status = 'reversed' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Coupon redemption for this order was already reversed');
  END IF;

  -- Lock coupon row to enforce usage_limit atomically under concurrency
  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE id = p_coupon_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Coupon not found');
  END IF;

  IF v_coupon.usage_limit IS NOT NULL AND v_coupon.usage_count >= v_coupon.usage_limit THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Coupon usage limit reached');
  END IF;

  IF FOUND AND v_existing.id IS NOT NULL THEN
    UPDATE public.coupon_redemptions
    SET
      coupon_id = p_coupon_id,
      coupon_code = UPPER(BTRIM(COALESCE(p_coupon_code, v_coupon.code))),
      customer_id = COALESCE(p_customer_id, v_existing.customer_id),
      discount_amount = GREATEST(0, COALESCE(p_discount_amount, 0)),
      status = 'redeemed',
      updated_at = NOW()
    WHERE id = v_existing.id;
  ELSE
    INSERT INTO public.coupon_redemptions (
      coupon_id, order_id, customer_id, discount_amount, coupon_code, status
    ) VALUES (
      p_coupon_id,
      p_order_id,
      p_customer_id,
      GREATEST(0, COALESCE(p_discount_amount, 0)),
      UPPER(BTRIM(COALESCE(p_coupon_code, v_coupon.code))),
      'redeemed'
    );
  END IF;

  UPDATE public.coupons
  SET
    usage_count = usage_count + 1,
    updated_at = NOW()
  WHERE id = p_coupon_id;

  RETURN jsonb_build_object('success', TRUE, 'already_redeemed', FALSE);
END;
$$;

-- 6. Atomic & idempotent redemption reversal RPC (for cancellations/refunds)
CREATE OR REPLACE FUNCTION public.reverse_coupon_redemption_for_order(
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.coupon_redemptions%ROWTYPE;
BEGIN
  IF p_order_id IS NULL THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'Missing order_id');
  END IF;

  SELECT * INTO v_existing
  FROM public.coupon_redemptions
  WHERE order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', TRUE, 'reversed', FALSE, 'reason', 'No redemption found');
  END IF;

  IF v_existing.status <> 'redeemed' THEN
    RETURN jsonb_build_object('success', TRUE, 'reversed', FALSE, 'reason', 'Already reversed or pending');
  END IF;

  UPDATE public.coupon_redemptions
  SET status = 'reversed', updated_at = NOW()
  WHERE id = v_existing.id;

  UPDATE public.coupons
  SET
    usage_count = GREATEST(0, usage_count - 1),
    updated_at = NOW()
  WHERE id = v_existing.coupon_id;

  RETURN jsonb_build_object('success', TRUE, 'reversed', TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_coupon_for_order(UUID, UUID, TEXT, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_coupon_for_order(UUID, UUID, TEXT, UUID, NUMERIC) TO service_role;

REVOKE ALL ON FUNCTION public.reverse_coupon_redemption_for_order(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_coupon_redemption_for_order(UUID) TO service_role;
