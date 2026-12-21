import { serverSupabase } from './supabase.js';
import { requireAdminUser, applyAdminCors } from './adminAuth.js';
import { sanitizeOfferPayload } from '../../shared/offerEngine.js';

function missingTable(error) {
  return error?.code === '42P01' || error?.code === 'PGRST205' || /product_offers/.test(String(error?.message || ''));
}

/**
 * Admin CRUD for product offers (Buy X Get Y, bundle price, qty discount).
 * Served at /api/admin/coupons?kind=offers so the project does not add another
 * Vercel serverless function. Service role after the admin JWT + role check.
 */
export function createAdminOffersHandler({ db = serverSupabase, authenticateAdmin = requireAdminUser } = {}) {
  return async function handler(req, res) {
    if (applyAdminCors(req, res)) return;
    if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, PATCH, DELETE, OPTIONS');
      return res.status(405).json({ error: 'Method not allowed.' });
    }

    try {
      const admin = await authenticateAdmin(req, { db });
      const adminId = admin?.caller?.id || null;

      if (req.method === 'GET') {
        const { data, error } = await db
          .from('product_offers')
          .select('*')
          .order('is_active', { ascending: false })
          .order('priority', { ascending: false })
          .order('created_at', { ascending: false });
        if (error) {
          if (missingTable(error)) {
            return res.status(503).json({ error: 'Offers are not set up in the database yet (migration pending).' });
          }
          return res.status(500).json({ error: 'Failed to load offers: ' + error.message });
        }
        return res.status(200).json({ success: true, offers: data || [] });
      }

      if (req.method === 'POST') {
        const payload = { ...sanitizeOfferPayload(req.body || {}), updated_by: adminId };
        const { data, error } = await db.from('product_offers').insert(payload).select('*').single();
        if (error) return res.status(500).json({ error: error.message });
        return res.status(201).json({ success: true, offer: data });
      }

      if (req.method === 'PATCH') {
        const body = req.body || {};
        if (!body.id) return res.status(400).json({ error: 'Offer id is required.' });
        const fields =
          body.action === 'toggle_active'
            ? { is_active: Boolean(body.is_active) }
            : sanitizeOfferPayload(body);
        const { data, error } = await db
          .from('product_offers')
          .update({ ...fields, updated_at: new Date().toISOString(), updated_by: adminId })
          .eq('id', body.id)
          .select('*')
          .single();
        if (error) return res.status(500).json({ error: error.message });
        return res.status(200).json({ success: true, offer: data });
      }

      // DELETE: orders keep their own snapshot in online_orders.applied_offers
      const id = req.query?.id || req.body?.id;
      if (!id) return res.status(400).json({ error: 'Offer id is required.' });
      const { error } = await db.from('product_offers').delete().eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ success: true });
    } catch (err) {
      return res.status(err?.statusCode || 500).json({ error: err?.message || 'Admin offer request failed.' });
    }
  };
}

