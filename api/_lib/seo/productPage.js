/**
 * Product pages for crawlers and link-preview bots (Google, WhatsApp, Facebook...).
 * vercel.json sends only bot user agents here; shoppers get the normal app.
 * Returns the app's index.html with the product's title, description, image,
 * canonical URL and Product structured data filled in, so search results and
 * shared links show the real product. Any failure falls back to the plain page.
 */
import fs from 'fs';
import path from 'path';
import { getVisibleProduct, siteOrigin } from '../publicCatalog.js';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

let cachedShell = null;

async function loadShell(origin, fetchImpl = fetch) {
  if (cachedShell) return cachedShell;
  for (const p of [path.join(process.cwd(), 'dist', 'index.html'), path.join(process.cwd(), 'index.html')]) {
    try {
      const html = fs.readFileSync(p, 'utf-8');
      // Only the built shell has the hashed /assets/ bundle; the source index.html would not run
      if (html.includes('/assets/')) {
        cachedShell = html;
        return html;
      }
    } catch {
      // try next
    }
  }
  const res = await fetchImpl(`${origin}/index.html`);
  if (!res.ok) throw new Error(`shell fetch failed (${res.status})`);
  cachedShell = await res.text();
  return cachedShell;
}

export function productJsonLd(product, url) {
  const price = Number(product.selling_price || 0);
  const inStock =
    product.stock_status !== 'OUT_OF_STOCK' && Number(product.current_stock ?? 1) > 0;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description || undefined,
    image: product.images?.length ? product.images.slice(0, 5) : undefined,
    sku: product.id,
    brand: { '@type': 'Brand', name: 'WrapStore' },
    url,
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'INR',
      price: price.toFixed(2),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: 'WrapStore' },
    },
  };
}

export function injectProductMeta(shell, product, url) {
  const title = `${product.name} | WrapStore`;
  const ownText = String(product.meta_description || product.description || '').trim();
  const description =
    ownText.length >= 20
      ? ownText.slice(0, 300)
      : `${product.name} for ₹${Number(product.selling_price || 0)} at WrapStore, Dharmapuri. Pay securely online, delivered across India.`;
  const image = product.images?.[0] || '';
  const ld = JSON.stringify(productJsonLd(product, url)).replace(/</g, '\\u003c');

  const tags = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:site_name" content="WrapStore" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    `<meta property="product:price:amount" content="${esc(Number(product.selling_price || 0))}" />`,
    `<meta property="product:price:currency" content="INR" />`,
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    `<script type="application/ld+json">${ld}</script>`,
  ]
    .filter(Boolean)
    .join('\n    ');

  let html = shell
    // Drop the site-wide defaults that the product values replace
    .replace(/\s*<meta (property="og:[^"]+"|name="twitter:[^"]+")[^>]*>/g, '')
    .replace(/\s*<link rel="canonical"[^>]*>/g, '');
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(
    /<meta name="description"[^>]*>/,
    `<meta name="description" content="${esc(description)}" />`
  );
  return html.replace('</head>', `    ${tags}\n  </head>`);
}

export function createProductPageHandler({ getProduct = getVisibleProduct, fetchImpl = fetch } = {}) {
  return async function handler(req, res) {
    const origin = siteOrigin(req);
    const id = String(req.query?.id || '').trim();
    const url = `${origin}/product/${encodeURIComponent(id)}`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    let shell;
    try {
      shell = await loadShell(origin, fetchImpl);
    } catch (err) {
      console.warn('[seo/product] no shell:', err.message);
      res.setHeader('Cache-Control', 'no-store');
      return res
        .status(200)
        .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>WrapStore</title></head><body><a href="${esc(url)}">WrapStore</a></body></html>`);
    }

    try {
      const product = await getProduct(id);
      if (!product) {
        // Unknown id or a combo: serve the plain app page, as shoppers get
        res.setHeader('Cache-Control', 'public, s-maxage=300');
        return res.status(200).send(shell);
      }
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      return res.status(200).send(injectProductMeta(shell, product, url));
    } catch (err) {
      console.warn('[seo/product] fallback to plain page:', err.message);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).send(shell);
    }
  };
}

