-- =============================================================================
-- WRAPSTORE PHASE 1b (applied to production 2026-12-13 after the lockdown)
-- 1. Trigger-only and helper functions are no longer callable through the API.
-- 2. Fixed search_path on number/timestamp trigger functions (Security Advisor).
-- 3. Backfill online_user rows for customers who signed up before the
--    customer/staff router trigger existed (9 accounts, confirmed as customers).
-- =============================================================================
BEGIN;

REVOKE EXECUTE ON FUNCTION public.handle_auth_user_router() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trg_online_user_protect_fields() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.trigger_bump_combo_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_user_role() FROM PUBLIC, anon;

ALTER FUNCTION public.sync_combo_code() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_product_id() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_invoice_number() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_updated_at() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_online_order_number() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_online_sale_number() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_accessory_updated_at() SET search_path = public, pg_temp;
ALTER FUNCTION public.generate_accessory_product_id() SET search_path = public, pg_temp;

INSERT INTO public.online_user (id, email, full_name, phone, avatar_url, default_shipping_address,
  email_verified, auth_provider, is_active, last_login_at, created_at, updated_at)
SELECT u.id, lower(trim(u.email)),
       COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''),
       COALESCE(u.phone, u.raw_user_meta_data->>'phone'),
       COALESCE(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture', ''),
       '{}'::jsonb, (u.email_confirmed_at IS NOT NULL),
       COALESCE(u.raw_app_meta_data->>'provider', 'email'), true, u.last_sign_in_at, u.created_at, now()
FROM auth.users u
WHERE u.email IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
  AND NOT EXISTS (SELECT 1 FROM public.online_user o WHERE o.id = u.id);

COMMIT;
