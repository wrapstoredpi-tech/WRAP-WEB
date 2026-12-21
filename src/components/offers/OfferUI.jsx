import React from 'react';
import { Gift, Sparkles } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { useProductOffer } from '../../context/OffersContext';
import { offerBadge, describeOffer } from '../../../shared/offerEngine.js';

/** Pill shown on a product photo when the product is part of a live offer. */
export function OfferBadge({ product, className = '' }) {
  const offer = useProductOffer(product);
  if (!offer) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 bg-[#B0521F] text-white text-[10px] sm:text-[11px] font-semibold px-1.5 sm:px-2 py-0.5 rounded-[4px] uppercase tracking-wider whitespace-nowrap ${className}`}
      title={describeOffer(offer)}
    >
      <Gift className="hidden sm:block w-3 h-3" aria-hidden="true" />
      {offerBadge(offer)}
    </span>
  );
}

/** Offer box on the product page, under the price. */
export function ProductOfferBanner({ product }) {
  const offer = useProductOffer(product);
  if (!offer) return null;
  return (
    <div className="flex items-start gap-3 rounded-[8px] border border-[#F1D9C9] bg-[#FDF5EF] px-3.5 py-3">
      <span className="mt-0.5 inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#B0521F] text-white shrink-0">
        <Gift className="w-4 h-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold tracking-wider uppercase text-[#B0521F]">{offerBadge(offer)}</p>
        <p className="text-[14px] font-semibold text-[#141414] leading-snug">{describeOffer(offer)}</p>
        <p className="text-[12px] text-[#6B6B6B] mt-0.5">
          Mix and match any eligible products. The saving is applied automatically in your bag.
        </p>
      </div>
    </div>
  );
}

/** "Add 1 more to unlock …" banner for the bag. Shows the closest offer only. */
export function OfferNudge({ nudges = [], className = '' }) {
  const n = nudges[0];
  if (!n) return null;
  return (
    <div className={`flex items-center gap-2.5 rounded-[6px] border border-dashed border-[#B0521F]/50 bg-[#FDF5EF] px-3.5 py-2.5 text-[13px] text-[#141414] ${className}`}>
      <Sparkles className="w-4 h-4 text-[#B0521F] shrink-0" aria-hidden="true" />
      <span>
        <span className="font-semibold">Add {n.needed} more</span> to unlock {n.message.replace(/^Add \d+ more to unlock /, '')}
      </span>
    </div>
  );
}

/** Applied-offer rows for an order summary. */
export function OfferSummaryRows({ appliedOffers = [], textSize = 'text-[14px]' }) {
  if (!appliedOffers.length) return null;
  return appliedOffers.map((o) => (
    <div key={o.offerId} className={`flex justify-between items-center text-emerald-700 font-medium ${textSize}`}>
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <Gift className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">Offer: {o.name}</span>
      </span>
      <span className="font-semibold tabular-nums shrink-0">-{formatINR(o.discount)}</span>
    </div>
  ));
}

/** Small "Offer -₹X" note under a bag line. */
export function LineOfferNote({ amount }) {
  if (!(amount > 0)) return null;
  return (
    <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
      <Gift className="w-3 h-3" aria-hidden="true" />
      Offer saving {formatINR(amount)}
    </p>
  );
}
