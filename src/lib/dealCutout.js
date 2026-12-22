/**
 * Background-free photo of the Deal of the day product, shown inside the glass
 * case. It is made in the admin's browser when a deal is pinned and stored under
 * a name derived from the product and its photo, so the storefront can find it
 * without a database column, and a new photo never shows an old cut-out.
 */
import { deal as dealConfig } from '../config/deal';
import { makeCutout } from './mostWanted';
import { supabase, supabaseConfigured } from './supabase';

const BUCKET = 'product-images';

const photoOf = (product) => product?.image_url || product?.primary_image || '';

export function dealCutoutKey(product) {
  const photo = photoOf(product).split('?')[0];
  if (!product?.id || !photo) return null;
  const name = photo.split('/').pop().replace(/\.[a-z]+$/i, '').replace(/[^\w-]/g, '');
  return `${product.id}-${name}`;
}

/** Where the cut-out lives. The file may not exist: callers fall back to the photo on error. */
export function dealCutoutUrl(product) {
  if (dealConfig.image) return dealConfig.image;
  const key = dealCutoutKey(product);
  if (!key) return null;
  if (dealConfig.cutouts?.[key]) return dealConfig.cutouts[key];
  if (!supabaseConfigured || !supabase) return null;
  return supabase.storage.from(BUCKET).getPublicUrl(`deal/${key}`).data.publicUrl;
}

/** Admin: make and store the cut-out. Resolves to false when the photo can't be cut out. */
export async function prepareDealCutout(product) {
  const key = dealCutoutKey(product);
  if (!key) return false;
  if (dealConfig.cutouts?.[key]) return true;
  const blob = await makeCutout(photoOf(product));
  if (!blob) return false;
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(`deal/${key}`, blob, { contentType: blob.type, cacheControl: '31536000' });
  // Same product and photo pinned before: the stored cut-out is still right
  if (error && !/exists|duplicate/i.test(error.message || '')) throw error;
  return true;
}
