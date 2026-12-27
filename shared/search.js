/**
 * shared/search.js
 * ────────────────
 * Product search for the header dropdown and the results page.
 *
 * Every word in the query has to match, in any order: "black iphone 17 cover"
 * finds a case with a black option that fits an iPhone 17. If nothing matches,
 * one-letter typos are allowed.
 */

const STOP_WORDS = new Set(['for', 'the', 'a', 'an', 'and', 'with', 'of', 'my', 'in', 'to']);

// Different spellings of the same thing, applied to both the query and the product.
const SPELLINGS = [
  [/\+/g, ' plus '],
  [/[^a-z0-9]+/g, ' '],
  [/\b(iphone|samsung|galaxy|fold|flip)(\d)/g, '$1 $2'],
  [/\bi phone/g, 'iphone'],
  [/\bpromax\b/g, 'pro max'],
  [/\banti yellow/g, 'antiyellow'],
  [/\bpower bank/g, 'powerbank'],
  [/\bair ?pod\b/g, 'airpods'],
  [/\bair pods/g, 'airpods'],
  [/\bmag safe/g, 'magsafe'],
  [/\b(screen ?(guard|protector|protection)s?|temper(ed)? ?glass(es)?)\b/g, 'screenguard'],
  [/\b(\d+) mah\b/g, '$1mah'],
];

// Words shoppers use for what the catalogue calls something else.
const ALSO_MEANS = {
  cover: ['case'],
  pouch: ['case'],
  charger: ['charging', 'adapter'],
  transparent: ['clear', 'antiyellow'],
  clear: ['antiyellow'],
  apple: ['iphone'],
  galaxy: ['samsung'],
  grey: ['gray'],
  gray: ['grey'],
};

const MODEL_WORD = /^(iphone|apple|samsung|galaxy|pro|max|plus|ultra|fold|flip|mini|air|duo|z|\d{1,2}e?|[sa]\d{1,2})$/;

function normalise(text) {
  let out = ` ${String(text || '').toLowerCase()} `;
  for (const [from, to] of SPELLINGS) out = out.replace(from, to);
  return out.trim();
}

const wordsOf = (text) => normalise(text).split(/\s+/).filter(Boolean);

export function searchTerms(query) {
  const words = wordsOf(query);
  const useful = words.filter((w) => !STOP_WORDS.has(w));
  return (useful.length ? useful : words).map((w) =>
    /^[a-z]{4,}s$/.test(w) && !w.endsWith('ss') && w !== 'airpods' ? w.slice(0, -1) : w
  );
}

function withinOneTypo(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j += 1;
  const left = Math.max(a.length, b.length) - i - j;
  if (left <= 1) return true;
  // Two neighbouring letters swapped: "smasung"
  return a.length === b.length && left === 2 && a[i] === b[i + 1] && a[i + 1] === b[i];
}

function wordMatches(term, word, fuzzy) {
  if (/^\d{2,}$/.test(term)) return word === term; // 16 is not 16e or 160
  if (word.startsWith(term)) return true;
  if (term.length >= 4 && word.includes(term)) return true;
  return fuzzy && term.length >= 5 && /^[a-z]+$/.test(term) && withinOneTypo(term, word);
}

function termMatches(term, words, fuzzy) {
  return [term, ...(ALSO_MEANS[term] || [])].some((t) => words.some((w) => wordMatches(t, w, fuzzy)));
}

const colourName = (c) => (typeof c === 'string' ? c : c?.name || c?.color || '');
const list = (value) => (Array.isArray(value) ? value : []);

function indexProduct(p) {
  const text = [
    p?.name,
    p?.category,
    p?.subcategory,
    p?.collection,
    p?.mobile_brand,
    ...list(p?.categories),
    ...list(p?.subcategories),
    ...list(p?.brands),
    ...list(p?.color_variants).map(colourName),
    p?.is_combo ? 'combo offer' : '',
  ].filter(Boolean);
  return {
    // Raw words as well, so "tempered" and "glass" still match on their own.
    words: [...new Set(text.flatMap((t) => [...wordsOf(t), ...String(t).toLowerCase().split(/[^a-z0-9]+/)]))].filter(Boolean),
    models: list(p?.compatible_models).map(wordsOf),
  };
}

function productMatches({ words, models }, terms, fuzzy) {
  let left = terms.filter((t) => !termMatches(t, words, fuzzy));
  if (left.length === 0) return true;

  // A cable or power bank fits every phone, so "iphone 17 charger" should find it.
  // Not for "case" alone: "iphone 17 case" must not list AirPods cases.
  if (models.length === 0) {
    const asksForMoreThanACase = terms.some(
      (t) => !MODEL_WORD.test(t) && t !== 'case' && !(ALSO_MEANS[t] || []).includes('case')
    );
    if (asksForMoreThanACase) left = left.filter((t) => !MODEL_WORD.test(t));
    return left.length === 0;
  }

  // The rest must all belong to one phone: "17 pro" is not iPhone 17 plus iPhone 16 Pro.
  return models.some((model) => left.every((t) => termMatches(t, model, fuzzy)));
}

export function searchProducts(products, query) {
  const all = list(products);
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const indexed = all.map((p) => [p, indexProduct(p)]);
  const find = (fuzzy) => indexed.filter(([, entry]) => productMatches(entry, terms, fuzzy)).map(([p]) => p);
  const exact = find(false);
  return exact.length > 0 ? exact : find(true);
}
