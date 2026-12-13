/**
 * Deal of the Day pin, stored in the one-row `storefront_deal` table so every
 * visitor sees the product the admin pinned. product_id null = daily rotation.
 */
import { supabase, supabaseConfigured } from './supabase';

export const DEAL_UPDATED_EVENT = 'wrapstore:deal_updated';

export async function fetchPinnedDealId() {
  if (!supabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from('storefront_deal')
      .select('product_id')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    return data?.product_id || null;
  } catch (err) {
    console.warn('[storefrontDeal] Could not load pinned deal:', err?.message || err);
    return null;
  }
}

export async function savePinnedDealId(productId) {
  if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('storefront_deal')
    .update({ product_id: productId || null, updated_at: new Date().toISOString() })
    .eq('id', 1)
    .select('product_id')
    .maybeSingle();
  if (error) throw error;
  // An update that matches no row returns no error, so confirm the row really changed.
  if (!data || (data.product_id || null) !== (productId || null)) {
    throw new Error('The deal was not saved. Sign in again and retry.');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DEAL_UPDATED_EVENT, { detail: productId || null }));
  }
}

/**
 * Keep a pinned-deal value fresh without a page reload: loads now, then again
 * when the tab regains focus, every `intervalMs`, and when the admin saves in
 * this browser. Returns an unsubscribe function.
 */
export function watchPinnedDealId(onChange, { intervalMs = 30000 } = {}) {
  let active = true;
  const load = () => {
    fetchPinnedDealId().then((id) => {
      if (active) onChange(id);
    });
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') load();
  };
  const onUpdated = (e) => onChange(e.detail || null);

  load();
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, intervalMs);
  window.addEventListener('focus', load);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener(DEAL_UPDATED_EVENT, onUpdated);

  return () => {
    active = false;
    clearInterval(timer);
    window.removeEventListener('focus', load);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener(DEAL_UPDATED_EVENT, onUpdated);
  };
}
