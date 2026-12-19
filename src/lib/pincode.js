/**
 * src/lib/pincode.js
 * Works out the delivery region of an Indian PIN code from its first digits,
 * so the product page can show the shipping fee and a delivery date before checkout.
 * Only the region matters for us (fee + courier + delivery time), so ranges that
 * straddle two states are grouped under one label.
 */
import { getShippingFee, getCourierPartner, policies } from '../config/policies.js';

// [first 3 digits from, to, region label, state used for fee/time]
const RANGES = [
  [110, 110, 'Delhi', 'Delhi'],
  [120, 136, 'Haryana', 'Haryana'],
  [140, 159, 'Punjab', 'Punjab'],
  [160, 160, 'Chandigarh', 'Chandigarh'],
  [171, 177, 'Himachal Pradesh', 'Himachal Pradesh'],
  [180, 193, 'Jammu and Kashmir', 'Jammu and Kashmir'],
  [194, 194, 'Ladakh', 'Ladakh'],
  [201, 285, 'Uttar Pradesh / Uttarakhand', 'Uttar Pradesh'],
  [301, 345, 'Rajasthan', 'Rajasthan'],
  [360, 396, 'Gujarat', 'Gujarat'],
  [403, 403, 'Goa', 'Goa'],
  [400, 445, 'Maharashtra', 'Maharashtra'],
  [450, 488, 'Madhya Pradesh', 'Madhya Pradesh'],
  [490, 497, 'Chhattisgarh', 'Chhattisgarh'],
  [500, 535, 'Telangana / Andhra Pradesh', 'Telangana'],
  [560, 591, 'Karnataka', 'Karnataka'],
  [605, 605, 'Tamil Nadu / Puducherry', 'Tamil Nadu'],
  [609, 609, 'Tamil Nadu / Puducherry', 'Tamil Nadu'],
  [600, 643, 'Tamil Nadu', 'Tamil Nadu'],
  [670, 695, 'Kerala', 'Kerala'],
  [737, 737, 'Sikkim', 'Sikkim'],
  [744, 744, 'Andaman and Nicobar Islands', 'Andaman and Nicobar Islands'],
  [700, 743, 'West Bengal', 'West Bengal'],
  [751, 770, 'Odisha', 'Odisha'],
  [781, 788, 'Assam', 'Assam'],
  [790, 792, 'Arunachal Pradesh', 'Arunachal Pradesh'],
  [793, 794, 'Meghalaya', 'Meghalaya'],
  [795, 795, 'Manipur', 'Manipur'],
  [796, 796, 'Mizoram', 'Mizoram'],
  [797, 798, 'Nagaland', 'Nagaland'],
  [799, 799, 'Tripura', 'Tripura'],
  [800, 855, 'Bihar / Jharkhand', 'Bihar'],
];

export function isValidPincode(value) {
  return /^[1-8]\d{5}$/.test(String(value || '').trim());
}

export function regionForPincode(value) {
  if (!isValidPincode(value)) return null;
  const prefix = parseInt(String(value).trim().slice(0, 3), 10);
  const hit = RANGES.find(([from, to]) => prefix >= from && prefix <= to);
  if (!hit) return { label: null, state: null };
  return { label: hit[2], state: hit[3] };
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

const fmt = (d) =>
  d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Returns { label, fee, courier, isHomeState, dateText } or null for an invalid PIN.
 * Dates follow policies.delivery (counted from today, the order day).
 */
export function deliveryQuote(pincode, today = new Date()) {
  const region = regionForPincode(pincode);
  if (!region) return null;
  const state = region.state || 'Other';
  const isHomeState = state === policies.delivery.homeState;
  const { minDays, maxDays } = isHomeState ? policies.delivery.tn : policies.delivery.other;
  const latest = addDays(today, maxDays);
  const dateText = minDays
    ? `${fmt(addDays(today, minDays))} – ${fmt(latest)}`
    : `by ${fmt(latest)}`;
  return {
    label: region.label,
    fee: getShippingFee(state),
    courier: getCourierPartner(state),
    isHomeState,
    dateText,
  };
}
