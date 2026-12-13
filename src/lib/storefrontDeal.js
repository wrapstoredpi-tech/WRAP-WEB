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
  const { error } = await supabase
    .from('storefront_deal')
    .update({ product_id: productId || null, updated_at: new Date().toISOString() })
    .eq('id', 1);
  if (error) throw error;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DEAL_UPDATED_EVENT, { detail: productId || null }));
  }
}
