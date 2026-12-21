/**
 * Sample offers for LOCAL preview only (npm run dev with VITE_DEMO_OFFERS=1).
 * Used when the product_offers table is not on the database yet. Never used in
 * production builds: OffersContext only reads this when import.meta.env.DEV is true.
 */
export const DEMO_OFFERS = [
  {
    id: 'demo-ay-b1g1', name: 'Anti-Yellow Buy 1 Get 1', offer_type: 'buy_x_get_y', buy_qty: 1, get_qty: 1,
    applies_to: 'collection', product_ids: [], collection: 'Anti - Yellow',
    allow_coupons: false, priority: 10, is_active: true, created_at: '2026-12-21T00:00:00Z',
  },
  {
    id: 'demo-3-for-999', name: 'Any 3 cases for ₹999', offer_type: 'bundle_price', bundle_qty: 3, bundle_price: 999,
    applies_to: 'category', product_ids: [], category_id: '2703ece0-9f83-4e71-88e7-28120de7f055',
    allow_coupons: false, priority: 5, is_active: true, created_at: '2026-12-21T00:00:00Z',
  },
];
