/**
 * api/_lib/customCase.js
 * Shared rules for custom printed case orders ("Build your own case", /customise).
 */
import crypto from 'crypto';

export const CUSTOM_CASE_PRODUCT_CODE = 'CUSTOM-CASE';
export const CUSTOM_CASE_BUCKET = 'custom-case-uploads';
export const CUSTOM_CASE_MAX_BYTES = 15 * 1024 * 1024;
export const CUSTOM_CASE_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

// uploads/2026-12/1f0e...-uuid.jpg
const PATH_RE = /^uploads\/\d{4}-\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

export function isValidCustomImagePath(path) {
  return typeof path === 'string' && PATH_RE.test(path);
}

export function newCustomImagePath(contentType, now = new Date()) {
  const ext = CUSTOM_CASE_TYPES[contentType];
  if (!ext) return null;
  const month = now.toISOString().slice(0, 7);
  return `uploads/${month}/${crypto.randomUUID()}.${ext}`;
}

/** True when the object exists in the private bucket. */
export async function customImageExists(db, path) {
  if (!isValidCustomImagePath(path)) return false;
  const dir = path.slice(0, path.lastIndexOf('/'));
  const name = path.slice(path.lastIndexOf('/') + 1);
  const { data, error } = await db.storage.from(CUSTOM_CASE_BUCKET).list(dir, { search: name, limit: 1 });
  if (error) return false;
  return Array.isArray(data) && data.some((o) => o.name === name);
}

/** Short-lived signed URLs for staff to view/download customer photos. */
export async function signCustomImagePaths(db, paths = [], expiresIn = 60 * 60) {
  const unique = [...new Set(paths.filter(isValidCustomImagePath))];
  if (unique.length === 0) return {};
  const { data, error } = await db.storage.from(CUSTOM_CASE_BUCKET).createSignedUrls(unique, expiresIn);
  if (error || !Array.isArray(data)) return {};
  const out = {};
  for (const row of data) {
    if (row?.path && row?.signedUrl) out[row.path] = row.signedUrl;
  }
  return out;
}
