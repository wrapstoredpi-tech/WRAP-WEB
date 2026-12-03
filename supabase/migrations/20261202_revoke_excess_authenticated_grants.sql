-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: REVOKE EXCESS TABLE GRANTS FROM AUTHENTICATED
-- File: supabase/migrations/20261202_revoke_excess_authenticated_grants.sql
-- Purpose:
--   Revoke ONLY REFERENCES, TRIGGER, and TRUNCATE privileges from role
--   `authenticated` on public.online_orders and public.online_order_items.
--   Preserves SELECT, INSERT, UPDATE, DELETE grants for `authenticated`
--   (required for POS/admin order management via RLS), all existing RLS
--   policies, and all privileges granted to `service_role`.
--
-- Rollback:
--   BEGIN;
--   GRANT REFERENCES, TRIGGER, TRUNCATE ON TABLE public.online_orders TO authenticated;
--   GRANT REFERENCES, TRIGGER, TRUNCATE ON TABLE public.online_order_items TO authenticated;
--   COMMIT;
-- =============================================================================

BEGIN;

REVOKE REFERENCES, TRIGGER, TRUNCATE ON TABLE public.online_orders FROM authenticated;
REVOKE REFERENCES, TRIGGER, TRUNCATE ON TABLE public.online_order_items FROM authenticated;

COMMIT;
