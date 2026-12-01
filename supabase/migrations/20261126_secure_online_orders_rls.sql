-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: SECURE ONLINE ORDERS ROW LEVEL SECURITY (RLS)
-- File: supabase/migrations/20261126_secure_online_orders_rls.sql
-- Mode: [SECURITY / RLS] Locks down public access to customer PII and orders.
--
-- Rollback Instructions (if needed to restore previous open policy):
--   DROP POLICY IF EXISTS "online_orders_customer_select" ON public.online_orders;
--   DROP POLICY IF EXISTS "online_order_items_customer_select" ON public.online_order_items;
--   DROP POLICY IF EXISTS "online_orders_admin_all" ON public.online_orders;
--   DROP POLICY IF EXISTS "online_order_items_admin_all" ON public.online_order_items;
--   CREATE POLICY "Allow full access on online_orders" ON public.online_orders FOR ALL TO public USING (true) WITH CHECK (true);
-- =============================================================================

-- 1. Ensure RLS is enabled on both tables
ALTER TABLE public.online_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_order_items ENABLE ROW LEVEL SECURITY;

-- 2. Drop the overly permissive public policy that allowed anyone to read/write all orders
DROP POLICY IF EXISTS "Allow full access on online_orders" ON public.online_orders;
DROP POLICY IF EXISTS "online_orders_select_own" ON public.online_orders;
DROP POLICY IF EXISTS "online_orders_customer_select" ON public.online_orders;
DROP POLICY IF EXISTS "online_orders_admin_all" ON public.online_orders;
DROP POLICY IF EXISTS "online_order_items_customer_select" ON public.online_order_items;
DROP POLICY IF EXISTS "online_order_items_admin_all" ON public.online_order_items;

-- 3. Policy: Authenticated Customers can strictly view their own orders
CREATE POLICY "online_orders_customer_select" 
ON public.online_orders
FOR SELECT 
TO authenticated
USING (
  customer_id = auth.uid()
  OR (
    (auth.jwt() ->> 'email') IS NOT NULL 
    AND LOWER(TRIM(customer_email)) = LOWER(TRIM(auth.jwt() ->> 'email'))
  )
);

-- 4. Policy: Authenticated Customers can strictly view line items for their own orders
CREATE POLICY "online_order_items_customer_select" 
ON public.online_order_items
FOR SELECT 
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.online_orders o
    WHERE o.id = online_order_items.order_id
      AND (
        o.customer_id = auth.uid()
        OR (
          (auth.jwt() ->> 'email') IS NOT NULL 
          AND LOWER(TRIM(o.customer_email)) = LOWER(TRIM(auth.jwt() ->> 'email'))
        )
      )
  )
);

-- 5. Policy: Authorized Admins & Store Managers have full management access
CREATE POLICY "online_orders_admin_all" 
ON public.online_orders
FOR ALL 
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
);

CREATE POLICY "online_order_items_admin_all" 
ON public.online_order_items
FOR ALL 
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
);

-- Note: All guest order lookups are served securely through POST /api/orders/lookup
-- with mandatory phone-number verification, preventing anonymous data scraping.
