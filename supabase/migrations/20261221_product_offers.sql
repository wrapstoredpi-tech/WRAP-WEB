-- ============================================================================
-- Product offers: Buy X Get Y, bundle price (any N for ₹P), quantity discount
-- Target: shared Supabase project (wrap-web storefront). POS tables untouched.
--
-- NOT APPLIED TO LIVE YET. Apply only after the owner approves; then log it in
-- supabase/APPLIED_TO_LIVE.md.
--
-- Pricing is done by shared/offerEngine.js, both in the browser (preview) and in
-- /api/razorpay/create-order (authoritative). The DB only stores the rules and
-- what each order used.
-- ============================================================================

-- 1. Offer rules
CREATE TABLE IF NOT EXISTS public.product_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  offer_type TEXT NOT NULL CHECK (offer_type IN ('buy_x_get_y', 'bundle_price', 'qty_discount')),

  -- buy_x_get_y
  buy_qty INTEGER NULL CHECK (buy_qty IS NULL OR buy_qty BETWEEN 1 AND 20),
  get_qty INTEGER NULL CHECK (get_qty IS NULL OR get_qty BETWEEN 1 AND 20),
  -- bundle_price
  bundle_qty INTEGER NULL CHECK (bundle_qty IS NULL OR bundle_qty BETWEEN 2 AND 20),
  bundle_price NUMERIC(12, 2) NULL CHECK (bundle_price IS NULL OR bundle_price > 0),
  -- qty_discount
  min_qty INTEGER NULL CHECK (min_qty IS NULL OR min_qty BETWEEN 1 AND 50),
  discount_type TEXT NULL CHECK (discount_type IS NULL OR discount_type IN ('percentage', 'flat')),
  discount_value NUMERIC(12, 2) NULL CHECK (discount_value IS NULL OR discount_value > 0),

  -- scope
  applies_to TEXT NOT NULL DEFAULT 'all'
    CHECK (applies_to IN ('all', 'products', 'category', 'subcategory', 'collection')),
  product_ids UUID[] NOT NULL DEFAULT '{}',
  category_id UUID NULL REFERENCES public.categories(id) ON DELETE SET NULL,
  subcategory_id UUID NULL REFERENCES public.subcategories(id) ON DELETE SET NULL,
  collection TEXT NULL,

  -- controls & display
  allow_coupons BOOLEAN NOT NULL DEFAULT FALSE,
  priority INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 100),
  badge_text TEXT NULL CHECK (badge_text IS NULL OR char_length(badge_text) <= 24),
  card_text TEXT NULL CHECK (card_text IS NULL OR char_length(card_text) <= 80),
  starts_at TIMESTAMPTZ NULL,
  ends_at TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID NULL,

  CONSTRAINT product_offers_shape_check CHECK (
    (offer_type = 'buy_x_get_y'  AND buy_qty IS NOT NULL AND get_qty IS NOT NULL)
 OR (offer_type = 'bundle_price' AND bundle_qty IS NOT NULL AND bundle_price IS NOT NULL)
 OR (offer_type = 'qty_discount' AND min_qty IS NOT NULL AND discount_type IS NOT NULL AND discount_value IS NOT NULL
     AND (discount_type <> 'percentage' OR discount_value <= 90))
  ),
  CONSTRAINT product_offers_scope_check CHECK (
    (applies_to = 'all')
 OR (applies_to = 'products'    AND cardinality(product_ids) > 0)
 OR (applies_to = 'category'    AND category_id IS NOT NULL)
 OR (applies_to = 'subcategory' AND subcategory_id IS NOT NULL)
 OR (applies_to = 'collection'  AND collection IS NOT NULL AND btrim(collection) <> '')
  ),
  CONSTRAINT product_offers_window_check CHECK (
    starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at
  )
);

CREATE INDEX IF NOT EXISTS idx_product_offers_active ON public.product_offers (is_active, starts_at, ends_at);

-- 2. RLS: the storefront may read switched-on offers; all writes go through
--    /api/admin/offers (service role, after the admin JWT + role check).
ALTER TABLE public.product_offers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can read active product offers" ON public.product_offers;
CREATE POLICY "Public can read active product offers"
  ON public.product_offers
  FOR SELECT
  TO anon, authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS "Service role full access on product_offers" ON public.product_offers;
CREATE POLICY "Service role full access on product_offers"
  ON public.product_offers
  FOR ALL
  TO service_role
  USING (TRUE)
  WITH CHECK (TRUE);

REVOKE ALL ON public.product_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.product_offers TO anon, authenticated;
GRANT ALL ON public.product_offers TO service_role;

-- 3. What each order used (written only by the server with the service role)
ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS offer_discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0
    CHECK (offer_discount_amount >= 0),
  ADD COLUMN IF NOT EXISTS applied_offers JSONB NULL;

ALTER TABLE public.online_order_items
  ADD COLUMN IF NOT EXISTS offer_discount NUMERIC(12, 2) NOT NULL DEFAULT 0
    CHECK (offer_discount >= 0);

COMMENT ON COLUMN public.online_orders.discount_amount IS
  'Total discount on the order: offer_discount_amount + coupon discount.';
COMMENT ON COLUMN public.online_orders.offer_discount_amount IS
  'Part of discount_amount that came from product_offers (Buy X Get Y, bundles, qty discounts).';
COMMENT ON COLUMN public.online_orders.applied_offers IS
  'Snapshot of offers applied at checkout: [{offerId, name, offerType, discount, units}].';
COMMENT ON COLUMN public.online_order_items.offer_discount IS
  'Offer saving on this line (rupees). line_total stays the full price; net = line_total - offer_discount.';
