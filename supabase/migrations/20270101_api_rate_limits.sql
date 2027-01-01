-- ============================================================================
-- Shared request counters for the website API
-- ============================================================================
--
-- The API used to count requests in memory. Each serverless instance had its
-- own count, so the limits did not add up across instances. This keeps one
-- count in the database.
--
-- Additive only: a new table and a new function, nothing existing is changed.
-- api/_lib/rateLimit.js falls back to the in-memory count until it is applied.
--
-- Keys are SHA-256 hashes, so no IP address or phone number is stored.
--
-- Rollback:
--   DROP FUNCTION public.consume_rate_limit(TEXT, INT, INT, INT);
--   DROP TABLE public.api_rate_limits;
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  key TEXT PRIMARY KEY,
  used INT NOT NULL CHECK (used >= 0),
  resets_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS api_rate_limits_resets_at_idx
  ON public.api_rate_limits (resets_at);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.api_rate_limits TO service_role;

-- Uses p_cost of the key's allowance for the current window. A refused request
-- uses nothing. The upsert locks the row, so parallel requests cannot both take
-- the last of the allowance.
CREATE OR REPLACE FUNCTION public.consume_rate_limit(
  p_key TEXT,
  p_limit INT,
  p_window_seconds INT,
  p_cost INT DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.clock_timestamp();
  v_used INT;
  v_resets_at TIMESTAMPTZ;
  v_allowed BOOLEAN;
BEGIN
  IF p_key IS NULL OR p_key = '' OR p_limit < 1 OR p_window_seconds < 1 OR p_cost < 1 THEN
    RAISE EXCEPTION 'consume_rate_limit: invalid arguments';
  END IF;

  -- Now and then, clear out windows that have ended.
  IF pg_catalog.random() < 0.02 THEN
    DELETE FROM public.api_rate_limits
    WHERE key IN (
      SELECT r.key FROM public.api_rate_limits r
      WHERE r.resets_at < v_now - INTERVAL '1 hour'
      LIMIT 500
      FOR UPDATE SKIP LOCKED
    );
  END IF;

  INSERT INTO public.api_rate_limits AS r (key, used, resets_at)
  VALUES (p_key, 0, v_now + pg_catalog.make_interval(secs => p_window_seconds))
  ON CONFLICT (key) DO UPDATE SET
    used = CASE WHEN r.resets_at <= v_now THEN 0 ELSE r.used END,
    resets_at = CASE WHEN r.resets_at <= v_now THEN EXCLUDED.resets_at ELSE r.resets_at END
  RETURNING r.used, r.resets_at INTO v_used, v_resets_at;

  v_allowed := v_used::BIGINT + p_cost <= p_limit;

  IF v_allowed THEN
    UPDATE public.api_rate_limits SET used = used + p_cost
    WHERE key = p_key
    RETURNING used INTO v_used;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', v_allowed,
    'used', v_used,
    'resets_at', v_resets_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(TEXT, INT, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(TEXT, INT, INT, INT) TO service_role;
