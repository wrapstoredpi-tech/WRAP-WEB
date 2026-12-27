import React, { useState } from 'react';
import { SlidersHorizontal, ArrowUpDown, X } from 'lucide-react';
import { ProductCard } from './ProductCard';
import { CATEGORY_PILLS } from './FeaturedProductsSection';

export function ProductGrid({
  products = [],
  title = 'All Products',
  searchQuery = '',
  breadcrumb,
  isLoading = false,
  sortBy = 'newest',
  onSortChange,
  onOpenMobileFilters,
  activeFilterCount = 0,
  filters = {},
  onFilterChange,
  onResetFilters,
  showCategoryPills = false,
  categoryPillFilter = 'all',
  onCategoryPillChange,
}) {
  const [displayCount, setDisplayCount] = useState(12);

  // Collect active filter tags for one-click removal
  const activeTags = [];

  if (filters.brand && filters.brand !== 'All Brands' && filters.brand !== '') {
    activeTags.push({
      key: 'brand',
      label: `Brand: ${filters.brand}`,
      onRemove: () => {
        onFilterChange('brand', 'All Brands');
        onFilterChange('selectedModel', []);
      },
    });
  }

  if (filters.series) {
    activeTags.push({
      key: 'series',
      label: `Series: ${filters.series}`,
      onRemove: () => onFilterChange('series', ''),
    });
  }

  const activeModels = Array.isArray(filters.selectedModel)
    ? filters.selectedModel
    : filters.selectedModel
    ? filters.selectedModel.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  activeModels.forEach((m) => {
    activeTags.push({
      key: `model-${m}`,
      label: `Model: ${m}`,
      onRemove: () => {
        const updated = activeModels.filter((item) => item !== m);
        onFilterChange('selectedModel', updated);
      },
    });
  });

  const activeCount = activeFilterCount || activeTags.length;

  if (filters.subcategory && filters.subcategory !== 'All Types' && filters.subcategory !== 'All') {
    activeTags.push({
      key: 'subcategory',
      label: `Type: ${filters.subcategory}`,
      onRemove: () => onFilterChange('subcategory', 'All Types'),
    });
  }

  if (filters.priceRange && filters.priceRange !== 'All Prices') {
    activeTags.push({
      key: 'priceRange',
      label: `Price: ${filters.priceRange}`,
      onRemove: () => onFilterChange('priceRange', 'All Prices'),
    });
  }

  if (filters.inStockOnly) {
    activeTags.push({
      key: 'inStockOnly',
      label: 'In-stock only',
      onRemove: () => onFilterChange('inStockOnly', false),
    });
  }

  if (filters.selectedColor) {
    activeTags.push({
      key: 'selectedColor',
      label: `Colour: ${filters.selectedColor}`,
      onRemove: () => onFilterChange('selectedColor', ''),
    });
  }

  const visibleProducts = products.slice(0, displayCount);
  const hasMore = displayCount < products.length;

  const handleLoadMore = () => {
    setDisplayCount((prev) => prev + 12);
  };

  return (
    <div className="w-full space-y-5">
      {/* Optional Breadcrumb */}
      {breadcrumb && (
        <nav aria-label="Breadcrumb" className="text-[12px] text-[#6B6B6B]">
          {breadcrumb}
        </nav>
      )}

      {/* Page Title (Mobile: displayed naturally above the sticky bar) */}
      <div className="lg:hidden pb-1">
        <h1 className="type-display type-page text-[24px] sm:text-[28px] font-semibold text-[#141414] tracking-[-0.01em]">
          {title} <span className="text-[15px] sm:text-[16px] font-normal text-[#6B6B6B]">({products.length})</span>
        </h1>
      </div>

      {/* Sticky Filters & Sort Controls Bar (Keeps fixed at the top when scrolling) */}
      <div className="sticky top-[var(--header-offset,0px)] z-30 transition-[top,box-shadow] duration-300 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0 py-2 sm:py-2.5 bg-[#FAFAF9]/95 backdrop-blur-md">
        <div className="flex items-center justify-between gap-3 w-full bg-white border border-[#E5E5E3] rounded-[6px] p-2.5 sm:p-3 shadow-2xs">
          {/* Desktop Left: Title with product count */}
          <div className="hidden lg:block">
            <h1 className="type-display type-page text-[20px] xl:text-[22px] font-semibold text-[#141414] tracking-[-0.01em]">
              {title} <span className="text-[14px] font-normal text-[#6B6B6B]">({products.length})</span>
            </h1>
          </div>

          {/* Mobile Filter Button */}
          <button
            type="button"
            onClick={onOpenMobileFilters}
            className="lg:hidden min-h-[42px] px-4 rounded-[6px] border border-[#E5E5E3] bg-white text-[14px] font-semibold text-[#141414] flex items-center gap-2 hover:bg-[#F5F4F0] transition-colors cursor-pointer"
            aria-label="Open filters"
          >
            <SlidersHorizontal className="w-4 h-4 text-[#141414]" />
            <span>Filters</span>
            {activeCount > 0 && (
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-[#B0521F] text-white leading-none">
                {activeCount}
              </span>
            )}
          </button>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-2">
            <label htmlFor="sort-dropdown" className="text-[13px] sm:text-[14px] text-[#6B6B6B] shrink-0 font-medium">
              Sort:
            </label>
            <div className="relative">
              <select
                id="sort-dropdown"
                value={sortBy}
                onChange={(e) => onSortChange && onSortChange(e.target.value)}
                className="bg-white border border-[#E5E5E3] rounded-[6px] pl-3 pr-8 py-2 min-h-[42px] text-[13px] sm:text-[14px] font-medium text-[#141414] focus:outline-none focus:border-[#141414] appearance-none cursor-pointer"
              >
                <option value="newest">Newest</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="discount">Discount</option>
                <option value="in_stock">In Stock First</option>
              </select>
              <ArrowUpDown className="w-3.5 h-3.5 text-[#6B6B6B] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>
      </div>

      {/* Category Filter Pills (between Featured Products (9) / controls bar and product tiles) */}
      {showCategoryPills && (
        <div className="w-full overflow-hidden pt-1 pb-1">
          <div
            role="tablist"
            aria-label="Filter featured products by category"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth py-1 w-full"
          >
            {CATEGORY_PILLS.map((pill) => {
              const isActive = (categoryPillFilter || 'all') === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onCategoryPillChange && onCategoryPillChange(pill.id)}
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
        </div>
      )}

      {/* Active filters as removable chips above grid */}
      {activeTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1 animate-fade-in">
          {activeTags.map((tag) => (
            <span
              key={tag.key}
              className="inline-flex items-center gap-1.5 px-3 py-1 bg-white border border-[#E5E5E3] rounded-[6px] text-[12px] text-[#141414]"
            >
              <span>{tag.label}</span>
              <button
                type="button"
                onClick={tag.onRemove}
                className="hover:text-[#B0521F] p-0.5 cursor-pointer"
                aria-label={`Remove filter ${tag.label}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}

          <button
            type="button"
            onClick={onResetFilters}
            className="text-[12px] font-semibold text-[#B0521F] hover:underline ml-2 cursor-pointer"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Grid of Cards: 2 columns mobile, 3 tablet, 3-4 desktop */}
      {visibleProducts.length > 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-6 pt-2">
          {visibleProducts.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      ) : (
        <div className="py-16 text-center bg-white rounded-[6px] border border-[#E5E5E3] p-8 space-y-3">
          <p className="text-[16px] font-semibold text-[#141414]">
            {searchQuery && activeTags.length === 0 ? `Nothing found for "${searchQuery}"` : 'No products match the selected filters.'}
          </p>
          <p className="text-[14px] text-[#6B6B6B]">
            {searchQuery && activeTags.length === 0
              ? 'Try fewer words, such as your phone model or a colour.'
              : 'Try adjusting your device model or clearing some filters.'}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onResetFilters}
              className="min-h-[44px] px-5 py-2 bg-[#141414] text-white text-[14px] font-semibold rounded-[6px]"
            >
              {searchQuery && activeTags.length === 0 ? 'See all products' : 'Reset Filters'}
            </button>
          </div>
        </div>
      )}

      {/* Load More at bottom */}
      {hasMore && (
        <div className="pt-8 text-center">
          <button
            type="button"
            onClick={handleLoadMore}
            className="min-h-[44px] px-8 py-2.5 bg-white border border-[#E5E5E3] hover:border-[#141414] text-[14px] font-semibold text-[#141414] rounded-[6px] transition-colors"
          >
            Load more ({products.length - displayCount} remaining)
          </button>
        </div>
      )}
    </div>
  );
}

export default ProductGrid;
