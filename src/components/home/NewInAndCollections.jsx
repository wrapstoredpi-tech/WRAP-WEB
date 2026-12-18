import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { useProductsContext } from '../../context/ProductsContext';
import { usePhoneContext } from '../../context/PhoneContext';
import { groupProductsByDesign } from '../../lib/models';
import { formatINR } from '../../lib/currency';
import { ProductCard } from './ProductCard';
import { collectionNameToSlug } from '../../config/collections';
import { CollectionModelModal } from '../collection/CollectionModelModal';

export function NewInAndCollections() {
  const navigate = useNavigate();
  const { products = [], isLoading } = useProductsContext();
  const { savedPhone, selectPhone } = usePhoneContext();
  const [activePill, setActivePill] = useState('all');
  const [selectedCollectionForModal, setSelectedCollectionForModal] = useState(null);

  // Category pill horizontal scrolling controls (matching Featured Products)
  const pillContainerRef = useRef(null);
  const collectionsScrollRef = useRef(null);

  const handleCollectionsScroll = useCallback((direction) => {
    const el = collectionsScrollRef.current;
    if (!el) return;
    const distance = direction === 'left' ? -380 : 380;
    el.scrollBy({ left: distance, behavior: 'smooth' });
  }, []);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Update category scroll button visibility
  const updateScrollButtons = useCallback(() => {
    const el = pillContainerRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 4);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 4);
  }, []);

  const handleScroll = (direction) => {
    const el = pillContainerRef.current;
    if (!el) return;
    const scrollAmount = direction === 'left' ? -260 : 260;
    el.scrollBy({ left: scrollAmount, behavior: 'smooth' });
  };

  // Filter in-stock only
  const inStockProducts = useMemo(() => {
    return products.filter((p) => {
      if (!p || p.is_active === false || p.online_visible === false) return false;
      const stock = p.available_stock ?? p.current_stock ?? 0;
      return stock > 0 && p.stock_status !== 'OUT_OF_STOCK';
    });
  }, [products]);

  // Sort newest by created_at descending
  const sortedNewest = useMemo(() => {
    return [...inStockProducts].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
    );
  }, [inStockProducts]);

  // Categories partition for New In
  const newCases = useMemo(() => {
    return sortedNewest.filter((p) => {
      const cat = (p.category || '').toLowerCase();
      const sub = (p.subcategory || '').toLowerCase();
      return (
        !p.is_combo &&
        (cat.includes('case') ||
          sub.includes('iphone') ||
          sub.includes('samsung') ||
          cat.includes('mobile cases'))
      );
    });
  }, [sortedNewest]);

  const newScreen = useMemo(() => {
    return sortedNewest.filter((p) => {
      const sub = (p.subcategory || '').toLowerCase();
      const name = (p.name || '').toLowerCase();
      return (
        !p.is_combo &&
        (sub.includes('glass') ||
          sub.includes('screen') ||
          sub.includes('lens') ||
          name.includes('tempered') ||
          name.includes('protector'))
      );
    });
  }, [sortedNewest]);

  const newPower = useMemo(() => {
    return sortedNewest.filter((p) => {
      const sub = (p.subcategory || '').toLowerCase();
      const name = (p.name || '').toLowerCase();
      return (
        !p.is_combo &&
        (sub.includes('power') ||
          sub.includes('cable') ||
          sub.includes('charger') ||
          sub.includes('adapter') ||
          name.includes('power bank') ||
          name.includes('cable') ||
          name.includes('charger'))
      );
    });
  }, [sortedNewest]);

  const newWatch = useMemo(() => {
    return sortedNewest.filter((p) => {
      const sub = (p.subcategory || '').toLowerCase();
      const name = (p.name || '').toLowerCase();
      return (
        !p.is_combo &&
        (sub.includes('watch') || name.includes('strap') || name.includes('watch case'))
      );
    });
  }, [sortedNewest]);

  // Eligible filter pills (only show groups that have products)
  const availablePills = useMemo(() => {
    const list = [{ id: 'all', label: 'All', count: sortedNewest.length }];
    if (newCases.length > 0) list.push({ id: 'cases', label: 'Cases', count: newCases.length });
    if (newScreen.length > 0)
      list.push({ id: 'screen', label: 'Screen protection', count: newScreen.length });
    if (newPower.length > 0)
      list.push({ id: 'power', label: 'Power and charging', count: newPower.length });
    if (newWatch.length > 0) list.push({ id: 'watch', label: 'Watch', count: newWatch.length });
    return list;
  }, [sortedNewest, newCases, newScreen, newPower, newWatch]);

  useEffect(() => {
    const el = pillContainerRef.current;
    if (!el) return;
    updateScrollButtons();
    el.addEventListener('scroll', updateScrollButtons, { passive: true });
    window.addEventListener('resize', updateScrollButtons);
    return () => {
      el.removeEventListener('scroll', updateScrollButtons);
      window.removeEventListener('resize', updateScrollButtons);
    };
  }, [updateScrollButtons, availablePills]);

  // Selected pill products grouped by design (max 4 cards)
  const displayProducts = useMemo(() => {
    let source = sortedNewest;
    if (activePill === 'cases') source = newCases;
    else if (activePill === 'screen') source = newScreen;
    else if (activePill === 'power') source = newPower;
    else if (activePill === 'watch') source = newWatch;

    const grouped = groupProductsByDesign(source);
    return grouped.slice(0, 4);
  }, [activePill, sortedNewest, newCases, newScreen, newPower, newWatch]);

  // Helper to build custom info line for card
  const getCardInfoLine = (product) => {
    if (!product) return null;
    const siblingCount = product.allSiblings?.length || product.aggregatedColors?.length || 0;
    if (siblingCount > 1) {
      return `Available in ${siblingCount} colours`;
    }

    const models = Array.isArray(product.compatible_models)
      ? product.compatible_models.filter((m) => m && m !== 'Universal')
      : [];
    if (models.length === 1) {
      return `Fits ${models[0]}`;
    }
    if (models.length > 1) {
      return `Fits ${models[0]} to ${models[models.length - 1]}`;
    }

    if (product.subcategory_description) {
      return product.subcategory_description;
    }
    return product.subcategory || product.category || '';
  };

  // ─── Tier B: Trending Collections ──────────────────────────────────────────
  // Dynamically extract distinct collection names from products table
  const activeCollections = useMemo(() => {
    const colMap = new Map();

    inStockProducts.forEach((p) => {
      const isCase =
        !p.is_combo &&
        p.product_type !== 'combo' &&
        ((p.category || '').toLowerCase().includes('case') ||
          (p.subcategory || '').toLowerCase().includes('iphone') ||
          (p.subcategory || '').toLowerCase().includes('samsung') ||
          (p.category || '').toLowerCase().includes('mobile cases'));
      if (!isCase) return;

      const rawCol = (p.collection || '').trim();
      if (!rawCol || rawCol.toLowerCase().startsWith('combo')) return;

      const slug = collectionNameToSlug(rawCol);
      if (!colMap.has(slug)) {
        colMap.set(slug, {
          name: rawCol,
          slug,
          products: [],
        });
      }
      colMap.get(slug).products.push(p);
    });

    const neutralPalette = [
      '#F5F5F4', // Neutral soft light grey
      '#FAF1E8', // Warm subtle beige (matching Card 2 in reference image)
      '#F6F6F5', // Soft cool grey
      '#F8F4EE', // Warm light ivory
      '#F4F5F6', // Subtle stone
    ];

    let idx = 0;
    return Array.from(colMap.values()).map((col) => {
      const pList = col.products;
      const minPrice = pList.reduce(
        (min, p) => (p.selling_price && p.selling_price < min ? p.selling_price : min),
        pList[0]?.selling_price || 299
      );

      // Design count (unique designs in this collection)
      const uniqueDesigns = groupProductsByDesign(pList);
      const designCount = uniqueDesigns.length > 0 ? uniqueDesigns.length : pList.length;

      // Primary collection image: prioritize featured/real image from unique designs
      const heroProduct =
        uniqueDesigns.find((p) => p.online_featured && (p.image_url || p.images?.length > 0)) ||
        uniqueDesigns.find((p) => p.image_url && !p.image_url.includes('placeholder')) ||
        uniqueDesigns[0] ||
        pList[0];

      const primaryImg =
        heroProduct?.image_url ||
        (Array.isArray(heroProduct?.images) && heroProduct.images[0]) ||
        '/subcategories/iphone.jpg';

      const bg = neutralPalette[idx % neutralPalette.length];
      idx++;

      return {
        name: col.name,
        slug: col.slug,
        count: designCount,
        minPrice,
        image: primaryImg,
        bg,
        products: pList,
      };
    });
  }, [inStockProducts]);

  const handleCollectionClick = (col) => {
    if (savedPhone?.model) {
      navigate(`/collection/${col.slug}?model=${encodeURIComponent(savedPhone.model)}&brand=${encodeURIComponent(savedPhone.brand || 'Apple')}`);
    } else {
      setSelectedCollectionForModal(col);
    }
  };

  const handleSelectModel = (brand, model) => {
    selectPhone(brand, model);
    const colSlug = selectedCollectionForModal?.slug;
    setSelectedCollectionForModal(null);
    if (colSlug) {
      navigate(`/collection/${colSlug}?model=${encodeURIComponent(model)}&brand=${encodeURIComponent(brand)}`);
    }
  };

  // If loading and no products, show skeleton
  if (isLoading && products.length === 0) {
    return (
      <section aria-label="New in and collections" className="w-full py-10 md:py-16">
        <div className="w-full max-w-[1280px] mx-auto px-4 md:px-8">
          <div className="h-8 w-36 bg-[#EFECE6] rounded-[6px] mb-2 animate-pulse" />
          <div className="h-4 w-60 bg-[#EFECE6] rounded-[6px] mb-8 animate-pulse" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 h-[380px]">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="bg-[#EFECE6] rounded-[12px] animate-pulse" />
            ))}
          </div>
        </div>
      </section>
    );
  }

  // Hide if no products
  if (displayProducts.length === 0 && activeCollections.length === 0) {
    return null;
  }

  return (
    <section aria-label="New in and trending collections" className="w-full select-none py-10 md:py-16">
      <div className="w-full max-w-[1280px] mx-auto px-4 md:px-8">
        {/* ─── TIER A: NEW IN ──────────────────────────────────────────────── */}
        <div>
          {/* Header */}
          <div className="mb-6">
            <div>
              <h2 className="type-display type-section text-[26px] sm:text-[30px] font-semibold text-[#141414] tracking-[-0.025em] leading-tight">
                New in
              </h2>
              <p className="text-[14px] sm:text-[15px] text-[#5A5A5A] mt-1">
                The latest drops, sorted the way you shop.
              </p>
            </div>
          </div>

          {/* Category Filter Bar with Horizontal Carousel Controls (matching Featured Products) */}
          {availablePills.length > 1 && (
            <div className="relative mb-6 sm:mb-8 flex items-center gap-3 min-w-0 w-full overflow-hidden">
              <div
                ref={pillContainerRef}
                role="tablist"
                aria-label="New in categories"
                className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth py-1 min-w-0 flex-1"
              >
                {availablePills.map((pill) => {
                  const isActive = activePill === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActivePill(pill.id)}
                      className={`px-4 sm:px-5 py-2 rounded-full font-sans text-[13px] sm:text-[14px] whitespace-nowrap transition-all duration-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#141414] focus:ring-offset-2 ${
                        isActive
                          ? 'bg-[#141414] text-white font-medium shadow-sm'
                          : 'bg-[#EFEFEB] text-[#4A4A4A] hover:bg-[#E5E3DD] hover:text-[#141414] font-medium'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {/* Scroll buttons */}
              <div className="hidden sm:flex items-center gap-1.5 shrink-0 pl-1">
                <button
                  type="button"
                  onClick={() => handleScroll('left')}
                  disabled={!canScrollLeft}
                  aria-label="Scroll categories left"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${
                    canScrollLeft
                      ? 'bg-[#EFEFEB] hover:bg-[#E5E3DD] text-[#4A4A4A] active:scale-90 cursor-pointer'
                      : 'bg-[#F5F5F3] text-[#B0AEA8] opacity-40 cursor-not-allowed'
                  }`}
                >
                  <ChevronLeft className="w-4 h-4 stroke-[2.2]" />
                </button>
                <button
                  type="button"
                  onClick={() => handleScroll('right')}
                  disabled={!canScrollRight}
                  aria-label="Scroll categories right"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 ${
                    canScrollRight
                      ? 'bg-[#EFEFEB] hover:bg-[#E5E3DD] text-[#4A4A4A] active:scale-90 cursor-pointer'
                      : 'bg-[#F5F5F3] text-[#B0AEA8] opacity-40 cursor-not-allowed'
                  }`}
                >
                  <ChevronRight className="w-4 h-4 stroke-[2.2]" />
                </button>
              </div>
            </div>
          )}

          {/* Horizontal Scrollable Row */}
          <div
            className="flex items-stretch gap-3 sm:gap-4 overflow-x-auto scroll-smooth pb-4 pt-1.5 no-scrollbar"
            style={{ scrollSnapType: 'x mandatory' }}
          >
            {displayProducts.map((product) => (
              <div
                key={product.id}
                className="w-[180px] sm:w-[240px] lg:w-[285px] flex-shrink-0"
                style={{ scrollSnapAlign: 'start' }}
              >
                <ProductCard
                  product={product}
                  badge="New"
                  infoLine={getCardInfoLine(product)}
                />
              </div>
            ))}
          </div>
        </div>

        {/* ─── TIER B: TRENDING COLLECTIONS (72px below Tier A) ─────────────── */}
        {activeCollections.length > 0 && (
          <div className="mt-16 md:mt-[72px]">
            {/* Section Header */}
            <div className="flex items-end justify-between gap-4 mb-6 sm:mb-8">
              <div>
                <h2 className="type-display type-section text-[26px] sm:text-[30px] font-semibold text-[#141414] tracking-[-0.025em] leading-tight">
                  Trending collections
                </h2>
                <p className="text-[14px] sm:text-[15px] text-[#5A5A5A] mt-1">
                  Shop a look across every model.
                </p>
              </div>

              {/* Desktop Round Scroll Buttons */}
              <div className="hidden md:flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCollectionsScroll('left')}
                  aria-label="Scroll trending collections left"
                  className="w-10 h-10 rounded-full border border-[#E7E5E0] hover:border-[#141414] flex items-center justify-center text-[#141414] transition-colors cursor-pointer bg-white shadow-2xs hover:shadow-xs active:scale-95"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCollectionsScroll('right')}
                  aria-label="Scroll trending collections right"
                  className="w-10 h-10 rounded-full border border-[#E7E5E0] hover:border-[#141414] flex items-center justify-center text-[#141414] transition-colors cursor-pointer bg-white shadow-2xs hover:shadow-xs active:scale-95"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Collection Cards (Horizontal Scrollable Row) */}
            <div
              ref={collectionsScrollRef}
              className="flex items-stretch gap-4 md:gap-6 overflow-x-auto scroll-smooth pb-4 pt-1.5 no-scrollbar"
              style={{ scrollSnapType: 'x mandatory' }}
            >
              {activeCollections.map((col) => (
                <div
                  key={col.slug}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleCollectionClick(col)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCollectionClick(col);
                    }
                  }}
                  data-reveal
                  className="w-[280px] sm:w-[320px] md:w-[360px] flex-shrink-0 rounded-[16px] border border-[#E5E5E3] hover:border-[#141414] flex flex-col group overflow-hidden relative text-left transition-all duration-300 shadow-2xs hover:shadow-md cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#141414] focus:ring-offset-2"
                  style={{ backgroundColor: col.bg, scrollSnapAlign: 'start' }}
                  aria-label={`${col.name} collection, ${col.count} designs, starting from ${formatINR(col.minPrice)}. Click to shop now.`}
                >
                  {/* Upper Image Area: 65-70% height, edge-to-edge, object-cover */}
                  <div className="w-full h-[260px] sm:h-[280px] md:h-[300px] overflow-hidden relative bg-black/5">
                    <img
                      src={col.image}
                      alt={col.name}
                      loading="lazy"
                      className="w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-103"
                      onError={(e) => {
                        e.currentTarget.src = '/subcategories/iphone.jpg';
                      }}
                    />
                  </div>

                  {/* Compact Information Footer with subtle top divider */}
                  <div className="p-4 sm:p-5 flex items-center justify-between gap-3 border-t border-black/[0.06] mt-auto">
                    <div className="min-w-0 flex-1">
                      <h3 className="type-display type-tile-md text-[17px] sm:text-[18px] md:text-[19px] font-bold text-[#141414] tracking-[-0.015em] leading-snug truncate">
                        {col.name}
                      </h3>
                      <p className="text-[13px] sm:text-[14px] text-[#6B6B6B] mt-0.5 whitespace-nowrap">
                        {col.count} {col.count === 1 ? 'design' : 'designs'} · From {formatINR(col.minPrice)}
                      </p>
                    </div>

                    <div className="shrink-0 flex items-center gap-1 text-[13px] sm:text-[14px] font-medium text-[#141414]">
                      <span className="underline underline-offset-4 decoration-1 group-hover:decoration-2 transition-all">
                        Shop now
                      </span>
                      <span aria-hidden="true" className="inline-block transition-transform duration-200 group-hover:translate-x-1">
                        →
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modal: Ask for mobile model before showing cases */}
      <CollectionModelModal
        isOpen={Boolean(selectedCollectionForModal)}
        onClose={() => setSelectedCollectionForModal(null)}
        collection={selectedCollectionForModal}
        selectedModel={savedPhone?.model}
        onSelectModel={handleSelectModel}
      />
    </section>
  );
}

export default NewInAndCollections;
