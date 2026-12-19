import { listVisibleProducts, siteOrigin } from '../publicCatalog.js';

// Public storefront pages worth indexing. Account, cart, checkout and admin are left out.
export const STATIC_PATHS = [
  '/',
  '/cases',
  '/accessories',
  '/customise',
  '/about',
  '/contact',
  '/track-order',
  '/shipping-policy',
  '/returns-and-refunds',
  '/privacy-policy',
  '/terms-and-conditions',
];

const xmlEscape = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildSitemap(origin, products = []) {
  const urls = [
    ...STATIC_PATHS.map((p) => ({ loc: `${origin}${p}` })),
    ...products.map((p) => ({
      loc: `${origin}/product/${p.id}`,
      lastmod: (p.updated_at || p.created_at || '').slice(0, 10) || null,
    })),
  ];
  const body = urls
    .map(
      (u) =>
        `  <url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function createSitemapHandler({ list = listVisibleProducts } = {}) {
  return async function handler(req, res) {
    let products = [];
    try {
      products = await list();
    } catch (err) {
      // Still serve the static pages if the catalogue can't be read
      console.warn('[sitemap] catalogue unavailable:', err.message);
    }
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    return res.status(200).send(buildSitemap(siteOrigin(req), products));
  };
}

