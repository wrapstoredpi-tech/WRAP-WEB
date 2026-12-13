-- =============================================================================
-- WRAPSTORE PHASE 1: DATABASE SECURITY LOCKDOWN
-- File: supabase/migrations/20261213_phase1_security_lockdown.sql
-- Target: Supabase project ppwpedkqlgjvdosxabtf (shared by website + POS)
--
-- Written against the LIVE catalog export of 2026-12-13, not the older repo
-- files, which do not match production.
--
-- RUN ORDER
--   1. Take a backup (Dashboard > Database > Backups) or pg_dump first.
--   2. POS repo: database/20261203_pos_billing_atomic.sql
--   3. POS repo: database/20261203_inventory_integrity.sql
--   4. This file.
--   Step 4 re-applies security_invoker on the availability views, so it must run
--   after step 3, which re-creates those views.
--
-- WHAT IT DOES
--   * Adds public.is_active_staff() / public.is_super_admin() helpers.
--   * Replaces every policy on the staff tables below with staff-only policies.
--     Website customers (role "authenticated" with no staff profile) and
--     anonymous visitors lose all access to POS data.
--   * Keeps public catalogue reads (categories, subcategories, online products,
--     combos, combo items, product images, hero slides, storage images).
--   * Locks product-images storage writes to staff.
--   * Profiles: users can change only their own full_name / avatar_url.
--   * Stock RPCs: anon can no longer call any of them; deduct_stock and
--     return_combo now require an active staff login (POS still uses them).
--   * Adds the missing staff policy on online_sales, so the POS manual channel
--     sales page works again.
--
-- WHAT IT DOES NOT TOUCH
--   online_orders, online_order_items, online_user, coupons, coupon_redemptions,
--   razorpay_webhook_events, accessories*, mobile_models (already correct), and
--   auth.users (the 9 accounts without a role are left as they are).
--
-- The whole file runs in one transaction: if any statement fails, nothing changes.
-- Rollback notes are at the end of the file.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Helpers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active IS TRUE
      AND lower(p.role) IN ('super_admin', 'store_manager', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active IS TRUE
      AND lower(p.role) = 'super_admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Drop EVERY existing policy on the tables this file owns, so no old open
--    policy (whatever its name) survives. They are re-created below.
-- -----------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'profiles', 'store_settings', 'categories', 'subcategories', 'products',
        'product_images', 'inventory_movements', 'customers', 'invoices',
        'invoice_items', 'payments', 'whatsapp_logs', 'combos', 'combo_items',
        'hero_slides', 'online_sales'
      )
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', r.policyname, r.schemaname, r.tablename);
  END LOOP;

  -- storage: drop only the product-images policies
  FOR r IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%product-images%'
  LOOP
    EXECUTE format('DROP POLICY %I ON storage.objects', r.policyname);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles', 'store_settings', 'categories', 'subcategories', 'products',
    'product_images', 'inventory_movements', 'customers', 'invoices',
    'invoice_items', 'payments', 'whatsapp_logs', 'combos', 'combo_items',
    'hero_slides', 'online_sales'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    -- These privileges are never needed through the API and bypass RLS (TRUNCATE).
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Staff-only POS tables: no anon access at all
-- -----------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'customers', 'invoices', 'invoice_items', 'payments',
    'inventory_movements', 'whatsapp_logs', 'online_sales'
  ] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format(
      'CREATE POLICY "staff_all" ON public.%I FOR ALL TO authenticated '
      'USING (public.is_active_staff()) WITH CHECK (public.is_active_staff())', t);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4. Store settings: staff read/update, super admin insert
-- -----------------------------------------------------------------------------
REVOKE ALL ON public.store_settings FROM anon;
CREATE POLICY "staff_select" ON public.store_settings
  FOR SELECT TO authenticated USING (public.is_active_staff());
CREATE POLICY "staff_update" ON public.store_settings
  FOR UPDATE TO authenticated
  USING (public.is_active_staff()) WITH CHECK (public.is_active_staff());
CREATE POLICY "super_admin_insert" ON public.store_settings
  FOR INSERT TO authenticated WITH CHECK (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- 5. Public catalogue tables: everyone reads, staff writes
-- -----------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'categories', 'subcategories', 'combos', 'combo_items',
    'product_images', 'hero_slides'
  ] LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon', t);
    EXECUTE format(
      'CREATE POLICY "public_select" ON public.%I FOR SELECT TO anon, authenticated USING (true)', t);
    EXECUTE format(
      'CREATE POLICY "staff_insert" ON public.%I FOR INSERT TO authenticated '
      'WITH CHECK (public.is_active_staff())', t);
    EXECUTE format(
      'CREATE POLICY "staff_update" ON public.%I FOR UPDATE TO authenticated '
      'USING (public.is_active_staff()) WITH CHECK (public.is_active_staff())', t);
    EXECUTE format(
      'CREATE POLICY "staff_delete" ON public.%I FOR DELETE TO authenticated '
      'USING (public.is_active_staff())', t);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 6. Products
--    Visitors and customers see only approved, active, online products.
--    Staff see everything. Update rules are kept as they were on live
--    (creator or super admin), now limited to active staff.
-- -----------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON public.products FROM anon;

CREATE POLICY "public_select_online" ON public.products
  FOR SELECT TO anon, authenticated
  USING (online_visible = true AND approval_status = 'APPROVED' AND is_active = true);
CREATE POLICY "staff_select_all" ON public.products
  FOR SELECT TO authenticated USING (public.is_active_staff());
CREATE POLICY "staff_insert" ON public.products
  FOR INSERT TO authenticated WITH CHECK (public.is_active_staff());
CREATE POLICY "staff_update_own_or_super_admin" ON public.products
  FOR UPDATE TO authenticated
  USING (public.is_active_staff() AND (created_by = auth.uid() OR public.is_super_admin()))
  WITH CHECK (public.is_active_staff());
CREATE POLICY "super_admin_delete" ON public.products
  FOR DELETE TO authenticated USING (public.is_super_admin());

-- -----------------------------------------------------------------------------
-- 7. Profiles: own row, super admin reads all; only display fields editable.
--    Role / is_active changes go through the server API (service role).
-- -----------------------------------------------------------------------------
REVOKE ALL ON public.profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url) ON public.profiles TO authenticated;

CREATE POLICY "own_select" ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid());
CREATE POLICY "super_admin_select_all" ON public.profiles
  FOR SELECT TO authenticated USING (public.is_super_admin());
CREATE POLICY "own_update_display_fields" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- -----------------------------------------------------------------------------
-- 8. Storage: product-images bucket stays public to read, staff-only to write
-- -----------------------------------------------------------------------------
CREATE POLICY "product_images_public_read" ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'product-images');
CREATE POLICY "product_images_staff_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND public.is_active_staff());
CREATE POLICY "product_images_staff_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'product-images' AND public.is_active_staff())
  WITH CHECK (bucket_id = 'product-images' AND public.is_active_staff());
CREATE POLICY "product_images_staff_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'product-images' AND public.is_active_staff());

-- -----------------------------------------------------------------------------
-- 9. Stock functions
--    reserve/release functions: no browser caller uses them -> service role only.
--    deduct_stock / return_combo: used by POS staff -> moved to private schema
--    unchanged, with a staff-checking wrapper left in public under the same name.
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.reserve_stock(uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_reserved_stock(uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_combo_stock(uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_combo_stock(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_stock(uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_reserved_stock(uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_combo_stock(uuid, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_combo_stock(uuid, integer, text) TO service_role;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;

ALTER FUNCTION public.deduct_stock(uuid, integer, text, text, uuid) SET SCHEMA private;
ALTER FUNCTION private.deduct_stock(uuid, integer, text, text, uuid) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION private.deduct_stock(uuid, integer, text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.deduct_stock(
  p_product_id   uuid,
  p_quantity     integer,
  p_channel      text DEFAULT 'POS',
  p_reference_id text DEFAULT NULL,
  p_performed_by uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.is_active_staff() OR coalesce(auth.jwt() ->> 'role', '') = 'service_role') THEN
    RAISE EXCEPTION 'Forbidden: active staff login required' USING ERRCODE = '42501';
  END IF;
  RETURN private.deduct_stock(p_product_id, p_quantity, p_channel, p_reference_id, p_performed_by);
END;
$$;

ALTER FUNCTION public.return_combo(text, uuid) SET SCHEMA private;
ALTER FUNCTION private.return_combo(text, uuid) SET search_path = public, pg_temp;
REVOKE ALL ON FUNCTION private.return_combo(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.return_combo(
  p_reference    text,
  p_performed_by uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (public.is_active_staff() OR coalesce(auth.jwt() ->> 'role', '') = 'service_role') THEN
    RAISE EXCEPTION 'Forbidden: active staff login required' USING ERRCODE = '42501';
  END IF;
  RETURN private.return_combo(p_reference, p_performed_by);
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_stock(uuid, integer, text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.return_combo(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_stock(uuid, integer, text, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.return_combo(text, uuid) TO authenticated, service_role;

-- Trigger-only function: never needs to be callable by API roles.
REVOKE ALL ON FUNCTION private.cleanup_product_image_storage() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 10. Views run with the caller's permissions (re-assert after POS migration)
-- -----------------------------------------------------------------------------
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['products_with_availability', 'combos_with_availability', 'combo'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname = v AND c.relkind = 'v') THEN
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v);
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM anon, authenticated', v);
    END IF;
  END LOOP;
END $$;

COMMIT;

-- =============================================================================
-- ROLLBACK
-- The safest rollback is restoring the backup taken in step 1.
-- To undo only the function changes:
--   BEGIN;
--   DROP FUNCTION public.deduct_stock(uuid, integer, text, text, uuid);
--   ALTER FUNCTION private.deduct_stock(uuid, integer, text, text, uuid) SET SCHEMA public;
--   DROP FUNCTION public.return_combo(text, uuid);
--   ALTER FUNCTION private.return_combo(text, uuid) SET SCHEMA public;
--   GRANT EXECUTE ON FUNCTION public.deduct_stock(uuid, integer, text, text, uuid) TO authenticated;
--   GRANT EXECUTE ON FUNCTION public.return_combo(text, uuid) TO authenticated;
--   COMMIT;
-- The previous (open) policies are listed in the 13 Dec catalog export.
-- =============================================================================
