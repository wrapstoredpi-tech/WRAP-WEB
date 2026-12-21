import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { isOfferLive, offersForProduct } from '../../shared/offerEngine.js';
import { DEMO_OFFERS } from '../config/demoOffers';

// Local preview only: `VITE_DEMO_OFFERS=1 npm run dev` shows sample offers when the DB has none.
const useDemoOffers = import.meta.env.DEV && import.meta.env.VITE_DEMO_OFFERS === '1';

/**
 * Product offers (Buy X Get Y, bundle price, quantity discount) for the storefront.
 * Read-only preview: the server re-prices the cart at checkout with the same engine.
 */
const OffersContext = createContext({ offers: [], loading: false });

const OFFER_COLUMNS =
  'id, name, offer_type, buy_qty, get_qty, bundle_qty, bundle_price, min_qty, discount_type, discount_value, applies_to, product_ids, category_id, subcategory_id, collection, allow_coupons, priority, badge_text, card_text, starts_at, ends_at, is_active, created_at';

export function OffersProvider({ children }) {
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!supabaseConfigured || !supabase) {
      setLoading(false);
      return undefined;
    }
    supabase
      .from('product_offers')
      .select(OFFER_COLUMNS)
      .eq('is_active', true)
      .then(({ data, error }) => {
        if (!active) return;
        // Table missing (migration not applied yet) or any error: no offers, store works as before
        const rows = !error && Array.isArray(data) ? data : [];
        setOffers(rows.length === 0 && useDemoOffers ? DEMO_OFFERS : rows);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const liveOffers = useMemo(() => offers.filter((o) => isOfferLive(o)), [offers]);
  const value = useMemo(() => ({ offers: liveOffers, loading }), [liveOffers, loading]);
  return <OffersContext.Provider value={value}>{children}</OffersContext.Provider>;
}

export function useOffers() {
  return useContext(OffersContext);
}

/** Best live offer for a product (highest priority), or null. */
export function useProductOffer(product) {
  const { offers } = useOffers();
  return useMemo(() => (product ? offersForProduct(offers, product)[0] || null : null), [offers, product]);
}

export default OffersContext;
