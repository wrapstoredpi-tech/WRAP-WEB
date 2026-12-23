/**
 * src/config/deal.js
 * ──────────────────
 * Deal of the Day configuration.
 *
 * All customer-facing copy comes directly from here.
 * - productId: Set to a product UUID to pin a specific deal (must be eligible: online_visible, is_active, approval_status != 'REJECTED', available_stock > 0, percent_off >= 5)
 */

export const deal = {
  heading: 'Deal of the day',
  productId: null, // Pin a specific product ID if desired
  liftText: 'Lift the shutter',
  buttonText: 'Shop now',
};

export default deal;
