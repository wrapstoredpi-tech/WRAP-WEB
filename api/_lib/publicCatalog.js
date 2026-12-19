/**
 * api/_lib/publicCatalog.js
 * Read-only access to the public storefront catalogue for SEO endpoints
 * (sitemap, product link previews). Uses the public anon key only: the
 * catalogue tables are public-read, so no service role is needed here.
 */

const PRODUCT_FIELDS =
  'id,name,description,meta_description,selling_price,discount_percentage,current_stock,available_stock,stock_status,updated_at,created_at';

function config() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  return url && key ? { url, key } : null;
}

export function siteOrigin(req) {
  const fromEnv = (process.env.SITE_URL || '').replace(/\/+$/, '');
  if (fromEnv) return fromEnv;
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'localhost';
  const proto = req?.headers?.['x-forwarded-proto'] || 'https';
  return `${proto}://${host}`;
}

async function rest(path, { fetchImpl = fetch } = {}) {
  const cfg = config();
  if (!cfg) throw new Error('Catalogue not configured');
  const res = await fetchImpl(`${cfg.url}/rest/v1/${path}`, {
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
  });
  if (!res.ok) throw new Error(`Catalogue request failed (${res.status})`);
  return res.json();
}

const VISIBLE = 'online_visible=eq.true&is_active=eq.true&approval_status=neq.REJECTED';

export async function listVisibleProducts(opts) {
  return rest(
    `products_with_availability?select=id,updated_at,created_at&${VISIBLE}&order=created_at.desc&limit=5000`,
    opts
  );
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getVisibleProduct(id, opts) {
  if (!UUID_REGEX.test(String(id || ''))) return null;
  const rows = await rest(
    `products_with_availability?select=${PRODUCT_FIELDS}&id=eq.${id}&${VISIBLE}&limit=1`,
    opts
  );
  const product = Array.isArray(rows) ? rows[0] : null;
  if (!product) return null;
  const images = await rest(
    `product_images?select=public_url,is_primary,sort_order&product_id=eq.${id}&order=sort_order.asc`,
    opts
  ).catch(() => []);
  const sorted = (Array.isArray(images) ? images : [])
    .slice()
    .sort((a, b) => Number(Boolean(b.is_primary)) - Number(Boolean(a.is_primary)));
  return { ...product, images: sorted.map((i) => i.public_url).filter(Boolean) };
}
