import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLaunchSale } from '../lib/launchSale';
import { useProductsContext } from '../context/ProductsContext';
import { useCart, useHydratedCart } from '../context/CartContext';
import { myHeldQuantity } from '../lib/myStockHold';
import { sortModels } from '../lib/models';
import { prefersReducedMotion } from '../lib/motion';
import { setPageMeta } from '../lib/seo';
import { formatINR } from '../lib/currency';
import {
  buildSaleCards,
  filterSaleCards,
  salePhones,
  linesForCard,
  unitsInBag,
  stockLeft,
  stockLabel,
  saleProgress,
  saleBadge,
} from '../../shared/launchSale.js';
import './LaunchSalePage.css';

const inr = (n) => formatINR(n);
const shortDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '';

// ── Confetti on a fixed canvas ────────────────────────────────────────────────
function useConfetti() {
  const canvasRef = useRef(null);
  const state = useRef({ bits: [], raf: 0 });

  useEffect(() => {
    const s = state.current;
    return () => cancelAnimationFrame(s.raf);
  }, []);

  const draw = () => {
    const cv = canvasRef.current;
    const s = state.current;
    if (!cv) return;
    const cx = cv.getContext('2d');
    cx.clearRect(0, 0, cv.width, cv.height);
    s.bits = s.bits.filter((b) => b.t < 230 && b.y < cv.height + 20);
    for (const b of s.bits) {
      b.t += 1;
      b.vy = Math.min(b.vy + 0.32, 3.6);
      b.vx *= 0.975;
      b.x += b.vx + Math.sin(b.t / 14 + b.r) * 0.7;
      b.y += b.vy;
      b.r += b.s;
      cx.save();
      cx.translate(b.x, b.y);
      cx.rotate(b.r);
      cx.scale(1, Math.cos(b.t / 9 + b.s * 20));
      cx.globalAlpha = Math.min(1, (230 - b.t) / 40);
      cx.fillStyle = b.c;
      cx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      cx.restore();
    }
    s.raf = s.bits.length ? requestAnimationFrame(draw) : 0;
  };

  const burstFrom = (el, n, f = 0.5) => {
    const cv = canvasRef.current;
    if (!cv || !el || prefersReducedMotion()) return;
    const r = el.getBoundingClientRect();
    cv.width = window.innerWidth;
    cv.height = window.innerHeight;
    const x = r.left + r.width / 2;
    const y = r.top + r.height * f;
    const colors = ['#141414', '#fff', '#b0521f', '#ffb43a', '#d8321f'];
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2;
      const v = 9 + Math.random() * 13;
      state.current.bits.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        w: 6 + Math.random() * 7, h: 9 + Math.random() * 9,
        r: Math.random() * 6, s: (Math.random() - 0.5) * 0.3, c: colors[i % 5], t: 0,
      });
    }
    if (!state.current.raf) state.current.raf = requestAnimationFrame(draw);
  };

  return { canvasRef, burstFrom };
}

// ── Gift box hero ─────────────────────────────────────────────────────────────
function GiftBox({ open, onOpen, images }) {
  return (
    <button
      type="button"
      className={`ls-box${open ? ' open' : ''}`}
      onClick={onOpen}
      aria-label={open ? 'The launch box, open' : 'Unwrap the launch box'}
    >
      <span className="ls-floor" />
      <span className="ls-inside" />
      {images.slice(0, 5).map((src, i) => (
        <span key={i} className={`ls-it ls-i${i + 1}`}>
          <img src={src} alt="" loading="lazy" />
        </span>
      ))}
      <span className="ls-body">
        <img src="/logo.png" alt="" />
      </span>
      <span className="ls-lid">
        <svg viewBox="0 0 200 90" aria-hidden="true">
          <path d="M100 84C70 20 20-4 8 22c-10 24 40 56 92 62z" fill="#fff" />
          <path d="M100 84C82 50 44 24 30 32c-10 12 30 42 70 52z" fill="#cfc9bb" />
          <path d="M100 84c30-64 80-88 92-62 10 24-40 56-92 62z" fill="#f3efe6" />
          <path d="M100 84c18-34 56-60 70-52 10 12-30 42-70 52z" fill="#bfb8a8" />
          <rect x="84" y="62" width="32" height="30" rx="8" fill="#fff" />
        </svg>
      </span>
    </button>
  );
}

// ── One product card ──────────────────────────────────────────────────────────
function SaleCard({ card, count, left, inBagAll, badge, onAdd, onRemove }) {
  const { product, model, soldOut } = card;
  const stock = soldOut ? { text: 'Sold out', tone: 'muted' } : stockLabel(left, inBagAll);
  const mrp = Number(product.mrp) || 0;
  const price = Number(product.selling_price) || 0;
  const sub = model || (card.models.length === 1 ? card.models[0] : card.models.length > 1 ? `${card.models.length} phones` : product.category || 'Accessory');
  return (
    <article className={`ls-card${count > 0 ? ' got' : ''}${soldOut ? ' out' : ''}`}>
      <Link to={`/product/${product.id}`} className="ls-ph">
        {!soldOut && <span className="ls-tag3">{badge}</span>}
        <img src={product.image_url || '/placeholder.png'} alt={product.name} loading="lazy" />
      </Link>
      <div className="ls-txt">
        <h3>
          <Link to={`/product/${product.id}`}>{product.name}</Link>
        </h3>
        <small>{sub}</small>
        <p className={`ls-stk ${stock.tone}`}>{stock.text}</p>
        <p className="ls-price">
          <strong>{inr(price)}</strong>
          {mrp > price && <s>{inr(mrp)}</s>}
        </p>
        {soldOut ? (
          <button type="button" className="ls-add" disabled>
            Sold out
          </button>
        ) : count > 0 ? (
          <div className="ls-step" role="group" aria-label={`${product.name} in your set`}>
            <button type="button" onClick={onRemove} aria-label="Take one out">
              −
            </button>
            <b aria-live="polite">
              {count}
              <span className="ls-lg"> in bag</span>
            </b>
            <button type="button" onClick={onAdd} disabled={left <= 0} aria-label="Add one more">
              +
            </button>
          </div>
        ) : (
          <button type="button" className="ls-add" onClick={onAdd} disabled={left <= 0}>
            Add to set
          </button>
        )}
      </div>
    </article>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export function LaunchSalePage() {
  const { sale, loading } = useLaunchSale();
  const { products = [], isLoading: productsLoading } = useProductsContext();
  const { cartItems, addItem, updateQuantity } = useCart();
  const { appliedOffers = [] } = useHydratedCart(products);

  const [open, setOpen] = useState(false);
  const [chip, setChip] = useState('all');
  const [askPhone, setAskPhone] = useState(null); // card waiting for a phone choice
  const [bagOpen, setBagOpen] = useState(false);
  const [flash, setFlash] = useState(false);
  const { canvasRef, burstFrom } = useConfetti();
  const boxRef = useRef(null);
  const barRef = useRef(null);
  const listRef = useRef(null);
  const headRef = useRef(null);

  useEffect(() => {
    setPageMeta({
      title: sale ? `${sale.title} | WrapStore` : 'Launch sale | WrapStore',
      description: sale ? `Any ${sale.qty} for ${inr(sale.price)}. Mix cases and accessories for any phone.` : undefined,
    });
  }, [sale]);

  const qty = sale?.qty || 3;
  const badge = sale ? saleBadge(sale.qty, sale.price) : '';
  const cards = useMemo(() => (sale ? buildSaleCards(products, sale.productIds) : []), [products, sale]);
  const phones = useMemo(() => salePhones(cards, sortModels), [cards]);
  const shown = useMemo(() => filterSaleCards(cards, chip), [cards, chip]);
  const chipCount = (c) => filterSaleCards(cards, c).filter((x) => !x.soldOut).length;
  const hasAccessories = cards.some((c) => c.kind === 'accessory');
  const productById = useMemo(() => new Map(products.map((p) => [String(p.id), p])), [products]);
  const saleIds = useMemo(() => new Set((sale?.productIds || []).map(String)), [sale]);

  // Sale units in the bag, in bag order, one entry per piece
  const units = useMemo(() => {
    const out = [];
    for (const line of cartItems) {
      if (!saleIds.has(String(line.productId)) || line.custom_image_path) continue;
      const p = productById.get(String(line.productId));
      if (!p) continue;
      for (let i = 0; i < (Number(line.quantity) || 0); i += 1) {
        out.push({ key: `${line.id}#${i}`, lineId: line.id, quantity: line.quantity, product: p, model: line.selected_model || '' });
      }
    }
    return out;
  }, [cartItems, saleIds, productById]);

  const progress = saleProgress(units, qty);
  const saving = sale ? appliedOffers.find((a) => a.offerId === sale.offer.id)?.discount || 0 : 0;

  // Confetti and a bar flash each time a set fills up
  const prevCount = useRef(null);
  useEffect(() => {
    const before = prevCount.current;
    prevCount.current = units.length;
    if (before === null || units.length <= before || units.length % qty !== 0) return undefined;
    burstFrom(barRef.current, 120, 0);
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1000);
    return () => clearTimeout(t);
  }, [units.length, qty]);

  const leftFor = (product) => stockLeft(product, cartItems, myHeldQuantity(product.id));

  const add = (card, model) => {
    const pickModel = model ?? card.model ?? (card.models.length === 1 ? card.models[0] : null);
    if (card.kind === 'accessory' && card.models.length > 1 && !pickModel) {
      if (phones.includes(chip) && card.models.includes(chip)) return add(card, chip);
      setAskPhone(card);
      return undefined;
    }
    if (leftFor(card.product) <= 0) return undefined;
    addItem(card.product, 1, pickModel);
    return undefined;
  };

  const removeOne = (lineId, quantity) => updateQuantity(lineId, (Number(quantity) || 1) - 1);
  const removeFromCard = (card) => {
    const lines = linesForCard(cartItems, card.product.id, card.model);
    const last = lines[lines.length - 1];
    if (last) removeOne(last.id, last.quantity);
  };

  const unwrap = () => {
    if (open) return;
    setOpen(true);
    const calm = prefersReducedMotion();
    setTimeout(() => burstFrom(boxRef.current?.querySelector('.ls-box'), 200), calm ? 0 : 160);
    setTimeout(() => burstFrom(boxRef.current?.querySelector('.ls-box'), 90, 0.2), 700);
    setTimeout(() => headRef.current?.focus({ preventScroll: true }), calm ? 0 : 360);
  };

  const toList = () => listRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });

  // Close dialogs with Escape
  useEffect(() => {
    if (!askPhone && !bagOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setAskPhone(null);
        setBagOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [askPhone, bagOpen]);

  if (loading || (productsLoading && products.length === 0)) {
    return <main className="ls-empty" aria-busy="true"><p>Opening the sale…</p></main>;
  }

  if (!sale) {
    return (
      <main className="ls-empty">
        <h1 className="type-display type-page">No sale on right now</h1>
        <p>This launch offer has ended or hasn&apos;t started yet. The rest of the store is open.</p>
        <Link to="/" className="ls-pill">Back to the store</Link>
      </main>
    );
  }

  const year = /^\d{4}$/.test(sale.searchWord) ? sale.searchWord.split('') : null;
  const ribbon = [
    `Any ${qty} for ${inr(sale.price)}`,
    'Mix any case or accessory',
    `Same case ${qty} times? Sure`,
    sale.offer.starts_at && sale.offer.ends_at
      ? `On from ${shortDate(sale.offer.starts_at)} to ${shortDate(sale.offer.ends_at)}`
      : sale.offer.ends_at
        ? `Ends ${shortDate(sale.offer.ends_at)}`
        : 'Launch offer',
    'Stock is live',
  ];
  const heroImages = cards.filter((c) => !c.soldOut && c.product.image_url).map((c) => c.product.image_url).filter((v, i, a) => a.indexOf(v) === i);

  const barText =
    progress.count === 0
      ? `Pick any ${qty} for ${inr(sale.price)}`
      : progress.complete
        ? progress.sets > 1 ? `${progress.sets} sets complete` : 'Set complete'
        : progress.sets > 0
          ? `Add ${progress.needed} more for another set`
          : `Add ${progress.needed} more to get ${qty} for ${inr(sale.price)}`;

  // Bag view: the same grouping the price engine uses (dearest first, sets of qty)
  const sorted = [...units].sort((a, b) => (Number(b.product.selling_price) || 0) - (Number(a.product.selling_price) || 0));
  const sets = [];
  for (let i = 0; i + qty <= sorted.length; i += qty) sets.push(sorted.slice(i, i + qty));
  const leftovers = sorted.slice(sets.length * qty);

  return (
    <main className="ls-page">
      <canvas ref={canvasRef} className="ls-fx" aria-hidden="true" />
      <section className="ls-party">
        {year && (
          <div className="ls-year" aria-hidden="true">
            {year.map((d, i) => (
              <span key={i} style={{ animationDelay: `${i * 0.12}s` }}>{d}</span>
            ))}
          </div>
        )}
        <div className="ls-w ls-stage">
          <div className="ls-say">
            {!open ? (
              <>
                <h1 className="type-display">WrapStore is here</h1>
                <p>We wrapped a launch offer for you.</p>
                <button type="button" className="ls-pill" onClick={unwrap}>Unwrap it</button>
              </>
            ) : (
              <>
                <h1 className="type-display" tabIndex={-1} ref={headRef}>
                  Any {qty} for {inr(sale.price)}
                </h1>
                <p>
                  {sale.title}. Mix cases and accessories, for any phone. Every set of {qty} costs {inr(sale.price)}.
                </p>
                <button type="button" className="ls-pill" onClick={toList}>Start picking</button>
              </>
            )}
          </div>
          <div ref={boxRef} className="ls-boxwrap">
            <GiftBox open={open} onOpen={unwrap} images={heroImages} />
          </div>
        </div>
      </section>

      <div className="ls-ribbon" aria-hidden="true">
        <div>
          {[...ribbon, ...ribbon].map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </div>
      </div>

      <section className="ls-list" ref={listRef}>
        <div className="ls-pick">
          <div className="ls-w">
            <div className="ls-chips" role="group" aria-label="Filter products">
              {[
                { id: 'all', label: 'All' },
                ...(hasAccessories ? [{ id: 'accessories', label: 'Accessories' }] : []),
                ...phones.map((p) => ({ id: p, label: p })),
              ].map((c) => (
                <button key={c.id} type="button" aria-pressed={chip === c.id} onClick={() => setChip(c.id)}>
                  {c.label}
                  <span>{chipCount(c.id)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="ls-w">
          <h2 className="type-display type-section ls-title" aria-live="polite">
            {chip === 'all' ? `Pick any ${qty}` : chip === 'accessories' ? 'Accessories' : `For ${chip}`}
          </h2>
          {shown.length === 0 ? (
            <p className="ls-none">Nothing here right now. Try another phone.</p>
          ) : (
            <div className="ls-grid">
              {shown.map((card) => {
                const count = linesForCard(cartItems, card.product.id, card.model).reduce((s, l) => s + (Number(l.quantity) || 0), 0);
                return (
                  <SaleCard
                    key={card.key}
                    card={card}
                    count={count}
                    left={leftFor(card.product)}
                    inBagAll={unitsInBag(cartItems, card.product.id)}
                    badge={badge}
                    onAdd={() => add(card)}
                    onRemove={() => removeFromCard(card)}
                  />
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Set tray */}
      <div ref={barRef} className={`ls-bar${flash ? ' done' : ''}`}>
        <div className="ls-w">
          <div className="ls-slots">
            {Array.from({ length: Math.min(qty, 5) }, (_, i) => {
              const u = progress.tray[i];
              return u ? (
                <span key={u.key} className="ls-sl f">
                  <img src={u.product.image_url || '/placeholder.png'} alt={u.product.name} />
                  <button type="button" className="ls-xx" onClick={() => removeOne(u.lineId, u.quantity)} aria-label={`Remove ${u.product.name}`}>
                    ×
                  </button>
                </span>
              ) : (
                <button key={`e${i}`} type="button" className="ls-sl" onClick={toList} aria-label="Pick a product">
                  +
                </button>
              );
            })}
          </div>
          <div className="ls-bm" aria-live="polite">
            <span>{barText}</span>
            {saving > 0 && <small>You save {inr(saving)}</small>}
          </div>
          <button type="button" className="ls-pill gold" onClick={() => setBagOpen(true)} disabled={units.length === 0}>
            View<span className="ls-lg2">&nbsp;bag</span>
          </button>
        </div>
      </div>

      {askPhone && (
        <div className="ls-modal" role="presentation" onClick={() => setAskPhone(null)}>
          <div className="ls-dlg" role="dialog" aria-modal="true" aria-labelledby="ls-ask" onClick={(e) => e.stopPropagation()}>
            <div className="ls-dh">
              <h2 id="ls-ask" className="type-display">Which phone?</h2>
              <button type="button" onClick={() => setAskPhone(null)} aria-label="Close">×</button>
            </div>
            <div className="ls-opts">
              {askPhone.models.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    add(askPhone, m);
                    setAskPhone(null);
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {bagOpen && (
        <div className="ls-modal" role="presentation" onClick={() => setBagOpen(false)}>
          <div className="ls-dlg" role="dialog" aria-modal="true" aria-labelledby="ls-bag" onClick={(e) => e.stopPropagation()}>
            <div className="ls-dh">
              <h2 id="ls-bag" className="type-display">Your sale picks</h2>
              <button type="button" onClick={() => setBagOpen(false)} aria-label="Close">×</button>
            </div>
            {sets.map((set, i) => {
              const normal = set.reduce((s, u) => s + (Number(u.product.selling_price) || 0), 0);
              const cheaper = normal <= sale.price;
              return (
                <div key={i} className="ls-set3">
                  <h3>
                    <span>Set {i + 1}: any {qty} for {inr(sale.price)}</span>
                    <span>{inr(cheaper ? normal : sale.price)}</span>
                  </h3>
                  {cheaper && <p>These cost {inr(normal)} together, already under {inr(sale.price)}, so you pay the normal price.</p>}
                  <ul>
                    {set.map((u) => (
                      <li key={u.key}>
                        <span>{u.product.name}{u.model ? `, ${u.model}` : ''}</span>
                        <s>{inr(u.product.selling_price)}</s>
                        <button type="button" onClick={() => removeOne(u.lineId, u.quantity)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {leftovers.length > 0 && (
              <div className="ls-set3">
                <h3><span>Full price</span></h3>
                <ul>
                  {leftovers.map((u) => (
                    <li key={u.key}>
                      <span>{u.product.name}{u.model ? `, ${u.model}` : ''}</span>
                      <span>{inr(u.product.selling_price)}</span>
                      <button type="button" onClick={() => removeOne(u.lineId, u.quantity)}>Remove</button>
                    </li>
                  ))}
                </ul>
                <p className="ls-hint">Add {progress.needed} more to make another set of {qty} for {inr(sale.price)}.</p>
              </div>
            )}
            <div className="ls-sum">
              <span>You save</span>
              <span>{inr(saving)}</span>
            </div>
            <Link to="/cart" className="ls-pill ls-go">Go to bag</Link>
          </div>
        </div>
      )}
    </main>
  );
}

export default LaunchSalePage;
