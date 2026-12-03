-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: SECURE ONLINE ORDERS ROW LEVEL SECURITY (RLS)
-- File: supabase/migrations/20261126_secure_online_orders_rls.sql
-- Depends on: supabase/migrations/20261201_razorpay_schema_dependencies.sql
--             (adds online_orders.online_user_id -> public.online_user(id))
-- Mode: [SECURITY / RLS] Eliminates public/anon access to customer orders & PII.
--
-- Rollback Instructions:
--   -- NOTE: Rollback removes customer-facing SELECT policies while keeping RLS
--   -- enabled and keeping anon/public access strictly revoked. NEVER restore
--   -- an unrestricted public/anon USING (true) policy on customer PII.
--   DROP POLICY IF EXISTS "online_orders_customer_select" ON public.online_orders;
--   DROP POLICY IF EXISTS "online_order_items_customer_select" ON public.online_order_items;
--   -- Admin policies ("online_orders_admin_all", "online_order_items_admin_all")
--   -- and service_role server access remain intact.
-- =============================================================================

BEGIN;

-- 1. Enable RLS on online_orders and online_order_items
ALTER TABLE public.online_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_order_items ENABLE ROW LEVEL SECURITY;

-- 2. Dynamically drop ALL existing policies on online_orders & online_order_items
--    so no legacy open/anon policies (e.g. "Allow full access on online_orders") remain.
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('online_orders', 'online_order_items')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END $$;

-- 3. Restrict table privileges: revoke all access from PUBLIC and anon
REVOKE ALL ON TABLE public.online_orders FROM PUBLIC;
REVOKE ALL ON TABLE public.online_orders FROM anon;
REVOKE ALL ON TABLE public.online_order_items FROM PUBLIC;
REVOKE ALL ON TABLE public.online_order_items FROM anon;

-- Grant table privileges to authenticated (enforced via RLS below) & service_role
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.online_orders TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.online_order_items TO authenticated, service_role;

-- 4. Customer Read-Only Policies (authenticated users only; zero direct INSERT/UPDATE/DELETE)
--    Note: online_orders.customer_id references public.customers(id) (POS CRM table),
--    whereas online_orders.online_user_id references public.online_user(id) (= auth.uid()).
CREATE POLICY "online_orders_customer_select"
ON public.online_orders
FOR SELECT
TO authenticated
USING (
  online_user_id = auth.uid()
);

CREATE POLICY "online_order_items_customer_select"
ON public.online_order_items
FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.online_orders o
    WHERE o.id = online_order_items.order_id
      AND o.online_user_id = auth.uid()
  )
);

-- 5. Admin & Store Manager Policies (full management access via public.profiles)
CREATE POLICY "online_orders_admin_all"
ON public.online_orders
FOR ALL
TO authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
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
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active = true
  )
);

-- Note: Guest order creation & tracking are handled exclusively server-side
-- using service_role via /api/razorpay/create-order, /api/razorpay/verify-payment,
-- /api/webhooks/razorpay, and POST /api/orders/lookup (with phone verification).

COMMIT;
