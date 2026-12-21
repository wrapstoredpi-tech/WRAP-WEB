import { serverSupabase } from '../_lib/supabase.js';
import { requireAdminUser, applyAdminCors } from '../_lib/adminAuth.js';
import { sanitizeCouponPayload } from '../_lib/coupons.js';
import { createAdminOffersHandler } from '../_lib/adminOffers.js';

export function createAdminCouponsHandler({
  db = serverSupabase,
  authenticateAdmin = requireAdminUser,
} = {}) {
  const offersHandler = createAdminOffersHandler({ db, authenticateAdmin });
  return async function handler(req, res) {
    // Product offers share this function (Vercel function count): /api/admin/coupons?kind=offers
    if (req.query?.kind === 'offers') {
      return offersHandler(req, res);
    }
    if (applyAdminCors(req, res)) {
      return;
    }
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    try {
      await authenticateAdmin(req, { db });

      if (req.method === 'GET') {
        const query = req.query || {};
        let q = db.from('coupons').select('*').order('created_at', { ascending: false });

        if (query.status === 'active') q = q.eq('is_active', true);
        if (query.status === 'inactive') q = q.eq('is_active', false);
        if (query.discountType && query.discountType !== 'ALL') {
          q = q.eq('discount_type', query.discountType);
        }

        const { data, error } = await q;
        if (error) {
          return res.status(500).json({ error: 'Failed to load coupons: ' + error.message });
        }

        const search = String(query.search || '').trim().toUpperCase();
        const coupons = search
          ? (data || []).filter((c) => String(c.code || '').toUpperCase().includes(search))
          : data || [];

        return res.status(200).json({ success: true, coupons });
      }

      if (req.method === 'POST') {
        const payload = sanitizeCouponPayload(req.body || {});
        const { data, error } = await db
          .from('coupons')
          .insert(payload)
          .select('*')
          .single();

        if (error) {
          const isDuplicate = error.code === '23505' || String(error.message || '').includes('duplicate');
          return res.status(isDuplicate ? 409 : 500).json({
            error: isDuplicate ? `Coupon code "${payload.code}" already exists.` : error.message,
          });
        }
        return res.status(201).json({ success: true, coupon: data });
      }

      if (req.method === 'PATCH') {
        const body = req.body || {};
        const id = body.id;
        if (!id) {
          return res.status(400).json({ error: 'Coupon id is required.' });
        }

        let updateFields;
        if (body.action === 'toggle_active') {
          updateFields = {
            is_active: Boolean(body.is_active),
            updated_at: new Date().toISOString(),
          };
        } else {
          updateFields = {
            ...sanitizeCouponPayload(body),
            updated_at: new Date().toISOString(),
          };
        }

        const { data, error } = await db
          .from('coupons')
          .update(updateFields)
          .eq('id', id)
          .select('*')
          .single();

        if (error) {
          const isDuplicate = error.code === '23505' || String(error.message || '').includes('duplicate');
          return res.status(isDuplicate ? 409 : 500).json({
            error: isDuplicate ? `Coupon code "${updateFields.code}" already exists.` : error.message,
          });
        }
        return res.status(200).json({ success: true, coupon: data });
      }

      if (req.method === 'DELETE') {
        const id = req.query?.id || req.body?.id;
        if (!id) {
          return res.status(400).json({ error: 'Coupon id is required.' });
        }

        const { error } = await db.from('coupons').delete().eq('id', id);
        if (error) {
          const isReferenced = error.code === '23503';
          return res.status(isReferenced ? 409 : 500).json({
            error: isReferenced
              ? 'This coupon has already been redeemed on orders and cannot be deleted. Deactivate it instead.'
              : error.message,
          });
        }
        return res.status(200).json({ success: true });
      }
    } catch (err) {
      const status = err?.statusCode || 500;
      return res.status(status).json({ error: err?.message || 'Admin coupon request failed.' });
    }
  };
}

export default createAdminCouponsHandler();
