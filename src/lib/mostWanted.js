/**
 * "Most Wanted" line-up: loads and saves the one-row `storefront_most_wanted`
 * table, and makes the product cut-outs in the admin's browser.
 */
import { useEffect, useMemo, useState } from 'react';
import { supabase, supabaseConfigured } from './supabase';
import { useProductsContext } from '../context/ProductsContext';
import { findProductMask, normaliseItems, resolvePicks } from '../../shared/mostWanted.js';

const COLUMNS = 'title, tagline, is_enabled, items';
const BUCKET = 'product-images';
const FOLDER = 'most-wanted';
const CUTOUT_SIZE = 900;

const fromRow = (row) => ({
  title: row.title || 'Most Wanted',
  tagline: row.tagline || '',
  isEnabled: row.is_enabled !== false,
  items: normaliseItems(row.items),
});

export async function fetchMostWanted() {
  if (!supabaseConfigured || !supabase) return null;
  const { data, error } = await supabase.from('storefront_most_wanted').select(COLUMNS).eq('id', 1).maybeSingle();
  if (error) throw error;
  return data ? fromRow(data) : null;
}

/** Section settings plus the picks joined to the live catalogue. */
export function useMostWanted() {
  const { products = [], isLoading: productsLoading } = useProductsContext();
  const [config, setConfig] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetchMostWanted()
      .then((c) => active && setConfig(c))
      // Table missing or offline: the section stays hidden, the rest of the page works as before
      .catch((err) => console.warn('[mostWanted] Could not load picks:', err?.message || err))
      .finally(() => active && setLoaded(true));
    return () => {
      active = false;
    };
  }, []);

  const picks = useMemo(
    () => (config?.isEnabled ? resolvePicks(config.items, products) : []),
    [config, products]
  );
  return {
    title: config?.title || 'Most Wanted',
    tagline: config?.tagline || '',
    picks,
    isLoading: !loaded || (productsLoading && products.length === 0),
  };
}

// ── Admin: cut-outs ─────────────────────────────────────────────────────────

function loadPhoto(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The product photo could not be loaded.'));
    // a separate URL, so a copy cached by a normal <img> without CORS isn't reused
    img.src = `${url}${url.includes('?') ? '&' : '?'}cutout=1`;
  });
}

/** Cut the product out of its photo. Resolves to a Blob, or null when the photo isn't suitable. */
export async function makeCutout(photoUrl) {
  const img = await loadPhoto(photoUrl);
  const scale = Math.min(1, CUTOUT_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const photo = ctx.getImageData(0, 0, w, h);
  const { ok, alpha, box } = findProductMask(photo.data, w, h);
  if (!ok) return null;

  for (let i = 0; i < alpha.length; i++) photo.data[i * 4 + 3] = alpha[i];
  const x = Math.max(0, box.x - 1);
  const y = Math.max(0, box.y - 1);
  const out = document.createElement('canvas');
  out.width = Math.min(w - x, box.width + 2);
  out.height = Math.min(h - y, box.height + 2);
  out.getContext('2d').putImageData(photo, -x, -y);
  // Safari can't write WebP and gives a PNG instead, which is fine
  return new Promise((resolve) => out.toBlob(resolve, 'image/webp', 0.88));
}

async function uploadCutout(productId, blob) {
  const ext = blob.type === 'image/webp' ? 'webp' : 'png';
  const path = `${FOLDER}/${productId}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
  if (error) throw error;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/**
 * Save the section. Each draft item is { product_id, photo_url, cutout_url, blob };
 * new cut-outs (blob) are uploaded first. Returns the saved config.
 */
export async function saveMostWanted({ title, tagline, isEnabled, items }, previousItems = []) {
  if (!supabaseConfigured || !supabase) throw new Error('Supabase is not configured.');
  const ready = await Promise.all(
    items.map(async (it) => ({
      product_id: it.product_id,
      photo_url: it.photo_url,
      cutout_url: it.blob ? await uploadCutout(it.product_id, it.blob) : it.cutout_url || null,
    }))
  );
  const { data, error } = await supabase
    .from('storefront_most_wanted')
    .update({
      title: title.trim(),
      tagline: tagline.trim(),
      is_enabled: isEnabled,
      items: ready,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  // An update that matches no row returns no error
  if (!data) throw new Error('Nothing was saved. Sign in again and retry.');

  // Tidy up cut-outs that are no longer used; a leftover file does no harm
  const used = new Set(ready.map((it) => it.cutout_url));
  const stale = previousItems
    .map((it) => it.cutout_url)
    .filter((url) => url && !used.has(url) && url.includes(`/${BUCKET}/${FOLDER}/`))
    .map((url) => url.split(`/${BUCKET}/`)[1]);
  if (stale.length) supabase.storage.from(BUCKET).remove(stale).catch(() => {});
  return fromRow(data);
}
