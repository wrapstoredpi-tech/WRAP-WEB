import React from 'react';
import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { useFavorites } from '../../context/FavoritesContext';
import { OfferBadge } from '../offers/OfferUI';

function PickCard({ product }) {
  const { isFavorite, toggleFavorite } = useFavorites();
  const isFav = isFavorite(product.id);
  const soldOut = product.stock_status === 'OUT_OF_STOCK' || (product.available_stock ?? product.current_stock ?? 0) <= 0;
  const mrp = product.mrp || 0;
  const url = `/product/${product.id}`;

  return (
    <Link to={url} data-reveal className="group block text-center">
      <div className="relative aspect-[4/5] rounded-[16px] overflow-hidden bg-[#F2F2F1] transition-shadow duration-300 group-hover:shadow-[0_22px_40px_-24px_rgba(20,20,20,0.45)]">
        <div className="absolute top-2.5 left-2.5 right-11 z-10 flex pointer-events-none">
          {soldOut ? (
            <span className="bg-white text-[#141414] text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-[4px] uppercase tracking-wider">Sold out</span>
          ) : (
            <OfferBadge product={product} />
          )}
        </div>
        <img
          src={product.image_url}
          alt={product.name}
          loading="lazy"
          className={`w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06] ${soldOut ? 'opacity-50' : ''}`}
        />
        <button
          type="button"
          aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
          onClick={(e) => {
            e.preventDefault();
            toggleFavorite(product.id, { returnUrl: url });
          }}
          className="absolute top-2 right-2 z-10 w-8 h-8 rounded-full bg-white flex items-center justify-center shadow-2xs cursor-pointer"
        >
          <Heart className={`w-4 h-4 ${isFav ? 'fill-[#B0521F] text-[#B0521F]' : 'text-[#141414]'}`} />
        </button>
      </div>
      <h3 className="mt-3 px-1 text-[13px] sm:text-[14px] font-medium text-[#141414] leading-snug truncate group-hover:text-[#B0521F] transition-colors" title={product.name}>
        {product.name}
      </h3>
      <p className="mt-0.5 flex items-baseline justify-center gap-1.5 tabular-nums">
        <span className="text-[14px] sm:text-[15px] font-semibold text-[#141414]">{formatINR(product.selling_price)}</span>
        {mrp > product.selling_price && (
          <span className="text-[12px] sm:text-[13px] text-[#6B6B6B] line-through">{formatINR(mrp)}</span>
        )}
      </p>
    </Link>
  );
}

/** Hand-picked products. Renders nothing when no product is selected. */
export function MostWantedSection({ title = 'Most Wanted', products = [], viewAllTo = '/?view=all' }) {
  if (products.length === 0) return null;
  return (
    <section aria-label={title} className="w-full bg-white border-b border-[#E7E5E0] select-none">
      <div className="w-full max-w-[1280px] mx-auto py-10 md:py-14">
        <h2 className="type-display type-section text-center text-[#141414] mb-6 md:mb-8">{title}</h2>
        <div className="flex gap-3 sm:gap-4 lg:gap-5 overflow-x-auto snap-x snap-mandatory scroll-px-4 md:scroll-px-8 no-scrollbar px-4 md:px-8 pb-1">
          {products.slice(0, 6).map((p) => (
            <div key={p.id} className="snap-start shrink-0 w-[42vw] sm:w-[28vw] lg:w-auto lg:flex-1 lg:min-w-0">
              <PickCard product={p} />
            </div>
          ))}
        </div>
        <div className="mt-7 md:mt-9 flex justify-center">
          <Link to={viewAllTo} className="inline-flex items-center justify-center min-h-[46px] px-8 rounded-full bg-[#141414] hover:bg-[#2A2A2A] text-white text-[14px] font-semibold transition-colors">
            View all
          </Link>
        </div>
      </div>
    </section>
  );
}

export default MostWantedSection;
