/**
 * Pure helpers for the "Most Wanted" line-up: which picks to show, how tall each
 * case stands on the height chart, and the background removal for product photos.
 * No network, React or DOM here, so they can be unit tested.
 */

export const MAX_PICKS = 40;
export const LINEUP_SIZE = 6;

/** Clean up the stored items: valid ids only, no duplicates, order kept. */
export function normaliseItems(items) {
  const seen = new Set();
  return (Array.isArray(items) ? items : [])
    .filter((it) => {
      const id = it && it.product_id;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, MAX_PICKS)
    .map((it) => ({
      product_id: it.product_id,
      photo_url: it.photo_url || null,
      cutout_url: it.cutout_url || null,
    }));
}

/**
 * Join picks to the live catalogue. Hidden or deleted products drop out, and a
 * cut-out is ignored once the product's main photo has changed.
 */
export function resolvePicks(items, products) {
  const byId = new Map((products || []).map((p) => [p.id, p]));
  return normaliseItems(items)
    .filter((it) => byId.has(it.product_id))
    .map((it) => {
      const product = byId.get(it.product_id);
      return {
        product,
        cutoutUrl: it.cutout_url && it.photo_url === product.image_url ? it.cutout_url : null,
      };
    });
}

export function isSoldOut(product) {
  return product.stock_status === 'OUT_OF_STOCK' || (product.available_stock ?? product.current_stock ?? 0) <= 0;
}

/** Approximate height in cm on the wall chart, from the largest phone the case fits. */
export function standHeightCm(product) {
  const isPhoneCase =
    /case/i.test(product.category || '') && !/air\s?pods?|watch/i.test(`${product.name} ${product.subcategory || ''}`);
  if (!isPhoneCase) return 11;
  const models = (product.compatible_models || []).join(' | ');
  if (/pro max|ultra|plus/i.test(models)) return 16.9;
  if (/fold|flip|duo/i.test(models)) return 15.6;
  if (/mini/i.test(models) && !/pro/i.test(models)) return 13.8;
  return 15.6;
}

// ── Background removal ──────────────────────────────────────────────────────

/** Grow (or shrink, with grow = false) a 0/1 mask by r pixels, separable box. */
function morph(mask, w, h, r, grow) {
  const pass = (src, len, count, step, stride) => {
    const out = new Uint8Array(src.length);
    for (let c = 0; c < count; c++) {
      const base = c * stride;
      let sum = 0;
      for (let i = 0; i < Math.min(r, len); i++) sum += src[base + i * step];
      for (let i = 0; i < len; i++) {
        if (i + r < len) sum += src[base + (i + r) * step];
        if (i - r - 1 >= 0) sum -= src[base + (i - r - 1) * step];
        // outside the photo never erodes a product that touches the frame
        const n = Math.min(len - 1, i + r) - Math.max(0, i - r) + 1;
        out[base + i * step] = grow ? (sum > 0 ? 1 : 0) : sum === n ? 1 : 0;
      }
    }
    return out;
  };
  return pass(pass(mask, w, h, 1, w), h, w, w, 1);
}
const open = (m, w, h, r) => morph(morph(m, w, h, r, false), w, h, r, true);
/** Padded, so a strip of backdrop between the product and the photo edge isn't filled in. */
function close(m, w, h, r) {
  const W = w + r * 2, H = h + r * 2;
  const big = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) big.set(m.subarray(y * w, (y + 1) * w), (y + r) * W + r);
  const done = morph(morph(big, W, H, r, true), W, H, r, false);
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) out.set(done.subarray((y + r) * W + r, (y + r) * W + r + w), y * w);
  return out;
}

/** Pixels of `mask` (value 1) connected to the edge of the photo. */
function floodFromEdges(mask, w, h) {
  const out = new Uint8Array(mask.length);
  const stack = [];
  const push = (i) => {
    if (mask[i] && !out[i]) {
      out[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < w * (h - 1)) push(i + w);
  }
  return out;
}

function largestBlob(mask, w, h) {
  const label = new Int32Array(mask.length);
  let best = 0;
  let bestSize = 0;
  let total = 0;
  let id = 0;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s]) continue;
    id++;
    let size = 0;
    const stack = [s];
    label[s] = id;
    while (stack.length) {
      const i = stack.pop();
      size++;
      const x = i % w;
      const near = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const n of near) {
        if (n >= 0 && n < mask.length && mask[n] && !label[n]) {
          label[n] = id;
          stack.push(n);
        }
      }
    }
    total += size;
    if (size > bestSize) { bestSize = size; best = id; }
  }
  return { blob: mask.map((v, i) => (v && label[i] === best ? 1 : 0)), size: bestSize, share: total ? bestSize / total : 0 };
}

/**
 * Find the product on a plain studio backdrop.
 * `px` is RGBA pixel data. Returns { ok, alpha, box } where ok = false means the
 * backdrop isn't plain enough (held in a hand, on a floor, a collage…) or the
 * result doesn't look like one solid product, so a framed photo should be used.
 */
export function findProductMask(px, w, h) {
  const edge = [[], [], []];
  const addEdge = (i) => { for (let c = 0; c < 3; c++) edge[c].push(px[i * 4 + c]); };
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.01));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < band || y >= h - band || x < band || x >= w - band) addEdge(y * w + x);
    }
  }
  const bg = edge.map((v) => v.slice().sort((a, b) => a - b)[v.length >> 1]);
  let plain = 0;
  for (let i = 0; i < edge[0].length; i++) {
    if (Math.max(...bg.map((b, c) => Math.abs(edge[c][i] - b))) < 18) plain++;
  }
  if (plain / edge[0].length < 0.92 || Math.min(...bg) < 170) return { ok: false, reason: 'background' };

  const n = w * h;
  const near = new Uint8Array(n);
  const exact = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const d = Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]));
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    // backdrop colour, or a soft grey shadow on it
    if (d < 16 || (chroma < 14 && (r + g + b) / 3 > 150 && d < 90)) near[i] = 1;
    if (d < 8) exact[i] = 1;
  }
  const scale = Math.max(w, h) / 1000;
  const px2 = Math.max(1, Math.round(2 * scale));
  const opened = open(near, w, h, px2);
  const outside = floodFromEdges(opened.map((v, i) => v | exact[i]), w, h);
  const solid = largestBlob(open(outside.map((v) => 1 - v), w, h, Math.max(1, Math.round(3 * scale))), w, h);
  if (!solid.size) return { ok: false, reason: 'empty' };

  const holesOut = floodFromEdges(solid.blob.map((v) => 1 - v), w, h);
  let m = holesOut.map((v) => 1 - v);
  const closed = close(m, w, h, Math.max(2, Math.round(10 * scale)));
  m = morph(m.map((v, i) => v | closed[i]), w, h, px2, false);

  let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
  for (let i = 0; i < n; i++) {
    if (!m[i]) continue;
    const x = i % w, y = (i / w) | 0;
    area++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  // one upright, solid shape that doesn't fill the whole photo
  const ok = area > n * 0.06 && area < n * 0.8 && solid.share > 0.9 && area / (bw * bh) > 0.82 && bh > bw * 1.2;

  // 3x3 average softens the outline
  const alpha = new Uint8ClampedArray(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx)), yy = Math.min(h - 1, Math.max(0, y + dy));
          sum += m[yy * w + xx];
        }
      }
      alpha[y * w + x] = Math.round((sum / 9) * 255);
    }
  }
  return { ok, reason: ok ? null : 'shape', alpha, box: { x: x0, y: y0, width: bw, height: bh } };
}
