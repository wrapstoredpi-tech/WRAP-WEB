-- =============================================================================
-- WRAPSTORE RAZORPAY INTEGRATION MIGRATION
-- File: supabase/migrations/20261126_razorpay_payment_integration.sql
-- Mode: [ADDITIVE] Safe, non-breaking column and index additions.
-- =============================================================================

-- 1. Extend online_orders with Razorpay payment tracking columns
ALTER TABLE public.online_orders
  ADD COLUMN IF NOT EXISTS payment_gateway TEXT DEFAULT 'Razorpay',
  ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;

-- 2. Index Razorpay order ID and payment ID for fast lookup during verification & webhooks
CREATE INDEX IF NOT EXISTS idx_online_orders_razorpay_order_id 
  ON public.online_orders(razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_online_orders_razorpay_payment_id 
  ON public.online_orders(razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- 3. Extend payments table with Razorpay reference fields
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT,
  ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT;
