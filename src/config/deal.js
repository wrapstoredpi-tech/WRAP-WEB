/**
 * src/config/deal.js
 * ──────────────────
 * Deal of the Day configuration.
 *
 * All customer-facing copy comes directly from here.
 * - productId: Set to a product UUID to pin a specific deal (must be eligible: online_visible, is_active, approval_status != 'REJECTED', available_stock > 0, percent_off >= 5)
 * - image: Optional cut-out to show in the glass case instead of the product's own (default null)
 */

export const deal = {
  heading: 'Deal of the day',
  productId: null, // Pin a specific product ID if desired
  image: null, // e.g. '/deal/my-cutout.webp'
  headline: 'It’s a steal.',
  buttonText: 'Shop now',
  // Hand-finished cut-outs shipped with the site, by dealCutoutKey (src/lib/dealCutout.js).
  // Every other deal uses the cut-out made when it is pinned in admin.
  cutouts: {
    '5add135e-91d0-48f2-8384-82b6b4159029-1795500281763-u37vfd1yx8a': '/deal/elecom-hybrid-iphone-duo.webp',
  },
};

export default deal;
