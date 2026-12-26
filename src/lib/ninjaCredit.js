/**
 * Footer studio credit: the ninja from the Pixelint logo cuts the
 * "Built with precision from pixelint" line, it splits and snaps back,
 * then he stands on "pixelint". Tap him to replay. Plain SVG, no library.
 * Under prefers-reduced-motion he simply stands there.
 */
export function mountNinjaCredit(box) {
  const GOLD = '#e8b04b', INK = '#141414';
  // the ninja from the pixelint.in logo; he stands on y=100, middle x=155
  const FIG = `M211.50 57.64 L210.12 56.50 L188.17 17.50 L179.23 1.50 L179.50 0.39 L220.20 18.50 L219.77 22.50 L211.50 57.64ZM178.50 99.50 L169.50 100.17 L168.23 99.50 L191.04 82.50 L185.83 75.50 L184.50 74.77 L158.50 99.39 L117.50 100.05 L117.07 99.50 L137.50 69.23 L156.50 71.61 L158.83 69.50 L175.80 48.50 L160.50 53.30 L133.50 40.93 L132.83 40.50 L133.50 39.64 L180.50 24.93 L181.50 25.12 L187.50 29.23 L191.50 32.50 L191.83 63.50 L192.30 65.50 L214.50 67.50 L217.50 67.88 L218.17 68.50 L196.50 97.93 L178.50 99.50ZM106.50 89.77 L105.50 90.23 L104.77 89.50 L105.17 88.50 L113.94 74.50 L114.50 74.12 L125.20 76.50 L124.50 77.61 L106.50 89.77ZM104.50 90.92 L104.08 90.50 L104.50 89.87 L105.13 90.50 L104.50 90.92Z`, GRIP = `M144.50 56.61 L135.50 51.70 L134.30 50.50 L134.61 49.50 L137.50 47.17 L147.50 52.17 L148.96 53.50 L144.50 56.61ZM156.50 62.00 L155.50 62.07 L150.50 59.30 L149.88 58.50 L151.50 56.17 L157.00 59.50 L157.00 61.50 L156.50 62.00Z`, SHEATHED = `M127.50 45.61 L90.50 23.70 L90.50 23.00 L91.50 22.50 L98.50 22.00 L101.50 23.23 L129.20 42.50 L130.12 43.50 L127.50 45.61Z`, DRAWN = 'M196 63L203 57L300 47L204 66Z';
  const real = box.querySelector('.nc-real'), link = real.querySelector('a'), [top, bot] = box.querySelectorAll('.nc-v'), svg = box.querySelector('svg');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let L, Y, w, H, U, PX, a, b;                   // text left, text top, width, height, px per unit, middle of "pixelint", cut height at left and right

  svg.innerHTML = `<path class="cut" fill="none" stroke-linecap="round"/><g class="bits"></g>
    <g class="man"><path class="edge" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round"/><path class="fig" fill="${INK}"/><g class="wind" stroke="${INK}" stroke-width="5" stroke-linecap="round"><path d="M100 52H58M96 72H30M104 90H66"/></g></g>
    <rect class="hit" fill="transparent" tabindex="0" role="button" aria-label="Make the ninja do it again"/>`;
  const $ = q => svg.querySelector(q), cut = $('.cut'), bitsEl = $('.bits'), man = $('.man'), edge = $('.edge'), fig = $('.fig'), wind = $('.wind'), hit = $('.hit');

  function size() {
    L = real.offsetLeft; Y = real.offsetTop; w = real.offsetWidth; H = real.offsetHeight;
    U = H / 64;                                   // he is about twice as tall as the letters
    PX = L + link.offsetLeft + link.offsetWidth / 2;
    a = H * .68; b = H * .42;
    top.style.clipPath = `polygon(-12px -40px,${w + 12}px -40px,${w + 12}px ${b}px,-12px ${a}px)`;
    bot.style.clipPath = `polygon(-12px ${a - .6}px,${w + 12}px ${b - .6}px,${w + 12}px ${H + 30}px,-12px ${H + 30}px)`;
  }
  const feet = () => Y + H * .02;                 // standing on top of the letters
  const S = { x: 0, y: 0, dir: 1, sx: 1, sy: 1, show: 1, sword: 0, wind: 0, split: 0, cut: 0, cutFade: 0, hl: 1, bits: [] };

  function draw(now) {
    const d = FIG + GRIP + (S.sword ? DRAWN : SHEATHED), breath = 1 + Math.sin(now / 620) * .02;
    edge.setAttribute('d', d); fig.setAttribute('d', d); wind.style.opacity = S.wind; man.style.opacity = S.show;
    man.setAttribute('transform', `translate(${S.x} ${S.y}) scale(${U * S.dir * S.sx} ${U * S.sy * breath}) translate(-155 -100)`);
    const hw = Math.max(22, 30 * U);
    hit.setAttribute('x', S.x - hw); hit.setAttribute('y', S.y - 100 * U); hit.setAttribute('width', hw * 2); hit.setAttribute('height', 100 * U);
    const g = S.split * Math.max(2.5, H * .2), s = S.split * 3;
    top.style.transform = `translate(${s}px,${-g}px)`; bot.style.transform = `translate(${-s}px,${g}px)`;
    box.style.setProperty('--hl', S.hl);
    const x0 = L - 10, y = x => Y + a + (b - a) * (x - L) / w, xe = x0 + (w + 20) * S.cut;
    cut.setAttribute('d', `M${x0} ${y(x0)}L${xe} ${y(xe)}`); cut.setAttribute('stroke', INK); cut.setAttribute('stroke-width', 1.4); cut.style.opacity = S.cutFade;
    bitsEl.innerHTML = S.bits.map(f => { const t = (now - f.t) / f.ms; if (t < 0 || t >= 1) return ''; const e = 1 - (1 - t) ** 3, k = f.r * (1 - t * t);
      return `<path d="${f.tri ? 'M-1 .7L.9 .5L.1 -1Z' : 'M-.7 -.7H.7V.7H-.7Z'}" fill="${f.c}" transform="translate(${f.x + f.dx * e} ${f.y + f.dy * e + f.g * t * t}) rotate(${f.w * t}) scale(${k})"/>`; }).join('');
    S.bits = S.bits.filter(f => now - f.t < f.ms);
  }

  let clock = 0, run = 0, tw = [];
  const ease = { out: t => 1 - (1 - t) ** 3, io: t => t * t * (3 - 2 * t), lin: t => t, back: t => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2 };
  const go = (ms, f, e = 'io') => new Promise(r => tw.push({ t: clock, ms, f, e: ease[e], r, run }));
  const wait = ms => go(ms, () => {});
  const shape = (sx, sy, ms, e) => { const p = S.sx, q = S.sy; return go(ms, t => { S.sx = p + (sx - p) * t; S.sy = q + (sy - q) * t; }, e); };
  const poof = () => { for (let i = 0; i < 10; i++) { const t = i / 10 * 6.28, r = (60 + i % 3 * 20) * U; S.bits.push({ t: clock, ms: 460, x: S.x, y: S.y - 48 * U, dx: Math.cos(t) * r, dy: Math.sin(t) * r * .8, g: 0, w: 90, r: (7 + i % 3 * 3) * U, c: i % 3 ? GOLD : INK }); } };
  const shards = () => { for (let i = 0; i < 9; i++) { const x = L + w * (.05 + .9 * i / 8), up = i % 2 ? -1 : 1; S.bits.push({ t: clock, ms: 520 + i % 3 * 90, tri: 1, x, y: Y + a + (b - a) * (x - L) / w, dx: ((i * 37) % 11 - 5) * 1.2, dy: up * (5 + (i * 23) % 7), g: 9, w: ((i * 53) % 9 - 4) * 70, r: 2 + (i * 17) % 3, c: i % 3 ? INK : GOLD }); } };
  const rest = () => Object.assign(S, { x: PX, y: feet(), dir: -1, sx: 1, sy: 1, show: 1, sword: 0, wind: 0, split: 0, cut: 1, cutFade: 0, hl: 1, bits: [] });

  async function play(again) {
    run++; tw = [];
    if (still) { rest(); draw(0); return; }
    if (again) { poof(); S.show = 0; await go(260, t => { S.hl = 1 - t; }); await wait(120); }
    Object.assign(S, { x: L - 8 * U, y: feet(), dir: 1, sx: 1, sy: 1, show: 0, sword: 0, wind: 0, split: 0, cut: 0, cutFade: 0, hl: 0 });
    poof(); await wait(60); S.show = 1;
    await wait(again ? 300 : 650);
    await shape(1.1, .78, 220); S.sword = 1; await wait(280);       // crouch, draw
    const x0 = S.x, x1 = L + w + 22 * U;
    S.cutFade = 1; S.wind = 1; S.sx = 1.3; S.sy = .8;               // one dash across the whole line
    await go(200, t => { S.x = x0 + (x1 - x0) * t; S.cut = Math.min(1, t * 1.04); }, 'lin');
    Object.assign(S, { cut: 1, wind: 0, sx: 1.12, sy: .82 }); go(600, t => { S.cutFade = 1 - t; });
    await wait(650);                                                // the pause: nothing has happened yet
    shape(1, 1, 200, 'back'); await wait(170); S.sword = 0;          // sword away: click
    shards(); await go(240, t => { S.split = t; }, 'back');          // the line falls apart...
    await wait(420);
    await go(170, t => { S.split = 1 - t; }, 'out');                 // ...and snaps back, perfectly
    go(320, t => { S.hl = t; }, 'out');
    await wait(260);
    S.dir = -1; const xa = S.x, y0 = S.y;                            // hop back onto "pixelint"
    await shape(1.08, .86, 100); S.sx = .95; S.sy = 1.08;
    await go(360, t => { S.x = xa + (PX - xa) * t; S.y = y0 - Math.sin(t * Math.PI) * 30 * U; }, 'lin');
    S.sx = 1.1; S.sy = .86; await shape(1, 1, 220, 'back');
  }

  let last = 0, live = false, raf = 0, gone = false;
  function step(dt) {
    clock += dt;
    for (const o of tw.slice()) { const t = Math.min(1, (clock - o.t) / o.ms); o.f(t >= 1 ? 1 : o.e(t)); if (t >= 1) { tw = tw.filter(q => q !== o); if (o.run === run) o.r(); } }
    draw(clock);
  }
  const frame = n => { raf = 0; const dt = Math.min(34, n - last); last = n; step(dt); if (live) raf = requestAnimationFrame(frame); };
  const onMove = e => { if (tw.length || S.hl < 1) return; const dx = e.clientX - box.getBoundingClientRect().left - S.x; if (Math.abs(dx) > 30) S.dir = Math.sign(dx); };
  addEventListener('pointermove', onMove, { passive: true });
  hit.addEventListener('click', () => play(true));
  hit.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(true); } });

  size(); rest();
  if (!still) { S.show = 0; S.hl = 0; }
  draw(0);
  let w0 = box.clientWidth; const resize = new ResizeObserver(() => { if (box.clientWidth === w0) return; w0 = box.clientWidth; run++; tw = []; size(); rest(); draw(clock); });
  resize.observe(box);
  document.fonts?.ready.then(() => { if (!gone && !tw.length) { size(); const sh = S.show, h = S.hl; rest(); S.show = sh; S.hl = h; draw(clock); } });
  let begun = false;
  const seen = new IntersectionObserver(([e]) => {
    live = e.isIntersecting && !still; if (live && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
    if (e.intersectionRatio > .9 && !begun) { begun = true; size(); play(false); }
  }, { threshold: [0, 1] });
  seen.observe(box);
  return () => { gone = true; live = false; run++; tw = []; cancelAnimationFrame(raf); resize.disconnect(); seen.disconnect(); removeEventListener('pointermove', onMove); svg.innerHTML = ''; };
}
