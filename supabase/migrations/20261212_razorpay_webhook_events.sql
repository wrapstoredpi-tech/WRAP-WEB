-- ============================================================================
-- Durable Razorpay Webhook Events Table (Reconciliation & Retry Safety)
-- Target: WRAP-WEB only (service_role access only)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.razorpay_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  razorpay_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  razorpay_order_id TEXT NULL,
  razorpay_payment_id TEXT NULL,
  reason TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_reconciliation'
    CHECK (status IN ('pending_reconciliation', 'reconciled', 'ignored')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_razorpay_webhook_events_status
  ON public.razorpay_webhook_events (status, created_at);

ALTER TABLE public.razorpay_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.razorpay_webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.razorpay_webhook_events TO service_role;

DROP POLICY IF EXISTS "Service role full access on razorpay_webhook_events" ON public.razorpay_webhook_events;
CREATE POLICY "Service role full access on razorpay_webhook_events"
  ON public.razorpay_webhook_events
  FOR ALL
  TO service_role
  USING (TRUE)
  WITH CHECK (TRUE);
