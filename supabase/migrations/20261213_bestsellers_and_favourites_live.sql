-- Applied to live 2026-12-13 as bestsellers_and_favourites_20261213.
-- Hardened versions of 20261014_create_get_bestsellers_rpc.sql and 20261101_customer_favourites.sql.

-- 1. get_bestsellers: units sold per product over 90 days (no customer, price or invoice data exposed)
CREATE OR REPLACE FUNCTION public.get_bestsellers(p_limit int DEFAULT 8)
RETURNS TABLE (product_id uuid, units bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH combined_sales AS (
    SELECT ii.product_id, ii.quantity::bigint AS qty
    FROM public.invoice_items ii
    JOIN public.invoices inv ON inv.id = ii.invoice_id
    WHERE upper(inv.payment_status) = 'PAID'
      AND inv.created_at >= now() - interval '90 days'
      AND ii.product_id IS NOT NULL
    UNION ALL
    SELECT ooi.product_id, ooi.quantity::bigint
    FROM public.online_order_items ooi
    JOIN public.online_orders ord ON ord.id = ooi.order_id
    WHERE upper(ord.payment_status) = 'PAID'
      AND upper(coalesce(ord.order_status, '')) NOT IN ('CANCELLED', 'REFUNDED')
      AND ord.created_at >= now() - interval '90 days'
      AND ooi.product_id IS NOT NULL
  )
  SELECT cs.product_id, sum(cs.qty)::bigint AS units
  FROM combined_sales cs
  GROUP BY cs.product_id
  ORDER BY units DESC
  LIMIT least(greatest(coalesce(p_limit, 8), 1), 50);
$$;

REVOKE ALL ON FUNCTION public.get_bestsellers(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_bestsellers(int) TO anon, authenticated;

-- 2. customer_favourites: owner-only
CREATE TABLE IF NOT EXISTS public.customer_favourites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_favourites_user_product_key UNIQUE (user_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_favourites_product ON public.customer_favourites(product_id);

ALTER TABLE public.customer_favourites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_favourites FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_favourites TO authenticated;

DROP POLICY IF EXISTS own_select ON public.customer_favourites;
CREATE POLICY own_select ON public.customer_favourites FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
DROP POLICY IF EXISTS own_insert ON public.customer_favourites;
CREATE POLICY own_insert ON public.customer_favourites FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);
-- needed because the app upserts with onConflict (ON CONFLICT DO UPDATE)
DROP POLICY IF EXISTS own_update ON public.customer_favourites;
CREATE POLICY own_update ON public.customer_favourites FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
DROP POLICY IF EXISTS own_delete ON public.customer_favourites;
CREATE POLICY own_delete ON public.customer_favourites FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);
