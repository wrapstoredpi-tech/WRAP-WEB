/**
 * src/config/customCase.js
 * ────────────────────────
 * Settings for the "Build your own case" page (/customise).
 *
 * Until the CUSTOM-CASE product row exists (active, online visible, approved) the
 * page shows "Price coming soon" and ordering stays off.
 */
// Price, MRP and stock come from this product row (products.product_id), so the
// owner can change the price from admin/POS. It is hidden from the catalogue.
export const CUSTOM_CASE_PRODUCT_CODE = 'CUSTOM-CASE';

export const customCase = {
  maxUploadMb: 15,
  acceptedTypes: ['image/jpeg', 'image/png'],
  // Below this many pixels on the short side we warn that the print may look soft.
  minRecommendedPx: 1000,
  printDays: '1 to 2 days',
  models: {
    iPhone: [
      'iPhone 17 Pro Max',
      'iPhone 17 Pro',
      'iPhone 17',
      'iPhone 16 Pro Max',
      'iPhone 16 Pro',
      'iPhone 16',
      'iPhone 15 Pro',
      'iPhone 15',
    ],
    // TODO owner: confirm which Samsung models can be printed
    Samsung: [
      'Samsung Galaxy S25 Ultra',
      'Samsung Galaxy S25+',
      'Samsung Galaxy S25',
      'Samsung Galaxy S24 Ultra',
      'Samsung Galaxy S24',
      'Samsung Galaxy S23 Ultra',
    ],
  },
};

/** Camera layout used to draw the cut-out on the preview. */
export function getCameraLayout(model = '') {
  const m = model.toLowerCase();
  if (m.includes('samsung')) return m.includes('ultra') ? 'samsung-ultra' : 'samsung';
  if (m.includes('pro')) return 'iphone-pro';
  return 'iphone-dual';
}

export default customCase;
