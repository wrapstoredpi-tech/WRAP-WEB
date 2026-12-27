/**
 * Launch sale ("any 3 for ₹999"): helpers shared by the storefront page, the
 * header search and the admin tab. Pure functions, no React, no Supabase.
 *
 * The price rule is a normal `bundle_price` row in product_offers, so the cart,
 * checkout and the server all price it with shared/offerEngine.js. These helpers
 * only build the page (cards, stock, sets) and check the admin form.
 */

export const SALE_PATH = '/launch-sale';
export const SALE_DEFAULTS = Object.freeze({
  title: 'WrapStore launch sale',
  searchWord: '2027',
  qty: 3,
  price: 999,
});

const lower = (v) => String(v ?? '').trim().toLowerCase();

export function normaliseSaleWord(word) {
  return lower(word).replace(/\s+/g, ' ');
}

/** True only when the whole search is the sale word ("2027", " 2027 ", "2027" in any case). */
export function isSaleWord(query, word) {
  const w = normaliseSaleWord(word);
  return Boolean(w) && normaliseSaleWord(query) === w;
}

/** Phone models a product is made for, without "Universal" and blanks. */
export function realModels(product) {
  const list = Array.isArray(product?.compatible_models) ? product.compatible_models : [];
  const out = [];
  for (const m of list) {
    const name = String(m ?? '').trim();
    if (!name || name.toLowerCase() === 'universal' || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

export function isPhoneCase(product) {
  const cat = lower(product?.category);
  const cats = Array.isArray(product?.categories) ? product.categories.map(lower) : [];
  return (cat === 'mobile cases' || cats.includes('mobile cases')) && realModels(product).length > 0;
}

export function isSaleProductShown(product) {
  if (!product || !product.id) return false;
  if (product.is_combo || product.is_custom_case) return false;
  if (product.is_active === false || product.online_visible === false) return false;
  return true;
}

export function availableStock(product) {
  return Math.max(0, Number(product?.available_stock ?? product?.current_stock ?? 0) || 0);
}

/**
 * Cards for the sale page. A case gets one card per phone it fits, an accessory
 * gets one card (with a phone choice when it is made for certain phones).
 * Cases are dealt round-robin across products so one design does not fill a row,
 * one accessory follows every `accessoryEvery` cases, and sold-out cards go last.
 */
export function buildSaleCards(products, productIds, { accessoryEvery = 5 } = {}) {
  const wanted = new Set((productIds || []).map(String));
  const picked = (products || []).filter((p) => isSaleProductShown(p) && wanted.has(String(p.id)));

  const card = (product, model, kind) => ({
    key: model ? `${product.id}|${model}` : String(product.id),
    product,
    model,
    kind,
    models: kind === 'accessory' ? realModels(product) : model ? [model] : [],
    soldOut: availableStock(product) <= 0 || product.stock_status === 'OUT_OF_STOCK',
  });

  const deal = (list) => {
    const queues = list.map((p) => realModels(p).map((m) => card(p, m, 'case')));
    const out = [];
    for (let i = 0; queues.some((q) => i < q.length); i += 1) {
      for (const q of queues) if (i < q.length) out.push(q[i]);
    }
    return out;
  };

  const caseProducts = picked.filter(isPhoneCase);
  const accessories = picked.filter((p) => !isPhoneCase(p)).map((p) => card(p, null, 'accessory'));
  const cases = deal(caseProducts);

  const mix = (caseCards, accCards) => {
    const out = [];
    let a = 0;
    caseCards.forEach((c, i) => {
      out.push(c);
      if ((i + 1) % accessoryEvery === 0 && a < accCards.length) out.push(accCards[a++]);
    });
    while (a < accCards.length) out.push(accCards[a++]);
    return out;
  };

  const inStock = mix(cases.filter((c) => !c.soldOut), accessories.filter((c) => !c.soldOut));
  const soldOut = mix(cases.filter((c) => c.soldOut), accessories.filter((c) => c.soldOut));
  return [...inStock, ...soldOut];
}

/** Phones that have at least one case card, sorted with `sortFn` when given. */
export function salePhones(cards, sortFn) {
  const set = new Set();
  for (const c of cards) if (c.kind === 'case' && c.model) set.add(c.model);
  const list = [...set];
  return typeof sortFn === 'function' ? sortFn(list) : list.sort();
}

/** chip: 'all' | 'accessories' | a phone model. */
export function filterSaleCards(cards, chip) {
  if (!chip || chip === 'all') return cards;
  if (chip === 'accessories') return cards.filter((c) => c.kind === 'accessory');
  return cards.filter((c) => (c.kind === 'case' ? c.model === chip : c.models.includes(chip)));
}

/** Units of a product in the bag, across every phone and colour line. */
export function unitsInBag(cartItems, productId) {
  let n = 0;
  for (const i of cartItems || []) {
    if (i && String(i.productId) === String(productId) && !i.custom_image_path) n += Number(i.quantity) || 0;
  }
  return n;
}

const lineModel = (i) => {
  const m = String(i?.selected_model ?? '').trim();
  return m && m.toLowerCase() !== 'universal' ? m : '';
};

/** Bag lines for one card: same product, and the same phone when the card has one. */
export function linesForCard(cartItems, productId, model) {
  return (cartItems || []).filter(
    (i) => i && String(i.productId) === String(productId) && !i.custom_image_path && (!model || lineModel(i) === model)
  );
}

/** Stock still free for this shopper: stock (plus their own checkout hold) minus what is in the bag. */
export function stockLeft(product, cartItems, ownHeld = 0) {
  return Math.max(0, availableStock(product) + (Number(ownHeld) || 0) - unitsInBag(cartItems, product?.id));
}

export function stockLabel(left, inBag, { lowAt = 3 } = {}) {
  if (left <= 0 && inBag > 0) return { text: 'All in your bag', tone: 'muted' };
  if (left <= 0) return { text: 'Sold out', tone: 'muted' };
  if (left <= lowAt) return { text: `Only ${left} left`, tone: 'low' };
  return { text: `${left} in stock`, tone: 'ok' };
}

/**
 * Where the shopper is with the sets: `units` is the list of sale units in the bag.
 * The tray shows the set being filled, or the last full set once it is complete.
 */
export function saleProgress(units, size) {
  const k = Math.max(1, Number(size) || 1);
  const list = Array.isArray(units) ? units : [];
  const n = list.length;
  const start = n === 0 ? 0 : Math.floor((n - 1) / k) * k;
  const tray = list.slice(start, start + k);
  const filling = n % k;
  return {
    count: n,
    sets: Math.floor(n / k),
    tray,
    needed: n === 0 ? k : filling === 0 ? 0 : k - filling,
    complete: n > 0 && filling === 0,
  };
}

/** Admin form check. Returns { field: message }; empty when the form can be saved. */
export function validateSaleForm(form) {
  const errors = {};
  const title = String(form?.title ?? '').trim();
  if (title.length < 2 || title.length > 60) errors.title = 'Give the sale a name (2 to 60 characters).';
  if (!/^\S{2,20}$/.test(String(form?.searchWord ?? '').trim())) {
    errors.searchWord = 'One word, 2 to 20 characters, no spaces.';
  }
  const qty = Number(form?.qty);
  if (!Number.isInteger(qty) || qty < 2 || qty > 10) errors.qty = 'Set size must be 2 to 10.';
  const price = Number(form?.price);
  if (!Number.isFinite(price) || price <= 0) errors.price = 'Price must be more than 0.';
  const start = form?.startsAt ? new Date(form.startsAt) : null;
  const end = form?.endsAt ? new Date(form.endsAt) : null;
  if (start && Number.isNaN(start.getTime())) errors.startsAt = 'Invalid start date.';
  if (end && Number.isNaN(end.getTime())) errors.endsAt = 'Invalid end date.';
  if (start && end && !errors.startsAt && !errors.endsAt && end <= start) errors.endsAt = 'End must be after the start.';
  if (!Array.isArray(form?.productIds) || form.productIds.length === 0) errors.productIds = 'Tick at least one product.';
  return errors;
}

export const saleBadge = (qty, price) => `${qty} for ₹${Number(price).toLocaleString('en-IN')}`;

/** The product_offers row the sale saves (POST/PATCH /api/admin/coupons?kind=offers). */
export function saleOfferPayload(form) {
  const qty = Number(form.qty);
  const price = Number(form.price);
  return {
    name: String(form.title).trim().slice(0, 80),
    offer_type: 'bundle_price',
    bundle_qty: qty,
    bundle_price: price,
    applies_to: 'products',
    product_ids: [...new Set(form.productIds.map(String))],
    starts_at: form.startsAt || null,
    ends_at: form.endsAt || null,
    priority: 50,
    badge_text: saleBadge(qty, price),
    card_text: `Any ${qty} sale picks for ₹${Number(price).toLocaleString('en-IN')}`,
    allow_coupons: false,
    is_active: form.isEnabled === true,
  };
}
