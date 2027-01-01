/**
 * POST /api/custom-case/upload-url
 * Body: { contentType: 'image/jpeg' | 'image/png', size: <bytes> }
 *
 * Returns a one-time signed upload URL into the private custom-case-uploads bucket.
 * The browser uploads the photo straight to Supabase Storage with it; nobody but
 * active staff (and the service role) can read the bucket afterwards.
 */
import { serverSupabase } from '../_lib/supabase.js';
import { checkRateLimit, sendRateLimited } from '../_lib/rateLimit.js';
import {
  CUSTOM_CASE_BUCKET,
  CUSTOM_CASE_MAX_BYTES,
  CUSTOM_CASE_TYPES,
  newCustomImagePath,
} from '../_lib/customCase.js';

export function createUploadUrlHandler({ db = serverSupabase, rateLimiter = checkRateLimit } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed. Use POST.' });
    }

    const { contentType, size } = req.body || {};
    if (!CUSTOM_CASE_TYPES[contentType]) {
      return res.status(400).json({ error: 'Please upload a JPG or PNG photo.' });
    }
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes > CUSTOM_CASE_MAX_BYTES) {
      return res.status(400).json({ error: 'Photos must be under 15 MB.' });
    }

    const rate = await rateLimiter(req, { name: 'custom-upload', limit: 20, windowMs: 15 * 60000, db });
    if (rate.isRateLimited) {
      return sendRateLimited(res, rate, 'Too many uploads. Please wait a few minutes and try again.');
    }

    const path = newCustomImagePath(contentType);
    const { data, error } = await db.storage.from(CUSTOM_CASE_BUCKET).createSignedUploadUrl(path);
    if (error || !data?.token) {
      console.error('[custom-case] createSignedUploadUrl failed:', error?.message);
      return res.status(500).json({ error: "We couldn't start the upload. Please try again." });
    }

    return res.status(200).json({ success: true, path: data.path || path, token: data.token });
  };
}

export default createUploadUrlHandler();
