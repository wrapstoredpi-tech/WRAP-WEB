-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: HARDEN public.profiles RLS, GRANTS & TRIGGERS
-- File: supabase/migrations/20261202_secure_profiles_rls_and_triggers.sql
-- Target PostgreSQL: 17.6+ (compatible with PG 15+)
-- Verified columns: id, email, full_name, role, avatar_url, is_active, updated_at
--
-- Purpose:
--   Closes the production privilege-escalation vulnerability on public.profiles
--   where "Users can update own profile" (USING (id = auth.uid()), WITH CHECK NULL)
--   combined with table-wide UPDATE grants allowed any authenticated user to
--   modify their own role (e.g. to 'super_admin') or is_active status, and
--   revokes excessive privileges from anon/authenticated.
--
-- Security Model:
--   - anon / PUBLIC: Zero privileges on public.profiles.
--   - authenticated:
--       * SELECT own row only (id = auth.uid()) — preserves AdminLogin & AdminPage.
--       * UPDATE strictly limited to safe display columns (full_name, avatar_url)
--         on active own row (id = auth.uid() AND is_active IS TRUE).
--       * Zero INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER, or MAINTAIN access.
--       * Cannot alter id, email, role, or is_active (enforced at 3 layers:
--         column-level privileges, RLS policies, and BEFORE INSERT/UPDATE trigger).
--   - service_role: Full access preserved for Auth triggers and /api/admin/staff.
--   - Existing trigger_profiles_updated_at is preserved untouched.
--   - Legacy Policy Reset Impact: Section 3 drops ALL pre-existing RLS policies on
--     public.profiles (including "Users can update own profile") and replaces them
--     with the 4 strict policies below. Any client relying on an old permissive
--     multi-row SELECT policy on public.profiles via authenticated must use
--     /api/admin/staff (service_role). Existing non-security triggers on
--     public.profiles (including trigger_profiles_updated_at) are NOT removed.
--
-- =============================================================================
-- SEPARATE EMERGENCY ROLLBACK PROCEDURE (DO NOT RUN WITH FORWARD MIGRATION)
-- Requires explicit security sign-off.
-- IMPORTANT: Rollback MUST NOT restore the old insecure "Users can update own
-- profile" policy (WITH CHECK NULL) or broad anon/authenticated table-wide
-- UPDATE privileges on public.profiles. Leave strict grants & safe RLS active.
-- =============================================================================
--   BEGIN;
--   DROP TRIGGER IF EXISTS trg_profiles_protect_last_super_admin ON public.profiles;
--   DROP TRIGGER IF EXISTS trg_profiles_protect_privileged_fields ON public.profiles;
--   DROP FUNCTION IF EXISTS private.trg_profiles_protect_last_super_admin();
--   DROP FUNCTION IF EXISTS private.trg_profiles_protect_privileged_fields();
--   DROP TABLE IF EXISTS private.profiles_super_admin_guard;
--   -- Preserve strict RLS policies (profiles_select_own, profiles_update_own_safe_fields,
--   -- profiles_insert_deny, profiles_delete_deny), column-scoped UPDATE grants,
--   -- and trigger_profiles_updated_at.
--   COMMIT;
-- =============================================================================

BEGIN;

-- 1. Ensure private schema exists and is completely inaccessible to API roles
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
REVOKE ALL ON SCHEMA private FROM authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

-- 2. Enforce Row-Level Security on public.profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 3. Drop the vulnerable "Users can update own profile" policy and any other legacy policies.
--    Impact: Every pre-existing policy on public.profiles is removed so no stale
--    permissive legacy rule survives alongside the 4 strict policies in Section 6.
--    No triggers on public.profiles (such as trigger_profiles_updated_at) are removed here.
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'profiles'
  LOOP
    EXECUTE pg_catalog.format(
      'DROP POLICY IF EXISTS %I ON %I.%I',
      pol.policyname,
      pol.schemaname,
      pol.tablename
    );
  END LOOP;
END $$;

-- 4. Revoke all excessive privileges (including TRUNCATE, TRIGGER, REFERENCES, MAINTAIN on PG 17.6)
REVOKE ALL ON TABLE public.profiles FROM PUBLIC;
REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.profiles FROM authenticated;

-- 5. Grant strictly scoped privileges:
--    - authenticated: SELECT own row + UPDATE ONLY safe display columns
--    - service_role: full privileges preserved
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name, avatar_url) ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

-- 6. Strict RLS Policies (no self-referential subquery recursion on public.profiles)
CREATE POLICY "profiles_select_own"
ON public.profiles
FOR SELECT
TO authenticated
USING (
  id = auth.uid()
);

CREATE POLICY "profiles_update_own_safe_fields"
ON public.profiles
FOR UPDATE
TO authenticated
USING (
  id = auth.uid()
  AND is_active IS TRUE
)
WITH CHECK (
  id = auth.uid()
  AND is_active IS TRUE
);

CREATE POLICY "profiles_insert_deny"
ON public.profiles
FOR INSERT
TO authenticated
WITH CHECK (FALSE);

CREATE POLICY "profiles_delete_deny"
ON public.profiles
FOR DELETE
TO authenticated
USING (FALSE);

-- 7. Defense-in-depth trigger preventing ANY non-trusted mutation of id, email, role, is_active
--    Preserves existing trigger_profiles_updated_at cleanly.
CREATE OR REPLACE FUNCTION private.trg_profiles_protect_privileged_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_raw_claims TEXT := pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.jwt.claims', true), ''));
  v_jwt_role TEXT := pg_catalog.lower(COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('request.jwt.claim.role', true), '')), ''),
    CASE
      WHEN v_raw_claims LIKE '{%' THEN NULLIF(pg_catalog.btrim(COALESCE((v_raw_claims::jsonb ->> 'role'), '')), '')
      ELSE NULL
    END,
    ''
  ));
  v_is_trusted_server BOOLEAN := FALSE;
BEGIN
  v_is_trusted_server := (
    v_jwt_role = 'service_role'
    OR (
      v_jwt_role = ''
      AND pg_catalog.lower(COALESCE(session_user, '')) IN ('postgres', 'supabase_admin', 'service_role', 'supabase_auth_admin')
      AND auth.uid() IS NULL
    )
  );

  IF v_is_trusted_server THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Direct client insertion into public.profiles is prohibited'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Modification of profile id is prohibited'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Modification of profile email requires service_role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Modification of profile role is restricted to service_role'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Modification of profile is_active is restricted to service_role'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_profiles_protect_privileged_fields() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.trg_profiles_protect_privileged_fields() FROM anon;
REVOKE ALL ON FUNCTION private.trg_profiles_protect_privileged_fields() FROM authenticated;
GRANT EXECUTE ON FUNCTION private.trg_profiles_protect_privileged_fields() TO service_role;

DROP TRIGGER IF EXISTS trg_profiles_protect_privileged_fields ON public.profiles;
CREATE TRIGGER trg_profiles_protect_privileged_fields
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_profiles_protect_privileged_fields();

-- 8. Atomic Last Super-Admin Protection (prevents concurrent or direct demotion/deactivation/delete
--    from leaving zero active super_admin accounts in public.profiles under both READ COMMITTED
--    and REPEATABLE READ / SERIALIZABLE isolation)
CREATE TABLE IF NOT EXISTS private.profiles_super_admin_guard (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

INSERT INTO private.profiles_super_admin_guard (id, updated_at)
VALUES (1, pg_catalog.now())
ON CONFLICT (id) DO NOTHING;

REVOKE ALL ON TABLE private.profiles_super_admin_guard FROM PUBLIC;
REVOKE ALL ON TABLE private.profiles_super_admin_guard FROM anon;
REVOKE ALL ON TABLE private.profiles_super_admin_guard FROM authenticated;
GRANT SELECT, UPDATE ON TABLE private.profiles_super_admin_guard TO service_role;

CREATE OR REPLACE FUNCTION private.trg_profiles_protect_last_super_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_was_active_super BOOLEAN := FALSE;
  v_still_active_super BOOLEAN := FALSE;
  v_remaining_count INT := 0;
BEGIN
  v_was_active_super := (
    pg_catalog.lower(pg_catalog.btrim(COALESCE(OLD.role, ''))) = 'super_admin'
    AND OLD.is_active IS TRUE
  );

  IF NOT v_was_active_super THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_still_active_super := (
      pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.role, ''))) = 'super_admin'
      AND NEW.is_active IS TRUE
    );
    IF v_still_active_super THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent super_admin demotions/deactivations/deletions across transactions:
  -- 1) pg_advisory_xact_lock + singleton row UPDATE blocks concurrent READ COMMITTED callers
  --    until the prior transaction commits, ensuring the COUNT below takes a fresh snapshot.
  -- 2) Updating private.profiles_super_admin_guard also forces a 40001 serialization failure
  --    under REPEATABLE READ / SERIALIZABLE if another transaction concurrently updated it,
  --    re-raised with guard context so api/admin/staff.js can distinguish it safely.
  PERFORM pg_catalog.pg_advisory_xact_lock(2026120201);

  BEGIN
    UPDATE private.profiles_super_admin_guard
    SET updated_at = pg_catalog.clock_timestamp()
    WHERE id = 1;
  EXCEPTION WHEN serialization_failure THEN
    RAISE EXCEPTION 'LAST_SUPER_ADMIN_CONFLICT: Concurrent modification aborted by last active super_admin protection'
      USING ERRCODE = '40001',
            DETAIL = 'private.profiles_super_admin_guard conflict in private.trg_profiles_protect_last_super_admin',
            HINT = 'Retry only if another active super_admin remains.';
  END;

  SELECT pg_catalog.count(*)
  INTO v_remaining_count
  FROM public.profiles p
  WHERE pg_catalog.lower(pg_catalog.btrim(COALESCE(p.role, ''))) = 'super_admin'
    AND p.is_active IS TRUE;

  IF v_remaining_count < 1 THEN
    RAISE EXCEPTION 'LAST_SUPER_ADMIN_REQUIRED: Cannot demote, deactivate, or delete the last active super_admin account'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION private.trg_profiles_protect_last_super_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.trg_profiles_protect_last_super_admin() FROM anon;
REVOKE ALL ON FUNCTION private.trg_profiles_protect_last_super_admin() FROM authenticated;
GRANT EXECUTE ON FUNCTION private.trg_profiles_protect_last_super_admin() TO service_role;

DROP TRIGGER IF EXISTS trg_profiles_protect_last_super_admin ON public.profiles;
CREATE TRIGGER trg_profiles_protect_last_super_admin
  AFTER UPDATE OR DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_profiles_protect_last_super_admin();

COMMIT;
