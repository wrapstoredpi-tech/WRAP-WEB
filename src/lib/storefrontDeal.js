/**
 * Deal of the Day pins, stored in the one-row `storefront_deal` table so every
 * visitor sees the products the admin pinned.
 * product_ids = pinned products in display order; empty = daily rotation.
 * product_id mirrors the first pin for older clients.
 */
import { supabase, supabaseConfigured } from './supabase';

export const DEAL_UPDATED_EVENT = 'wrapstore:deal_updated';

function idsFromRow(row) {
  if (!row) return [];
  if (Array.isArray(row.product_ids)) return row.product_ids.filter(Boolean);
  return row.product_id ? [row.product_id] : [];
}

export async function fetchPinnedDealIds() {
  if (!supabaseConfigured || !supabase) return [];
  try {
    const { data, error } = await supabase
      .from('storefront_deal')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    return idsFromRow(data);
  } catch (err) {
    console.warn('[storefrontDeal] Could not load pinned deals:', err?.message || err);
    return [];
  }
}

export async function savePinnedDealIds(productIds) {
  if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
  const ids = [...new Set((productIds || []).filter(Boolean))];
  const { data, error } = await supabase
    .from('storefront_deal')
    .update({ product_ids: ids, product_id: ids[0] || null, updated_at: new Date().toISOString() })
    .eq('id', 1)
    .select('product_ids')
    .maybeSingle();
  if (error) throw error;
  // An update that matches no row returns no error, so confirm the row really changed.
  const saved = idsFromRow(data);
  if (!data || saved.length !== ids.length || saved.some((id, i) => id !== ids[i])) {
    throw new Error('The deals were not saved. Sign in again and retry.');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DEAL_UPDATED_EVENT, { detail: ids }));
  }
}

/**
 * Keep the pinned-deal list fresh without a page reload: loads now, then again
 * when the tab regains focus, every `intervalMs`, and when the admin saves in
 * this browser. Returns an unsubscribe function.
 */
export function watchPinnedDealIds(onChange, { intervalMs = 30000 } = {}) {
  let active = true;
  const load = () => {
    fetchPinnedDealIds().then((ids) => {
      if (active) onChange(ids);
    });
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') load();
  };
  const onUpdated = (e) => onChange(Array.isArray(e.detail) ? e.detail : []);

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
