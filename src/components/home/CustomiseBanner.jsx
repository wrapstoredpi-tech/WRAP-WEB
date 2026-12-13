import React from 'react';
import { Link } from 'react-router-dom';
import { useProductsContext } from '../../context/ProductsContext';
import { formatINR } from '../../lib/currency';

const STEPS = ['Pick model', 'Upload photo', 'We print & ship'];

/** A stylised phone with a printed back, used as artwork in the banner. */
function PhoneArt({ printStyle, className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`relative w-[120px] h-[240px] sm:w-[150px] sm:h-[300px] lg:w-[170px] lg:h-[340px] rounded-[26px] sm:rounded-[32px] lg:rounded-[34px] bg-[#0D0D0D] p-[6px] lg:p-[7px] shadow-[0_30px_60px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.12)] ${className}`}
    >
      <div className="w-full h-full rounded-[21px] sm:rounded-[27px] lg:rounded-[28px]" style={printStyle} />
      <div className="absolute top-[13px] left-[13px] lg:top-[18px] lg:left-[18px] w-[46px] h-[46px] lg:w-[64px] lg:h-[64px] rounded-[13px] lg:rounded-[18px] bg-[#141414]/85 grid grid-cols-2 gap-[5px] lg:gap-[6px] p-[6px] lg:p-[8px]">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="rounded-full border-2 border-[#333]"
            style={{ background: 'radial-gradient(circle, #335 0%, #111 60%)' }}
          />
        ))}
      </div>
    </div>
  );
}

const PRINT_LANDSCAPE = {
  background:
    'radial-gradient(circle at 50% 38%, #FFE29A 0 14%, transparent 15%), linear-gradient(180deg, #7FD1E8 0%, #B9E4C9 55%, #3E8E7E 56%, #245E55 100%)',
};
const PRINT_SUNSET = { background: 'linear-gradient(160deg, #F7C59F, #E8743B 45%, #5B2A86)' };

/**
 * Home page promo for the build-your-own case page (/customise).
 * Price and MRP come from the CUSTOM-CASE product row, so admin edits show here.
 */
export function CustomiseBanner() {
  const { customCaseProduct: product } = useProductsContext();
  const price = Number(product?.selling_price) || 0;
  const mrp = Number(product?.raw_mrp || product?.mrp) || 0;

  return (
    <section aria-labelledby="customise-banner-title" className="w-full pb-4 md:pb-8">
      <div className="w-full max-w-[1280px] mx-auto px-4 md:px-8">
        <div
          className="relative overflow-hidden rounded-[20px] text-white grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] lg:min-h-[360px]"
          style={{ background: 'radial-gradient(120% 140% at 85% 30%, #3B2A5E 0%, #1B1630 45%, #121212 100%)' }}
        >
          <div className="px-6 pt-8 pb-2 sm:px-10 lg:px-14 lg:py-12 flex flex-col justify-center">
            <span className="text-[12px] tracking-[0.1em] uppercase text-[#C9B8FF] font-semibold">
              New · Build your own
            </span>
            <h2
              id="customise-banner-title"
              className="mt-2.5 font-['Bebas_Neue',Inter,sans-serif] uppercase text-[46px] sm:text-[56px] lg:text-[64px] leading-[0.95] tracking-[0.005em]"
            >
              Your photo.
              <br />
              Your case.
            </h2>
            <p className="mt-3 text-[15px] leading-[1.5] text-white/80 max-w-[440px]">
              Upload any photo, pick your phone model and we print it on a premium case made just for you.
            </p>
            <ol className="mt-5 flex flex-wrap gap-x-[18px] gap-y-2 text-[12px] sm:text-[13px] text-white/85">
              {STEPS.map((step, i) => (
                <li key={step} className="flex items-center">
                  <span className="inline-flex w-[22px] h-[22px] mr-1.5 rounded-full bg-white text-[#141414] text-[12px] font-semibold items-center justify-center">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
            <div className="mt-6 flex items-center gap-4 flex-wrap">
              <Link
                to="/customise"
                className="inline-flex items-center justify-center whitespace-nowrap rounded-full bg-white text-[#141414] px-5 sm:px-7 py-3 text-[14px] sm:text-[15px] font-semibold shadow-sm hover:bg-[#F0EFEC] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#1B1630]"
              >
                Start customising →
              </Link>
              {price > 0 && (
                <span className="text-[22px] font-bold tabular-nums">
                  {formatINR(price)}
                  {mrp > price && (
                    <span className="ml-1.5 text-[14px] font-normal text-white/60 line-through">{formatINR(mrp)}</span>
                  )}
                </span>
              )}
            </div>
          </div>

          <Link
            to="/customise"
            tabIndex={-1}
            aria-hidden="true"
            className="relative flex items-center justify-center gap-[22px] pt-5 pb-8 lg:py-0"
          >
            <PhoneArt printStyle={PRINT_LANDSCAPE} className="-rotate-6" />
            <PhoneArt printStyle={PRINT_SUNSET} className="rotate-[8deg] translate-y-4" />
            <span className="absolute bottom-[22px] left-[22px] lg:left-auto lg:bottom-[34px] lg:right-[40px] rounded-[12px] bg-white text-[#141414] px-3 py-2 text-[12px] font-semibold shadow-[0_10px_30px_rgba(0,0,0,0.3)]">
              📷 Your photo here
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
