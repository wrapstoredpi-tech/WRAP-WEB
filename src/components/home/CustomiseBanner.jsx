import React from 'react';
import { Link } from 'react-router-dom';
import { useProductsContext } from '../../context/ProductsContext';
import { formatINR } from '../../lib/currency';
import { CameraCutout } from '../case/CameraCutout';

const STEPS = ['Pick model', 'Upload photo', 'We print & ship'];

const SIDE_BUTTON = 'absolute w-[3px] rounded-[2px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]';

/**
 * A printed case with a real photo on its back, drawn like the live preview on
 * /customise (metal frame, camera cut-out, gloss) so the banner shows the product.
 */
function PrintedCase({ photo, alt, layout, className = '' }) {
  return (
    <div className={`relative w-[118px] sm:w-[148px] lg:w-[172px] aspect-[71.5/146.7] ${className}`}>
      <span className={`${SIDE_BUTTON} -left-[2px] top-[18%] h-[5%]`} aria-hidden="true" />
      <span className={`${SIDE_BUTTON} -left-[2px] top-[26%] h-[9%]`} aria-hidden="true" />
      <span className={`${SIDE_BUTTON} -right-[2px] top-[28%] h-[13%]`} aria-hidden="true" />

      {/* Metal frame of the case */}
      <div className="absolute inset-0 rounded-[24px] sm:rounded-[30px] lg:rounded-[34px] shadow-[0_34px_60px_-18px_rgba(0,0,0,0.7),0_8px_18px_-8px_rgba(0,0,0,0.5)] bg-[linear-gradient(100deg,#8E8F93_0%,#E9E9EB_6%,#B5B6BA_14%,#F2F2F4_45%,#C6C7CA_78%,#EDEDEF_92%,#86878B_100%)]">
        <div className="absolute inset-[2px] rounded-[22px] sm:rounded-[28px] lg:rounded-[32px] shadow-[inset_0_1px_1px_rgba(255,255,255,0.9),inset_0_-1px_2px_rgba(0,0,0,0.25)]" />
      </div>

      {/* Printed back */}
      <div className="absolute inset-[5px] sm:inset-[6px] lg:inset-[7px] rounded-[19px] sm:rounded-[24px] lg:rounded-[28px] overflow-hidden bg-[#2A2438] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)]">
        <img
          src={photo}
          alt={alt}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover select-none"
        />
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.30)_0%,rgba(255,255,255,0)_38%,rgba(255,255,255,0)_70%,rgba(255,255,255,0.10)_100%)]" />
        <CameraCutout layout={layout} />
      </div>
    </div>
  );
}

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
          data-reveal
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
            <PrintedCase photo="/customise/print-dog.webp" alt="" layout="iphone-pro" className="-rotate-6" />
            <PrintedCase photo="/customise/print-beach.webp" alt="" layout="iphone-17-pro" className="rotate-[8deg] translate-y-4" />
            <span className="absolute bottom-[22px] left-[22px] lg:left-auto lg:bottom-[34px] lg:right-[40px] rounded-[12px] bg-white text-[#141414] px-3 py-2 text-[12px] font-semibold shadow-[0_10px_30px_rgba(0,0,0,0.3)]">
              📷 Your photo here
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
