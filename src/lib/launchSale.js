/**
 * Launch sale settings: the one-row `storefront_launch_sale` table (search word,
 * heading, which offer is the sale) joined to its live `product_offers` row.
 */
import { useEffect, useMemo, useState } from 'react';
import { supabase, supabaseConfigured } from './supabase';
import { useOffers } from '../context/OffersContext';
import { isOfferLive } from '../../shared/offerEngine.js';

const COLUMNS = 'title, search_word, offer_id';

export async function fetchLaunchSaleSettings() {
  if (!supabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.from('storefront_launch_sale').select(COLUMNS).eq('id', 1).maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function saveLaunchSaleSettings({ title, searchWord, offerId }) {
  if (!supabaseConfigured || !supabase) throw new Error('Database is not connected.');
  const { data, error } = await supabase
    .from('storefront_launch_sale')
    .update({ title: title.trim(), search_word: searchWord.trim(), offer_id: offerId, updated_at: new Date().toISOString() })
    .eq('id', 1)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Sale settings row is missing or you are not allowed to change it.');
}

// One fetch per page load, shared by the header and the sale page
let settingsPromise = null;
function loadSettingsOnce() {
  if (!settingsPromise) {
    settingsPromise = fetchLaunchSaleSettings().catch((err) => {
      // Table missing (migration not applied) or offline: no sale, the store works as before
      console.warn('[launchSale] Could not load the sale:', err?.message || err);
      return null;
    });
  }
  return settingsPromise;
}

/**
 * The sale when it is on right now, else null.
 * { title, searchWord, offer, qty, price, productIds }
 */
export function useLaunchSale() {
  const { offers = [], loading: offersLoading } = useOffers();
  const [settings, setSettings] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    loadSettingsOnce().then((s) => {
      if (!active) return;
      setSettings(s);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const sale = useMemo(() => {
    if (!settings?.offer_id) return null;
    const offer = offers.find((o) => o.id === settings.offer_id);
    if (!offer || offer.offer_type !== 'bundle_price' || !isOfferLive(offer)) return null;
    return {
      title: settings.title || 'WrapStore launch sale',
      searchWord: settings.search_word || '',
      offer,
      qty: Number(offer.bundle_qty) || 3,
      price: Number(offer.bundle_price) || 0,
      productIds: Array.isArray(offer.product_ids) ? offer.product_ids : [],
    };
  }, [settings, offers]);

  return { sale, loading: !loaded || offersLoading };
}
