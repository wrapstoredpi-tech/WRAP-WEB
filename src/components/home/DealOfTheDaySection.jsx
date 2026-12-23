import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { deal as dealConfig } from '../../config/deal';
import { formatINR } from '../../lib/currency';
import './DealOfTheDaySection.css';

/** Splits "₹3,999" into ["₹", "3", ",999"] so the first digit can hide behind the "?" tile. */
function splitPrice(amount) {
  const text = formatINR(amount);
  const i = text.search(/\d/);
  if (i < 0) return [text, '', ''];
  return [text.slice(0, i), text[i], text.slice(i + 1)];
}

/**
 * "Deal of the day" banner: a shop on a street at night with its shutter half
 * down over the deal. The price's first digit is hidden; lifting the shutter
 * (tap the shutter, the "?" or the button) rolls it up and reveals the price.
 * The street is two flat pictures (shutter down / up) and the shutter one more;
 * the product photo, square on white, is the lit shop window.
 */
export function DealOfTheDaySection({ dealData }) {
  const [open, setOpen] = useState(false);
  const product = dealData?.product;
  if (!product) return null;

  const { sellingPrice, mrp, savings } = dealData;
  const photo = product.image_url || product.primary_image;
  const availableStock = Number(product.available_stock ?? product.current_stock ?? 0);
  const productUrl = `/product/${product.id}`;
  const [symbol, digit, rest] = splitPrice(sellingPrice);
  const lift = () => setOpen(true);

  return (
    <section aria-labelledby="deal-of-the-day-title" className="w-full bg-[#FAFAF9] py-8 sm:py-10 lg:py-12">
      <div className="w-full max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8">
        <div className={`dd ${open ? 'dd-open' : ''}`}>
          <div className="dd-scene">
            <img className="dd-room" src="/deal/street.webp" alt="" width="1824" height="840" loading="lazy" draggable="false" />
            <img className="dd-room dd-closed" src="/deal/street-shut.webp" alt="" width="1824" height="840" loading="lazy" draggable="false" />
            <span className="dd-glow" aria-hidden="true" />
            {photo && (
              <Link to={productUrl} tabIndex={-1} aria-hidden="true" className="dd-win">
                <img key={product.id} src={photo} alt="" loading="lazy" draggable="false" />
              </Link>
            )}
            <button type="button" className="dd-shutter" onClick={lift} disabled={open} aria-label={dealConfig.liftText}>
              <img src="/deal/shutter.webp" alt="" width="538" height="367" loading="lazy" draggable="false" />
            </button>
          </div>
          <div className="dd-shade" aria-hidden="true" />

          <div className="dd-copy">
            <h2 id="deal-of-the-day-title" className="type-display dd-eyebrow">{dealConfig.heading || 'Deal of the day'}</h2>
            <p className="dd-name">
              <Link to={productUrl}>{product.name}</Link>
            </p>
            <p>
              {mrp > sellingPrice && <s className="dd-was">{formatINR(mrp)}</s>}
              <b className={`dd-now ${(symbol + digit + rest).length > 6 ? 'dd-long' : ''}`}>
                <span>{symbol}</span>
                <button
                  type="button"
                  className="dd-tile"
                  onClick={lift}
                  disabled={open}
                  aria-label={open ? `Today's price is ${formatINR(sellingPrice)}` : "Reveal today's price"}
                >
                  <span className="dd-turn">
                    <span className="dd-q">?</span>
                    <span className="dd-a">{open ? digit : ''}</span>
                  </span>
                </button>
                <span>{rest}</span>
              </b>
              <span className="dd-save" role="status">
                {open && savings > 0 && `You save ${formatINR(savings)}`}
                {open && availableStock > 0 && availableStock <= 5 && <em> · Only {availableStock} left</em>}
              </span>
            </p>
            {open ? (
              <Link to={productUrl} className="dd-cta">{dealConfig.buttonText || 'Shop now'}</Link>
            ) : (
              <button type="button" className="dd-cta dd-lift" onClick={lift}>{dealConfig.liftText}</button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export default DealOfTheDaySection;
