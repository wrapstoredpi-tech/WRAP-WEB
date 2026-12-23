// Reads a collection photo in the browser: the sleeve and vinyl colours come from its
// strongest colour, and a plain light backdrop is found so it can carry on to the sleeve edges.

// For photos with no real colour in them: [sleeve, ink, vinyl]
const HOUSE = [
  ['#c23a2b', '#fff6ec', '#f1eee7'],
  ['#8a573a', '#f6ead6', '#ede3cf'],
  ['#a9c3d6', '#14283a', '#4f7ca3'],
  ['#dcab3c', '#17130c', '#1b1b1c'],
  ['#ef9f86', '#43160b', '#f3efe8'],
  ['#7ea697', '#0f251c', '#ebe8e0'],
];

export const houseColours = (index) => HOUSE[index % HOUSE.length];

function toOklch(r, g, b) {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122 * R + 0.5363 * G + 0.0515 * B);
  const m = Math.cbrt(0.2119 * R + 0.6807 * G + 0.1074 * B);
  const s = Math.cbrt(0.0883 * R + 0.2817 * G + 0.63 * B);
  const A = 1.978 * l - 2.4286 * m + 0.4506 * s;
  const Bb = 0.026 * l + 0.7828 * m - 0.8087 * s;
  return [
    0.2105 * l + 0.7936 * m - 0.0041 * s,
    Math.hypot(A, Bb),
    ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360,
  ];
}

function readPixels(img, crop, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, ...crop, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function strongestColour(img) {
  const d = readPixels(img, [0, 0, img.naturalWidth, img.naturalHeight], 48, 48);
  // 24 hue bins of 15 degrees: [weight, weighted chroma, weighted hue]
  const bins = Array.from({ length: 24 }, () => [0, 0, 0]);
  for (let i = 0; i < d.length; i += 4) {
    const [light, chroma, hue] = toOklch(d[i], d[i + 1], d[i + 2]);
    if (chroma < 0.026 || light < 0.2) continue;
    const bin = bins[Math.floor(hue / 15) % 24];
    const weight = chroma * chroma;
    bin[0] += weight;
    bin[1] += weight * chroma;
    bin[2] += weight * hue;
  }
  const scores = bins.map((b, i) => b[0] + bins[(i + 1) % 24][0] * 0.5 + bins[(i + 23) % 24][0] * 0.5);
  const best = scores.indexOf(Math.max(...scores));
  const [weight, chroma, hue] = bins[best];
  if (scores[best] <= 0.24 || !weight) return null;
  return { chroma: chroma / weight, hue: Math.round(hue / weight) };
}

// One side of the photo: how much of it is plain light backdrop, and that backdrop as CSS
function readSide(img, right) {
  const strip = Math.max(2, img.naturalWidth * 0.012);
  const d = readPixels(img, [right ? img.naturalWidth - strip : 0, 0, strip, img.naturalHeight], 1, 40);
  const rows = Array.from({ length: 40 }, (_, i) => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]);
  const isPlain = (p) => Math.min(...p) > 222 && Math.max(...p) - Math.min(...p) < 9;
  const plain = rows.filter(isPlain);
  const share = plain.length / rows.length;
  if (!plain.length) return { share, fill: '' };

  // The product touches this edge: use the backdrop's lightest tone, not a gradient through the product
  if (share < 0.95) {
    const lightest = plain.reduce((a, b) => (b[0] > a[0] ? b : a));
    return { share, fill: `rgb(${lightest})` };
  }
  let last = plain[0];
  const stops = rows.map((p) => (last = isPlain(p) ? p : last)).filter((_, i) => i % 3 === 0);
  return {
    share,
    fill: `linear-gradient(${stops.map((p, i) => `rgb(${p}) ${(i / (stops.length - 1)) * 100}%`)})`,
  };
}

/**
 * @returns {{ colours: string[] | null, backdrop: { left: string, right: string, flushRight: boolean } | null }}
 * colours is null when the photo has no strong colour; backdrop is null when the
 * photo should simply cover the space. Throws if the browser may not read the photo.
 */
export function readSleeve(img) {
  const strongest = strongestColour(img);
  let colours = null;
  if (strongest) {
    const { chroma, hue } = strongest;
    const tone = (light, c) => `oklch(${light} ${c.toFixed(3)} ${hue})`;
    colours = [
      tone(0.74, clamp(chroma * 1.4, 0.08, 0.15)),
      tone(0.24, 0.05),
      tone(0.43, clamp(chroma * 1.1, 0.07, 0.17)),
    ];
  }
  const left = readSide(img, false);
  const right = readSide(img, true);
  const backdrop =
    left.share > 0.3 && right.share > 0.3
      ? { left: left.fill, right: right.fill, flushRight: right.share < 0.9 && left.share > right.share }
      : null;
  return { colours, backdrop };
}
