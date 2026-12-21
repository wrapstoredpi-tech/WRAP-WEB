/**
 * shared/offerEngine.js
 * ─────────────────────
 * One pricing engine for product offers (Buy X Get Y, bundle price, quantity discount).
 * Used by the storefront (cart preview, badges) AND by the server at checkout, so the
 * price the customer sees is the price Razorpay charges. The server result always wins.
 *
 * Pure functions only: no network, no React, no Supabase.
 *
 * Rules
 *  - Offers never stack: every unit in the cart can be used by at most one offer.
 *  - When offers compete for the same units, the one that saves the customer the most is
 *    applied first (ties: higher priority, then older offer), then the rest is re-evaluated
 *    on what is left.
 *  - Buy X Get Y: eligible units are sorted by price (high → low) and grouped in sets of X+Y;
 *    in each full set the Y cheapest units are free.
 *  - Bundle: eligible units sorted high → low, every full set of N costs the bundle price.
 *    Extra units stay at full price.
 *  - Quantity discount: once the customer has at least N eligible units, % or ₹ off all of them.
 *  - Combo products are never part of an offer (they are already a bundle price).
 */

export const OFFER_TYPES = ['buy_x_get_y', 'bundle_price', 'qty_discount'];
export const OFFER_SCOPES = ['all', 'products', 'category', 'subcategory', 'collection'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function toTime(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Is this offer switched on and inside its date window at `now`? */
export function isOfferLive(offer, now = Date.now()) {
  if (!offer || offer.is_active !== true) return false;
  if (!OFFER_TYPES.includes(offer.offer_type)) return false;
  const start = toTime(offer.starts_at);
  const end = toTime(offer.ends_at);
  if (start !== null && now < start) return false;
  if (end !== null && now >= end) return false;
  return true;
}

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Does a product (or cart line) fall inside the offer's scope?
 * Accepts either a product row (id, category_id, subcategory_id, collection) or an engine
 * line (productId, categoryId, subcategoryId, collection).
 */
export function offerAppliesToProduct(offer, product) {
  if (!offer || !product) return false;
  if (product.is_combo || product.isCombo) return false;
  const id = String(product.productId ?? product.id ?? '');
  const categoryId = product.categoryId ?? product.category_id ?? null;
  const subcategoryId = product.subcategoryId ?? product.subcategory_id ?? null;
  const collection = product.collection ?? null;

  switch (offer.applies_to) {
    case 'all':
      return true;
    case 'products':
      return Array.isArray(offer.product_ids) && offer.product_ids.map(String).includes(id);
    case 'category':
      return Boolean(offer.category_id) && String(offer.category_id) === String(categoryId || '');
    case 'subcategory':
      return Boolean(offer.subcategory_id) && String(offer.subcategory_id) === String(subcategoryId || '');
    case 'collection':
      return Boolean(offer.collection) && norm(offer.collection) === norm(collection);
    default:
      return false;
  }
}

/** Size of one "set" for the offer (how many units it needs to fire once). */
export function offerSetSize(offer) {
  if (offer.offer_type === 'buy_x_get_y') return (Number(offer.buy_qty) || 0) + (Number(offer.get_qty) || 0);
  if (offer.offer_type === 'bundle_price') return Number(offer.bundle_qty) || 0;
  if (offer.offer_type === 'qty_discount') return Number(offer.min_qty) || 0;
  return 0;
}

function isOfferShapeValid(offer) {
  const t = offer.offer_type;
  if (t === 'buy_x_get_y') return Number(offer.buy_qty) >= 1 && Number(offer.get_qty) >= 1;
  if (t === 'bundle_price') return Number(offer.bundle_qty) >= 2 && Number(offer.bundle_price) > 0;
  if (t === 'qty_discount') {
    if (!(Number(offer.min_qty) >= 1) || !(Number(offer.discount_value) > 0)) return false;
    if (offer.discount_type === 'percentage') return Number(offer.discount_value) <= 100;
    return offer.discount_type === 'flat';
  }
  return false;
}

/**
 * Evaluate ONE offer on a pool of units. Does not mutate.
 * units: [{ uid, lineKey, price }]
 * Returns { discount, used: [{uid, lineKey, price, discount}] }.
 */
export function evaluateOffer(offer, units) {
  const empty = { discount: 0, used: [] };
  if (!units.length || !isOfferShapeValid(offer)) return empty;
  const sorted = [...units].sort((a, b) => b.price - a.price || String(a.uid).localeCompare(String(b.uid)));

  if (offer.offer_type === 'buy_x_get_y') {
    const buy = Number(offer.buy_qty);
    const get = Number(offer.get_qty);
    const size = buy + get;
    const sets = Math.floor(sorted.length / size);
    if (sets === 0) return empty;
    const used = [];
    let discount = 0;
    for (let s = 0; s < sets; s += 1) {
      const set = sorted.slice(s * size, (s + 1) * size);
      set.forEach((u, idx) => {
        const free = idx >= buy;
        const d = free ? u.price : 0;
        discount += d;
        used.push({ ...u, discount: d });
      });
    }
    return { discount: round2(discount), used };
  }

  if (offer.offer_type === 'bundle_price') {
    const size = Number(offer.bundle_qty);
    const price = Number(offer.bundle_price);
    const sets = Math.floor(sorted.length / size);
    const used = [];
    let discount = 0;
    for (let s = 0; s < sets; s += 1) {
      const set = sorted.slice(s * size, (s + 1) * size);
      const full = set.reduce((sum, u) => sum + u.price, 0);
      const setDiscount = full - price;
      // A bundle price above the normal price is never a deal: skip that set.
      if (setDiscount <= 0) continue;
      // Spread the set's saving over its units in proportion to price (whole paise).
      let left = round2(setDiscount);
      set.forEach((u, idx) => {
        const d = idx === set.length - 1 ? left : round2((setDiscount * u.price) / full);
        left = round2(left - d);
        used.push({ ...u, discount: d });
      });
      discount += setDiscount;
    }
    return { discount: round2(discount), used };
  }

  if (offer.offer_type === 'qty_discount') {
    const min = Number(offer.min_qty);
    if (sorted.length < min) return empty;
    const total = sorted.reduce((sum, u) => sum + u.price, 0);
    let discount;
    if (offer.discount_type === 'percentage') {
      discount = (total * Number(offer.discount_value)) / 100;
    } else {
      discount = Math.min(Number(offer.discount_value), total);
    }
    discount = round2(discount);
    if (discount <= 0) return empty;
    let left = discount;
    const used = sorted.map((u, idx) => {
      const d = idx === sorted.length - 1 ? left : round2((discount * u.price) / total);
      left = round2(left - d);
      return { ...u, discount: d };
    });
    return { discount, used };
  }

  return empty;
}

/** Short customer-facing description, used when the admin leaves card text empty. */
export function describeOffer(offer) {
  if (!offer) return '';
  if (offer.card_text) return offer.card_text;
  const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
  if (offer.offer_type === 'buy_x_get_y') return `Buy ${offer.buy_qty} Get ${offer.get_qty} free`;
  if (offer.offer_type === 'bundle_price') {
    const each = Math.round(Number(offer.bundle_price) / Number(offer.bundle_qty));
    return `Any ${offer.bundle_qty} for ${inr(offer.bundle_price)} (${inr(each)} each)`;
  }
  if (offer.offer_type === 'qty_discount') {
    const off = offer.discount_type === 'percentage' ? `${Number(offer.discount_value)}% off` : `${inr(offer.discount_value)} off`;
    return `Buy ${offer.min_qty}+ and get ${off}`;
  }
  return offer.name || '';
}

/** Short badge for product cards. */
export function offerBadge(offer) {
  if (!offer) return '';
  if (offer.badge_text) return offer.badge_text;
  if (offer.offer_type === 'buy_x_get_y') return `BUY ${offer.buy_qty} GET ${offer.get_qty}`;
  if (offer.offer_type === 'bundle_price') return `${offer.bundle_qty} FOR ₹${Number(offer.bundle_price).toLocaleString('en-IN')}`;
  if (offer.offer_type === 'qty_discount') {
    return offer.discount_type === 'percentage'
      ? `${Number(offer.discount_value)}% OFF ON ${offer.min_qty}+`
      : `₹${Number(offer.discount_value)} OFF ON ${offer.min_qty}+`;
  }
  return 'OFFER';
}

function compareOffers(a, b) {
  return (
    (Number(b.priority) || 0) - (Number(a.priority) || 0) ||
    (toTime(a.created_at) || 0) - (toTime(b.created_at) || 0) ||
    String(a.id).localeCompare(String(b.id))
  );
}

/** Live offers that cover a product, best first by priority. Used for badges. */
export function offersForProduct(offers, product, now = Date.now()) {
  return (offers || [])
    .filter((o) => isOfferLive(o, now) && offerAppliesToProduct(o, product))
    .sort(compareOffers);
}

/**
 * Price a cart.
 *
 * lines: [{ key, productId, categoryId, subcategoryId, collection, unitPrice, quantity, isCombo }]
 * offers: rows from public.product_offers
 *
 * Returns {
 *   subtotal, discount, total,
 *   applied: [{ offerId, name, offerType, badge, description, discount, units, allowCoupons }],
 *   lineDiscounts: { [key]: amount },
 *   allowCoupons: boolean,            // false if any applied offer blocks coupons
 *   blockingOffer: { id, name } | null,
 *   nudges: [{ offerId, name, needed, message }]  // "Add 1 more to unlock …"
 * }
 */
export function applyOffers(lines = [], offers = [], { now = Date.now() } = {}) {
  const cleanLines = (lines || [])
    .map((l) => ({
      ...l,
      key: String(l.key),
      unitPrice: Math.max(0, Number(l.unitPrice) || 0),
      quantity: Math.max(0, Math.floor(Number(l.quantity) || 0)),
    }))
    .filter((l) => l.quantity > 0);

  const subtotal = round2(cleanLines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
  const live = (offers || []).filter((o) => isOfferLive(o, now) && isOfferShapeValid(o)).sort(compareOffers);

  // Expand lines into single units so offers can mix models and products.
  let pool = [];
  for (const l of cleanLines) {
    if (l.isCombo || l.unitPrice <= 0) continue;
    for (let i = 0; i < l.quantity; i += 1) {
      pool.push({ uid: `${l.key}#${i}`, lineKey: l.key, price: l.unitPrice, line: l });
    }
  }

  const applied = [];
  const lineDiscounts = {};
  let remainingOffers = [...live];

  // Greedy: apply the offer that saves the most on the units still free, repeat.
  for (;;) {
    let best = null;
    for (const offer of remainingOffers) {
      const eligible = pool.filter((u) => offerAppliesToProduct(offer, u.line));
      const res = evaluateOffer(offer, eligible);
      if (res.discount <= 0) continue;
      if (!best || res.discount > best.res.discount) best = { offer, res };
    }
    if (!best) break;

    const { offer, res } = best;
    const usedIds = new Set(res.used.map((u) => u.uid));
    pool = pool.filter((u) => !usedIds.has(u.uid));
    for (const u of res.used) {
      if (u.discount <= 0) continue;
      lineDiscounts[u.lineKey] = round2((lineDiscounts[u.lineKey] || 0) + u.discount);
    }
    applied.push({
      offerId: offer.id,
      name: offer.name,
      offerType: offer.offer_type,
      badge: offerBadge(offer),
      description: describeOffer(offer),
      discount: res.discount,
      units: res.used.length,
      allowCoupons: offer.allow_coupons === true,
    });
    remainingOffers = remainingOffers.filter((o) => o !== offer);
  }

  // Nudges: how many more eligible units would unlock (another set of) each offer.
  // Count only units this offer could really use: the ones it already took plus the
  // ones no other offer took, so we never promise a deal the cart would not get.
  const nudges = [];
  const unitsUsedBy = new Map(applied.map((a) => [a.offerId, a.units]));
  for (const offer of live) {
    const size = offerSetSize(offer);
    if (size < 1) continue;
    const eligibleInCart =
      (unitsUsedBy.get(offer.id) || 0) + pool.filter((u) => offerAppliesToProduct(offer, u.line)).length;
    if (eligibleInCart === 0) continue;
    let needed;
    if (offer.offer_type === 'qty_discount') {
      needed = eligibleInCart >= size ? 0 : size - eligibleInCart;
    } else {
      const rem = eligibleInCart % size;
      needed = rem === 0 ? 0 : size - rem;
    }
    if (needed <= 0) continue;
    const desc = describeOffer(offer);
    nudges.push({
      offerId: offer.id,
      name: offer.name,
      needed,
      message: `Add ${needed} more to unlock ${desc}`,
    });
  }
  nudges.sort((a, b) => a.needed - b.needed);

  const discount = round2(applied.reduce((s, a) => s + a.discount, 0));
  const blocker = applied.find((a) => !a.allowCoupons) || null;

  return {
    subtotal,
    discount,
    total: round2(subtotal - discount),
    applied,
    lineDiscounts,
    allowCoupons: !blocker,
    blockingOffer: blocker ? { id: blocker.offerId, name: blocker.name } : null,
    nudges,
  };
}

/**
 * Validate and clean an admin-submitted offer. Throws { statusCode: 400 } on bad input.
 */
export function sanitizeOfferPayload(body = {}) {
  const fail = (msg) => {
    throw Object.assign(new Error(msg), { statusCode: 400 });
  };
  const name = String(body.name || '').trim();
  if (name.length < 2 || name.length > 80) fail('Offer name must be 2 to 80 characters.');

  const offerType = String(body.offer_type || '').trim();
  if (!OFFER_TYPES.includes(offerType)) fail('Choose an offer type.');

  const int = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
  const out = {
    name,
    offer_type: offerType,
    buy_qty: null,
    get_qty: null,
    bundle_qty: null,
    bundle_price: null,
    min_qty: null,
    discount_type: null,
    discount_value: null,
  };

  if (offerType === 'buy_x_get_y') {
    const buy = int(body.buy_qty);
    const get = int(body.get_qty);
    if (!Number.isInteger(buy) || buy < 1 || buy > 20) fail('Buy quantity must be a whole number from 1 to 20.');
    if (!Number.isInteger(get) || get < 1 || get > 20) fail('Free quantity must be a whole number from 1 to 20.');
    out.buy_qty = buy;
    out.get_qty = get;
  } else if (offerType === 'bundle_price') {
    const qty = int(body.bundle_qty);
    const price = Number(body.bundle_price);
    if (!Number.isInteger(qty) || qty < 2 || qty > 20) fail('Bundle size must be a whole number from 2 to 20.');
    if (!Number.isFinite(price) || price <= 0) fail('Bundle price must be more than 0.');
    out.bundle_qty = qty;
    out.bundle_price = round2(price);
  } else {
    const min = int(body.min_qty);
    const dType = body.discount_type === 'flat' ? 'flat' : body.discount_type === 'percentage' ? 'percentage' : null;
    const val = Number(body.discount_value);
    if (!Number.isInteger(min) || min < 1 || min > 50) fail('Minimum quantity must be a whole number from 1 to 50.');
    if (!dType) fail('Choose % off or ₹ off.');
    if (!Number.isFinite(val) || val <= 0) fail('Discount must be more than 0.');
    if (dType === 'percentage' && val > 90) fail('Percentage discount cannot be more than 90%.');
    out.min_qty = min;
    out.discount_type = dType;
    out.discount_value = round2(val);
  }

  const appliesTo = String(body.applies_to || 'all');
  if (!OFFER_SCOPES.includes(appliesTo)) fail('Choose what the offer applies to.');
  out.applies_to = appliesTo;
  out.product_ids = [];
  out.category_id = null;
  out.subcategory_id = null;
  out.collection = null;
  if (appliesTo === 'products') {
    const ids = Array.isArray(body.product_ids)
      ? [...new Set(body.product_ids.map((id) => String(id).trim()).filter(Boolean))]
      : [];
    if (ids.length === 0) fail('Pick at least one product.');
    out.product_ids = ids;
  } else if (appliesTo === 'category') {
    if (!body.category_id) fail('Pick a category.');
    out.category_id = String(body.category_id);
  } else if (appliesTo === 'subcategory') {
    if (!body.subcategory_id) fail('Pick a subcategory.');
    out.subcategory_id = String(body.subcategory_id);
  } else if (appliesTo === 'collection') {
    const c = String(body.collection || '').trim();
    if (!c) fail('Pick a collection.');
    out.collection = c;
  }

  const parseDate = (v, label) => {
    if (!v) return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) fail(`Invalid ${label}.`);
    return d.toISOString();
  };
  out.starts_at = parseDate(body.starts_at, 'start date');
  out.ends_at = parseDate(body.ends_at, 'end date');
  if (out.starts_at && out.ends_at && new Date(out.ends_at) <= new Date(out.starts_at)) {
    fail('End date must be after the start date.');
  }

  const priority = body.priority === '' || body.priority === undefined || body.priority === null ? 0 : Number(body.priority);
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) fail('Priority must be a whole number from 0 to 100.');
  out.priority = priority;

  out.badge_text = String(body.badge_text || '').trim().slice(0, 24) || null;
  out.card_text = String(body.card_text || '').trim().slice(0, 80) || null;
  out.allow_coupons = body.allow_coupons === true;
  out.is_active = body.is_active !== false;
  return out;
}
