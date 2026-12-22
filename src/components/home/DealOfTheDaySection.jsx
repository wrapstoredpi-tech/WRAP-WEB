import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { deal as dealConfig } from '../../config/deal';
import { formatINR } from '../../lib/currency';
import { dealCutoutUrl } from '../../lib/dealCutout';
import './DealOfTheDaySection.css';

/** The product in the glass case: its cut-out, or a framed photo when there isn't one. */
function Exhibit({ product }) {
  const cutout = dealCutoutUrl(product);
  const [failed, setFailed] = useState(false);
  const framed = !cutout || failed;
  const src = framed ? product.image_url || product.primary_image : cutout;
  if (!src) return null;
  return (
    <div className={`dd-item ${framed ? 'dd-framed' : ''}`}>
      <img src={src} alt="" loading="lazy" draggable="false" onError={() => !framed && setFailed(true)} />
    </div>
  );
}

/**
 * "Deal of the day" banner: a museum after closing time with the deal alone in
 * its glass case. The room is one flat picture; the only movement is the
 * spotlight coming up once when the section is first seen.
 */
export function DealOfTheDaySection({ dealData }) {
  const ref = useRef(null);
  const [lit, setLit] = useState(false);
  const hasDeal = Boolean(dealData?.product);

  useEffect(() => {
    const el = ref.current;
    if (!hasDeal || !el) return undefined;
    if (!('IntersectionObserver' in window)) {
      setLit(true);
      return undefined;
    }
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      setLit(true);
      io.disconnect();
    }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [hasDeal]);

  if (!hasDeal) return null;

  const { product, sellingPrice, mrp, savings } = dealData;
  const availableStock = Number(product.available_stock ?? product.current_stock ?? 0);
  const productUrl = `/product/${product.id}`;

  return (
    <section aria-labelledby="deal-of-the-day-title" className="w-full bg-[#FAFAF9] py-8 sm:py-10 lg:py-12">
      <div className="w-full max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8">
        <div ref={ref} className={`dd ${lit ? 'dd-lit' : ''}`}>
          <Link to={productUrl} tabIndex={-1} aria-hidden="true" className="dd-scene">
            <img className="dd-room" src="/deal/museum.webp" alt="" width="1824" height="840" loading="lazy" draggable="false" />
            <Exhibit key={product.id} product={product} />
            <span className="dd-pane" />
          </Link>
          <div className="dd-shade" aria-hidden="true" />
          <div className="dd-dark" aria-hidden="true" />

          <div className="dd-copy">
            <p className="dd-eyebrow">{dealConfig.heading || 'Deal of the day'}</p>
            <h2 id="deal-of-the-day-title" className="type-display dd-title">{dealConfig.headline}</h2>
            <p className="dd-name">
              <Link to={productUrl}>{product.name}</Link>
            </p>
            <p className="dd-price">
              <b>{formatINR(sellingPrice)}</b>
              {mrp > sellingPrice && <s>{formatINR(mrp)}</s>}
              {savings > 0 && <span>You save {formatINR(savings)}</span>}
              {availableStock > 0 && availableStock <= 5 && <span className="dd-low">Only {availableStock} left</span>}
            </p>
            <Link to={productUrl} className="dd-cta">{dealConfig.buttonText || 'Shop now'}</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default DealOfTheDaySection;
