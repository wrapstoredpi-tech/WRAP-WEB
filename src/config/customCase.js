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
      'iPhone 18 Pro Max',
      'iPhone 18 Pro',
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

/**
 * Camera layout used to draw the cut-out on the preview, matching each model's real back:
 *  iphone-17-pro  full-width camera plateau, 3 lenses in a triangle (17 Pro / 18 Pro, and Pro Max)
 *  iphone-pro     square bump, 3 lenses in a triangle (15 Pro, 16 Pro / Pro Max)
 *  iphone-pill    square bump, 2 lenses stacked in a vertical pill (16)
 *  iphone-17      black-framed glass case, lenses in a black pill, flash beside it (17)
 *  iphone-dual    square bump, 2 lenses on a diagonal (15 and older)
 *  samsung-ultra  3 large lenses in a column + periscope, flash and laser AF beside them
 *  samsung        3 lenses in a column + flash
 */
export function getCameraLayout(model = '') {
  const m = model.toLowerCase();
  if (m.includes('samsung') || m.includes('galaxy')) return m.includes('ultra') ? 'samsung-ultra' : 'samsung';
  if (/iphone 1[78] pro/.test(m)) return 'iphone-17-pro'; // 18 Pro keeps the 17 Pro plateau
  if (m.includes('pro')) return 'iphone-pro';
  if (/iphone 17\b/.test(m)) return 'iphone-17';
  if (/iphone 16\b/.test(m)) return 'iphone-pill';
  return 'iphone-dual';
}

export default customCase;

/** Brand names as customers know them (the config groups iPhones under "iPhone"). */
export const BRAND_LABELS = { iPhone: 'Apple', Samsung: 'Samsung' };

/** "iPhone 17 Pro Max" → "iphone-17-pro-max", "Samsung Galaxy S25+" → "samsung-galaxy-s25-plus" */
export function modelSlug(model = '') {
  return model
    .toLowerCase()
    .replace(/\+/g, '-plus')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Finds { brand, model } for a URL slug, or null if we don't print that model. */
export function findModelBySlug(slug = '') {
  for (const [brand, models] of Object.entries(customCase.models)) {
    const model = models.find((m) => modelSlug(m) === slug);
    if (model) return { brand, model };
  }
  return null;
}
