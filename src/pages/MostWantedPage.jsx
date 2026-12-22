import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { ProductCard } from '../components/home/ProductCard';
import { formatINR } from '../lib/currency';
import { useMostWanted } from '../lib/mostWanted';
import { setPageMeta } from '../lib/seo';
import { isSoldOut } from '../../shared/mostWanted.js';

/** ProductCard hides sold-out items, but a picked product stays listed here as sold out. */
function SoldOutCard({ product }) {
  return (
    <Link
      to={`/product/${product.id}`}
      className="flex flex-col h-full bg-white border border-[#E7E5E0] hover:border-[#141414] rounded-[12px] overflow-hidden transition-colors"
    >
      <span className="relative block aspect-square bg-[#F4F3F0]">
        <img src={product.image_url} alt={product.name} loading="lazy" className="w-full h-full object-cover opacity-50" />
        <span className="absolute top-2 left-2 bg-[#141414] text-white text-[10px] sm:text-[11px] font-semibold px-2 py-0.5 rounded-[4px] uppercase tracking-wider">
          Sold out
        </span>
      </span>
      <span className="block p-2 sm:p-2.5">
        <span className="block truncate text-[12px] sm:text-[13px] font-medium text-[#141414]">{product.name}</span>
        <span className="block mt-1.5 text-[13px] sm:text-[14px] font-semibold text-[#6B6B6B] tabular-nums">{formatINR(product.selling_price)}</span>
      </span>
    </Link>
  );
}

export function MostWantedPage() {
  const { title, tagline, picks, isLoading } = useMostWanted();

  useEffect(() => {
    setPageMeta({ title: `${title} | WrapStore`, description: 'Hand-picked phone cases and accessories from WrapStore.' });
  }, [title]);

  return (
    <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 md:px-8 py-8 sm:py-12">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-[#6B6B6B] mb-4">
        <Link to="/" className="hover:text-[#141414]">Home</Link>
        <ChevronRight className="w-3 h-3" />
        <span className="font-semibold text-[#141414]">{title}</span>
      </nav>
      <h1 className="type-display type-page text-[#141414]">{title}</h1>
      {tagline && <p className="mt-1.5 text-[15px] text-[#5A5A5A]">{tagline}</p>}

      {picks.length > 0 ? (
        <div className="mt-6 sm:mt-8 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
          {picks.map(({ product }) =>
            isSoldOut(product) ? (
              <SoldOutCard key={product.id} product={product} />
            ) : (
              <ProductCard key={product.id} product={product} />
            )
          )}
        </div>
      ) : isLoading ? (
        <div className="mt-8 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5" aria-label="Loading products">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="aspect-[3/4] rounded-[12px] bg-[#F0EFEC] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="mt-10">
          <p className="text-[15px] text-[#5A5A5A]">Nothing is listed here right now.</p>
          <Link to="/?view=all" className="mt-4 inline-flex items-center min-h-[46px] px-6 rounded-full bg-[#141414] text-white text-[14px] font-semibold">
            Shop all products
          </Link>
        </div>
      )}
    </main>
  );
}

export default MostWantedPage;
