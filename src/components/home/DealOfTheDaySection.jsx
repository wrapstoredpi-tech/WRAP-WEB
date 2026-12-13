import React from 'react';
import { Link } from 'react-router-dom';
import { deal as dealConfig } from '../../config/deal';
import { formatINR } from '../../lib/currency';

const FALLBACK_LINE = "Today's pick at WrapStore. Grab it at the deal price while stock lasts.";

function firstSentences(text, max = 160) {
  const clean = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '));
  return lastStop > 60 ? cut.slice(0, lastStop + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/**
 * Full-width "Deal of the day" banner.
 * Photo fills the right side, a soft grey wash with a light beam sits on the left,
 * copy and a white pill button sit bottom-left (mobile: photo on top, copy over a dark fade).
 */
export function DealOfTheDaySection({ dealData }) {
  if (!dealData || !dealData.product) return null;

  const { product, sellingPrice, mrp, percentOff, savings } = dealData;
  const availableStock = Number(product.available_stock ?? product.current_stock ?? 0);
  const photoSrc = dealConfig.image || product.image_url || product.primary_image;
  const productUrl = `/product/${product.id}`;
  const line = dealConfig.shortLine || firstSentences(product.description) || FALLBACK_LINE;

  return (
    <section aria-labelledby="deal-of-the-day-title" className="w-full bg-[#FAFAF9] py-8 sm:py-10 lg:py-12">
      <div className="w-full max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8">
        <div className="relative w-full overflow-hidden rounded-[8px] bg-[#282827] lg:bg-[#4A4A48] min-h-[560px] sm:min-h-[520px] lg:min-h-[480px] isolate">
          {/* Product photo: right side on desktop, top on mobile */}
          <Link
            to={productUrl}
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[62%] lg:h-full lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[64%] block"
          >
            {photoSrc ? (
              <img
                src={photoSrc}
                alt=""
                loading="lazy"
                className="w-full h-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : null}
          </Link>

          {/* Desktop: grey wash fading into the photo */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 hidden lg:block"
            style={{
              background:
                'linear-gradient(90deg, #4A4A48 0%, #4A4A48 38%, rgba(74,74,72,0.85) 48%, rgba(74,74,72,0.45) 60%, rgba(74,74,72,0.12) 72%, rgba(74,74,72,0) 82%)',
            }}
          />
          {/* Mobile: dark fade under the copy */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 lg:hidden"
            style={{
              background:
                'linear-gradient(180deg, rgba(40,40,39,0) 22%, rgba(40,40,39,0.55) 40%, rgba(40,40,39,0.92) 54%, #282827 62%)',
            }}
          />
          {/* Light beam from the top left */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-10 w-[70%] h-[140%] opacity-60 mix-blend-screen"
            style={{
              background:
                'linear-gradient(115deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.10) 22%, rgba(255,255,255,0) 45%)',
            }}
          />
          {/* Bottom shade so white text stays readable */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 hidden lg:block"
            style={{ background: 'linear-gradient(0deg, rgba(20,20,20,0.45) 0%, rgba(20,20,20,0) 100%)' }}
          />

          {/* Copy */}
          <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 lg:p-12 lg:max-w-[52%]">
            <p className="flex items-center gap-2 text-white/90 text-[12px] sm:text-[13px] font-medium italic uppercase tracking-[0.06em]">
              {dealConfig.heading || 'Deal of the day'}
              {percentOff > 0 && (
                <span className="not-italic rounded-full bg-white/15 border border-white/25 px-2 py-0.5 text-[11px] tracking-normal">
                  {percentOff}% off
                </span>
              )}
            </p>

            <h2
              id="deal-of-the-day-title"
              className="mt-2 font-['Bebas_Neue',Inter,sans-serif] uppercase text-white text-[44px] sm:text-[56px] lg:text-[68px] leading-[0.95] tracking-[0.005em] line-clamp-2"
            >
              <Link to={productUrl} className="hover:text-white/90 transition-colors">
                {product.name}
              </Link>
            </h2>

            <p className="mt-3 text-white/90 text-[14px] sm:text-[16px] leading-[1.45] max-w-[560px] line-clamp-2">
              {line}
            </p>

            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-white">
              <span className="text-[22px] sm:text-[24px] font-bold tabular-nums">{formatINR(sellingPrice)}</span>
              {mrp > sellingPrice && (
                <span className="text-[15px] text-white/70 line-through tabular-nums">{formatINR(mrp)}</span>
              )}
              {savings > 0 && (
                <span className="text-[13px] sm:text-[14px] font-medium text-white/90">You save {formatINR(savings)}</span>
              )}
              {availableStock > 0 && availableStock <= 5 && (
                <span className="text-[13px] font-semibold text-[#F2B48C]">Only {availableStock} left</span>
              )}
            </div>

            <Link
              to={productUrl}
              className="mt-5 inline-flex items-center justify-center min-h-[48px] px-8 rounded-full bg-white text-[#141414] text-[15px] sm:text-[16px] font-medium shadow-sm hover:bg-[#F0EFEC] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#282827]"
            >
              {dealConfig.buttonText || 'Shop now'}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default DealOfTheDaySection;
