import { serverSupabase } from './supabase.js';
import { applyOffers } from '../../shared/offerEngine.js';

const OFFER_COLUMNS =
  'id, name, offer_type, buy_qty, get_qty, bundle_qty, bundle_price, min_qty, discount_type, discount_value, applies_to, product_ids, category_id, subcategory_id, collection, allow_coupons, priority, badge_text, card_text, starts_at, ends_at, is_active, created_at';

/**
 * Loads switched-on offers. If the product_offers table is not there yet (migration not
 * applied), checkout keeps working exactly as before with no offers.
 */
export async function loadActiveOffers({ db = serverSupabase } = {}) {
  try {
    const { data, error } = await db.from('product_offers').select(OFFER_COLUMNS).eq('is_active', true);
    if (error) {
      const missing =
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        /product_offers/.test(String(error.message || ''));
      if (!missing) console.warn('[offers] Could not load offers, pricing without them:', error.message);
      return [];
    }
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('[offers] Offer lookup failed, pricing without offers:', err?.message);
    return [];
  }
}

/**
 * Runs the shared engine over server-verified cart lines (trusted DB prices).
 * Returns the engine result plus per-line offer_discount keyed by line index.
 */
export function priceVerifiedItemsWithOffers(verifiedItems, offers, { now = Date.now() } = {}) {
  const lines = verifiedItems.map((it, idx) => ({
    key: String(idx),
    productId: it.product_id,
    categoryId: it.category_id || null,
    subcategoryId: it.subcategory_id || null,
    collection: it.collection || null,
    unitPrice: Number(it.unit_price) || 0,
    quantity: Number(it.quantity) || 0,
    isCombo: Boolean(it.is_combo),
  }));
  return applyOffers(lines, offers, { now });
}
