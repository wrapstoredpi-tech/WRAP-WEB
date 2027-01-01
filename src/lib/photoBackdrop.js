// Finds the plain light backdrop of a studio photo, so the card behind it can carry it on.

const SIZE = 40;
const MAX_TINT = 12;

const darkest = (p) => Math.min(...p);
const isNeutral = (p, light) => darkest(p) > light && Math.max(...p) - darkest(p) < MAX_TINT;

/**
 * @returns {string | null} CSS background matching the photo's bottom corners, or null when
 * the photo has no plain backdrop and should simply cover the card.
 * Throws if the browser may not read the photo.
 */
export function readBackdrop(img) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, SIZE, SIZE);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);

  const at = (x, y) => [...data.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)];

  const last = SIZE - 1;
  const border = Array.from({ length: SIZE }, (_, i) => [at(0, i), at(last, i), at(i, 0), at(i, last)]).flat();
  const plain = border.filter((p) => isNeutral(p, 222));
  // Products often run off an edge, so a quarter of the border is enough
  if (plain.length < border.length / 4) return null;

  // The product may cover a bottom corner; then the other corner, or the lightest tone, stands in
  const lightest = plain.reduce((a, b) => (darkest(b) > darkest(a) ? b : a));
  const corner = (...options) => options.find((p) => isNeutral(p, 200)) || lightest;
  const left = at(0, last);
  const right = at(last, last);
  return `linear-gradient(90deg, rgb(${corner(left, right)}), rgb(${corner(right, left)}))`;
}
