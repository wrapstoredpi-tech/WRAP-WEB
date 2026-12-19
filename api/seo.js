/**
 * One function for the SEO endpoints (kept as a single function to stay
 * within the Vercel function count). vercel.json rewrites:
 *   /robots.txt          -> /api/seo?type=robots
 *   /sitemap.xml         -> /api/seo?type=sitemap
 *   /product/:id (bots)  -> /api/seo?type=product&id=:id
 */
import { robotsHandler } from './_lib/seo/robots.js';
import { createSitemapHandler } from './_lib/seo/sitemap.js';
import { createProductPageHandler } from './_lib/seo/productPage.js';

const sitemap = createSitemapHandler();
const productPage = createProductPageHandler();

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).send('Method not allowed');
  }
  const type = String(req.query?.type || '');
  if (type === 'robots') return robotsHandler(req, res);
  if (type === 'sitemap') return sitemap(req, res);
  if (type === 'product') return productPage(req, res);
  return res.status(404).send('Not found');
}
