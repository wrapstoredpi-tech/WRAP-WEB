-- =============================================================================
-- WRAPSTORE DATABASE MIGRATION: SECURE & HARDEN sell_combo ENGINE
-- File: supabase/migrations/20261201_harden_sell_combo_reserved_and_snapshot.sql
-- Purpose:
--   1. Move the core inventory-mutating combo logic into private.sell_combo_core()
--      and restrict execution strictly to service_role (zero PUBLIC/anon/authenticated access).
--   2. Keep public.sell_combo() backward-compatible for existing 5-argument POS calls
--      by authenticated POS staff while strictly:
--        - Revoking all PUBLIC and anon execution privileges.
--        - Requiring active POS staff membership in public.profiles
--          (role IN ('super_admin', 'admin', 'store_manager') AND is_active = true)
--          for any authenticated client caller (blocking storefront customers).
--        - Restricting authenticated POS callers strictly to p_channel = 'POS'
--          and disallowing custom p_snapshot_components from clients.
--        - Explicitly validating permitted channels ('POS', 'ONLINE', 'ONLINE_RESERVED').
--   - Uses current_stock as authoritative available stock across POS and ONLINE
--     (preserving reserved_stock column untouched for backward compatibility).
--        - Enforcing strict snapshot validation whenever p_snapshot_components is
--          supplied (non-empty JSON array of valid product_id UUID + positive integer
--          quantity objects; malformed/empty snapshots raise an exception and NEVER
--          silently fall back to live combo_items).
--        - Using fail-closed IS DISTINCT FROM checks on is_active and approval_status.
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB);
--   DROP FUNCTION IF EXISTS private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB);
--   -- Then re-create the POS function from 20261109_atomic_combo_engine.sql
--   -- with REVOKE ALL FROM PUBLIC, anon.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Ensure private schema exists and is completely inaccessible to API roles
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE ALL ON SCHEMA private FROM anon;
REVOKE ALL ON SCHEMA private FROM authenticated;
GRANT USAGE ON SCHEMA private TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Private Core Engine: strictly restricted to service_role & SECURITY DEFINER
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB);

CREATE OR REPLACE FUNCTION private.sell_combo_core(
  p_combo_id UUID,
  p_qty INT,
  p_channel TEXT DEFAULT 'POS',
  p_reference TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL,
  p_snapshot_components JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_combo RECORD;
  v_item RECORD;
  v_product RECORD;
  v_elem JSONB;
  v_snap_prod_text TEXT;
  v_snap_qty_val JSONB;
  v_snap_qty_text TEXT;
  v_req_qty INT;
  v_available INT;
  v_movement_type TEXT;
  v_channel_norm TEXT;
  v_upper_channel TEXT;
  v_use_snapshot BOOLEAN := FALSE;
  v_deducted_items JSONB := '[]'::jsonb;
BEGIN
  -- 1. Validate quantity and permitted channel explicitly
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Quantity must be at least 1');
  END IF;

  v_upper_channel := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_channel, '')));
  IF v_upper_channel NOT IN ('POS', 'ONLINE', 'ONLINE_RESERVED') THEN
    RETURN pg_catalog.jsonb_build_object(
      'success', FALSE,
      'error', 'Invalid sell_combo channel: ' || COALESCE(p_channel, '<NULL>')
    );
  END IF;

  v_channel_norm := CASE WHEN v_upper_channel = 'POS' THEN 'offline' ELSE 'website' END;
  v_movement_type := CASE WHEN v_upper_channel = 'POS' THEN 'SALE' ELSE 'ONLINE_SALE' END;

  -- 2. Strict snapshot validation:
  --    - If p_snapshot_components IS NULL: POS/live path uses public.combo_items.
  --    - If p_snapshot_components IS NOT NULL: MUST be a non-empty JSON array of valid
  --      components; NEVER silently fall back to public.combo_items on bad input.
  IF p_snapshot_components IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(p_snapshot_components) IS DISTINCT FROM 'array'
       OR pg_catalog.jsonb_array_length(p_snapshot_components) <= 0 THEN
      RAISE EXCEPTION 'Invalid p_snapshot_components for combo %: expected non-empty JSON array', p_combo_id
        USING ERRCODE = '22023';
    END IF;

    FOR v_elem IN
      SELECT value FROM pg_catalog.jsonb_array_elements(p_snapshot_components) AS t(value)
    LOOP
      IF pg_catalog.jsonb_typeof(v_elem) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'Invalid snapshot element in combo %: expected JSON object', p_combo_id
          USING ERRCODE = '22023';
      END IF;

      v_snap_prod_text := pg_catalog.btrim(COALESCE(v_elem->>'product_id', ''));
      IF v_snap_prod_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid or missing product_id ("%") in combo % snapshot', v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;

      IF v_elem ? 'qty_per_combo' AND (v_elem->'qty_per_combo') IS DISTINCT FROM 'null'::jsonb THEN
        v_snap_qty_val := v_elem->'qty_per_combo';
        v_snap_qty_text := pg_catalog.btrim(COALESCE(v_elem->>'qty_per_combo', ''));
      ELSIF v_elem ? 'quantity' AND (v_elem->'quantity') IS DISTINCT FROM 'null'::jsonb THEN
        v_snap_qty_val := v_elem->'quantity';
        v_snap_qty_text := pg_catalog.btrim(COALESCE(v_elem->>'quantity', ''));
      ELSE
        RAISE EXCEPTION 'Missing component quantity for product % in combo % snapshot', v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;

      IF pg_catalog.jsonb_typeof(v_snap_qty_val) IS DISTINCT FROM 'number'
         OR v_snap_qty_text !~ '^[1-9][0-9]*$' THEN
        RAISE EXCEPTION 'Invalid component quantity ("%") for product % in combo % snapshot: positive integer required',
          v_snap_qty_text, v_snap_prod_text, p_combo_id
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    v_use_snapshot := TRUE;
  ELSE
    v_use_snapshot := FALSE;
  END IF;

  -- 3. Lock target combo row
  SELECT * INTO v_combo
  FROM public.combos
  WHERE id = p_combo_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo not found');
  END IF;

  -- Fail closed on inactive/NULL combo for unsnapshotted POS/direct sales
  IF NOT v_use_snapshot AND v_combo.is_active IS DISTINCT FROM TRUE THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo is currently inactive');
  END IF;

  IF NOT v_use_snapshot AND NOT EXISTS (SELECT 1 FROM public.combo_items WHERE combo_id = p_combo_id) THEN
    RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo has no constituent products');
  END IF;

  -- 4. Lock component product rows deterministically (product_id ASC) and validate stock
  FOR v_item IN
    SELECT
      src.product_id,
      SUM(src.qty_per_combo)::int AS qty_per_combo,
      MAX(src.fallback_name) AS fallback_name
    FROM (
      SELECT
        (elem->>'product_id')::uuid AS product_id,
        (COALESCE(NULLIF(pg_catalog.btrim(elem->>'qty_per_combo'), ''), pg_catalog.btrim(elem->>'quantity')))::int AS qty_per_combo,
        COALESCE(elem->>'product_name', 'Component Item') AS fallback_name
      FROM pg_catalog.jsonb_array_elements(
        CASE WHEN v_use_snapshot THEN p_snapshot_components ELSE '[]'::jsonb END
      ) AS elem
      WHERE v_use_snapshot

      UNION ALL

      SELECT
        ci.product_id,
        ci.qty_per_combo AS qty_per_combo,
        COALESCE(ci.product_name, 'Component Item') AS fallback_name
      FROM public.combo_items ci
      WHERE NOT v_use_snapshot
        AND ci.combo_id = p_combo_id
    ) src
    GROUP BY src.product_id
    ORDER BY src.product_id ASC NULLS FIRST
  LOOP
    IF v_item.product_id IS NULL OR v_item.qty_per_combo IS NULL OR v_item.qty_per_combo <= 0 THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Combo contains an invalid product item or quantity');
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product not found: ' || v_item.fallback_name);
    END IF;

    -- Fail closed: reject NULL, FALSE, or non-APPROVED component products
    IF v_product.is_active IS DISTINCT FROM TRUE OR v_product.approval_status IS DISTINCT FROM 'APPROVED' THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product "' || v_product.name || '" is inactive or unapproved');
    END IF;

    -- For online channels, component products must also be online_visible = TRUE
    IF v_upper_channel IN ('ONLINE', 'ONLINE_RESERVED') AND v_product.online_visible IS DISTINCT FROM TRUE THEN
      RETURN pg_catalog.jsonb_build_object('success', FALSE, 'error', 'Product "' || v_product.name || '" is not visible for online sales');
    END IF;

    v_req_qty := v_item.qty_per_combo * p_qty;
    v_available := GREATEST(0, COALESCE(v_product.current_stock, 0));

    IF v_available < v_req_qty THEN
      RETURN pg_catalog.jsonb_build_object(
        'success', FALSE,
        'error', 'Insufficient stock for "' || v_product.name || '": requested ' || v_req_qty || ' units, current stock is ' || v_available
      );
    END IF;
  END LOOP;

  -- 5. Atomic stock deduction & movement logging
  FOR v_item IN
    SELECT
      src.product_id,
      SUM(src.qty_per_combo)::int AS qty_per_combo
    FROM (
      SELECT
        (elem->>'product_id')::uuid AS product_id,
        (COALESCE(NULLIF(pg_catalog.btrim(elem->>'qty_per_combo'), ''), pg_catalog.btrim(elem->>'quantity')))::int AS qty_per_combo
      FROM pg_catalog.jsonb_array_elements(
        CASE WHEN v_use_snapshot THEN p_snapshot_components ELSE '[]'::jsonb END
      ) AS elem
      WHERE v_use_snapshot

      UNION ALL

      SELECT
        ci.product_id,
        ci.qty_per_combo AS qty_per_combo
      FROM public.combo_items ci
      WHERE NOT v_use_snapshot
        AND ci.combo_id = p_combo_id
    ) src
    GROUP BY src.product_id
    ORDER BY src.product_id ASC
  LOOP
    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    v_req_qty := v_item.qty_per_combo * p_qty;

    UPDATE public.products
    SET current_stock = current_stock - v_req_qty,
        updated_at = pg_catalog.now()
    WHERE id = v_item.product_id;

    INSERT INTO public.inventory_movements (
      product_id, movement_type, quantity, previous_stock, new_stock,
      reason, reference_id, channel, performed_by
    ) VALUES (
      v_item.product_id, v_movement_type, v_req_qty, v_product.current_stock,
      v_product.current_stock - v_req_qty,
      'Combo ' || COALESCE(v_combo.combo_code, v_combo.code, 'BUNDLE') || ' x ' || p_qty,
      p_reference, v_channel_norm, p_performed_by
    );

    v_deducted_items := v_deducted_items || pg_catalog.jsonb_build_object(
      'product_id', v_item.product_id,
      'product_name', v_product.name,
      'deducted_quantity', v_req_qty,
      'remaining_stock', v_product.current_stock - v_req_qty
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'success', TRUE,
    'combo_id', p_combo_id,
    'combo_code', v_combo.combo_code,
    'quantity', p_qty,
    'used_snapshot', v_use_snapshot,
    'items', v_deducted_items
  );
END;
$$;

REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION private.sell_combo_core(UUID, INT, TEXT, TEXT, UUID, JSONB) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. Role-Validated Public Wrapper: public.sell_combo()
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.sell_combo(UUID, INT, TEXT, TEXT, UUID);
DROP FUNCTION IF EXISTS public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB);

CREATE OR REPLACE FUNCTION public.sell_combo(
  p_combo_id UUID,
  p_qty INT,
  p_channel TEXT DEFAULT 'POS',
  p_reference TEXT DEFAULT NULL,
  p_performed_by UUID DEFAULT NULL,
  p_snapshot_components JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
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
  v_upper_channel TEXT := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_channel, '')));
  v_effective_performed_by UUID := p_performed_by;
BEGIN
  -- 1. Validate permitted channel explicitly
  IF v_upper_channel NOT IN ('POS', 'ONLINE', 'ONLINE_RESERVED') THEN
    RAISE EXCEPTION 'Invalid channel "%" for sell_combo. Allowed: POS, ONLINE, ONLINE_RESERVED.', COALESCE(p_channel, '<NULL>')
      USING ERRCODE = '22023';
  END IF;

  -- 2. Identify caller trust level without relying on SECURITY DEFINER current_user
  v_is_trusted_server := (
    v_jwt_role = 'service_role'
    OR (
      v_jwt_role = ''
      AND pg_catalog.lower(COALESCE(session_user, '')) IN ('postgres', 'supabase_admin', 'service_role')
      AND auth.uid() IS NULL
    )
  );

  IF v_is_trusted_server THEN
    RETURN private.sell_combo_core(
      p_combo_id,
      p_qty,
      v_upper_channel,
      p_reference,
      v_effective_performed_by,
      p_snapshot_components
    );
  END IF;

  -- 3. Reject anonymous or non-authenticated callers
  IF v_jwt_role IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Anonymous or unauthenticated access to sell_combo is strictly prohibited.'
      USING ERRCODE = '42501';
  END IF;

  -- 4. Verify authenticated caller is an active POS staff member (blocks storefront customers)
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND pg_catalog.lower(pg_catalog.btrim(COALESCE(p.role, ''))) IN ('super_admin', 'admin', 'store_manager')
      AND p.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'Insufficient privilege: active POS staff profile required to execute sell_combo.'
      USING ERRCODE = '42501';
  END IF;

  -- 5. Restrict authenticated POS clients strictly to POS channel & live combo_items
  IF v_upper_channel IS DISTINCT FROM 'POS' THEN
    RAISE EXCEPTION 'Client callers are restricted to POS channel sales.'
      USING ERRCODE = '42501';
  END IF;

  IF p_snapshot_components IS NOT NULL THEN
    RAISE EXCEPTION 'Client callers cannot supply custom p_snapshot_components.'
      USING ERRCODE = '42501';
  END IF;

  -- 6. Force audit attribution to verified auth.uid()
  v_effective_performed_by := auth.uid();

  RETURN private.sell_combo_core(
    p_combo_id,
    p_qty,
    'POS',
    p_reference,
    v_effective_performed_by,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sell_combo(UUID, INT, TEXT, TEXT, UUID, JSONB) TO service_role;

COMMIT;
