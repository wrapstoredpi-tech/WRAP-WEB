import React, { useState, useEffect, useMemo } from 'react';
import { flyToBag } from '../../lib/motion';
import { useNavigate } from 'react-router-dom';
import {
  ShoppingBag,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Truck,
  Check,
  MessageCircle,
} from 'lucide-react';
import { useCart } from '../../context/CartContext';
import { usePurchaseSheet } from '../../context/PurchaseSheetContext';
import { useProductsContext } from '../../context/ProductsContext';
import { usePhoneContext } from '../../context/PhoneContext';
import { formatINR } from '../../lib/currency';
import { resolveColorStyle, getValidColors, isRealColor } from '../../lib/colors';
import { policies } from '../../config/policies';
import { combosOrderable, store } from '../../config/store';
import { CompleteYourSetup } from './CompleteYourSetup';
import { DeliveryEstimate } from './DeliveryEstimate';
import { ProductOfferBanner } from '../offers/OfferUI';
import { ProductAccordions } from './ProductAccordions';

/**
 * Helper to extract a human-friendly variant / pattern label
 * e.g. "Tribal Truck art pattern Magsafe Case Pattern 1" -> "Pattern 1"
 * e.g. "Tribal Truck art pattern Magsafe Case - Pattern 2" -> "Pattern 2"
 */
export function getVariantLabel(variant, collectionName = '', allVariants = []) {
  if (!variant?.name) return 'Variant';

  const name = variant.name.trim();

  // 1. Explicit "Pattern X" match
  const patternMatch = name.match(/Pattern\s*(\d+|[A-Za-z0-9]+)/i);
  if (patternMatch) {
    return `Pattern ${patternMatch[1]}`;
  }

  // 2. Dash suffix match: "Case - Floral" or "Case - Matte Black"
  const dashMatch = name.match(/[-–—]\s*([^–—]+)$/);
  if (dashMatch && dashMatch[1].trim().length <= 25) {
    return dashMatch[1].trim();
  }

  // 3. Strip common prefix if all variants share one
  if (Array.isArray(allVariants) && allVariants.length > 1) {
    const names = allVariants.map((v) => (v.name || '').trim());
    let prefix = names[0];
    for (let i = 1; i < names.length; i++) {
      while (!names[i].toLowerCase().startsWith(prefix.toLowerCase()) && prefix.length > 0) {
        prefix = prefix.slice(0, -1);
      }
    }
    if (prefix.trim().length >= 4) {
      const suffix = name.slice(prefix.length).replace(/^[-–—\s,]+/, '').trim();
      if (suffix.length > 0 && suffix.length <= 25) {
        return suffix;
      }
    }
  }

  // 4. Collection name suffix
  if (collectionName) {
    const colRegex = new RegExp(collectionName, 'i');
    const withoutCol = name.replace(colRegex, '').replace(/^[-–—\s,]+|[-–—\s,]+$/g, '').trim();
    if (withoutCol && withoutCol.length <= 25) {
      return withoutCol;
    }
  }

  // 5. Fallback: last 2 words
  const words = name.split(/\s+/);
  if (words.length > 3) {
    return words.slice(-2).join(' ');
  }
  return name;
}

export function ProductInfoPanel({
  product,
  onAddToCart,
  buyButtonRef,
  selectedModel,
  setSelectedModel,
  modelError,
  setModelError,
  modelSelectRef,
  isModelSelected,
  needsModelSelection,
  availableModels = [],
  modelToProductMap = new Map(),
  onModelChange,
  availableColors = [],
  allProductColors = [],
  currentColor = '',
  onColorChange,
  colorAvailabilityMap = {},
  collectionVariants = [],
  onVariantChange,
  isVariantLoading = false,
}) {
  const navigate = useNavigate();
  const { products } = useProductsContext();
  const { addItem, cartItems } = useCart();
  const { openSheet } = usePurchaseSheet();
  const { selectPhone } = usePhoneContext();

  const isOutOfStock =
    product.stock_status === 'OUT_OF_STOCK' ||
    (product.available_stock !== undefined && product.available_stock === 0) ||
    (product.current_stock !== undefined && product.current_stock === 0);

  const availableQty = Math.max(0, product.available_stock ?? product.current_stock ?? 99);
  const sellingPrice = Number(product.selling_price) || 0;
  const rawMrp = Number(product.raw_mrp ?? product.mrp);
  const mrp =
    rawMrp > 0
      ? rawMrp
      : product.discount_percentage > 0
      ? Math.round(sellingPrice / (1 - product.discount_percentage / 100))
      : 0;
  const hasDiscount = mrp > sellingPrice;
  const discountPercent = hasDiscount ? Math.round(((mrp - sellingPrice) / mrp) * 100) : 0;

  const compatibleModels = product.compatible_models || [];
  const isCombo = Boolean(product?.is_combo || product?.product_type === 'combo');

  const comboItems = useMemo(() => {
    if (!isCombo) return [];
    if (Array.isArray(product?.combo_items) && product.combo_items.length > 0) {
      return product.combo_items;
    }
    if (Array.isArray(product?.items) && product.items.length > 0) {
      return product.items;
    }
    return [];
  }, [isCombo, product]);

  // ─── COLOUR SIBLINGS ────────────────────────────────────────────────────────
  // Only display colour swatches if there are genuinely 2+ different real colours
  // (e.g. Black, White, Burgundy, Pink) - never for 'Standard', 'Universal', or model variants.
  const colourSiblings = useMemo(() => {
    if (!product || isCombo) return [];

    const getProductColor = (p) => {
      const valids = getValidColors(p.color_variants || p.color);
      if (valids.length > 0 && isRealColor(valids[0])) return valids[0];
      if (p.color && isRealColor(p.color)) return p.color;
      return null;
    };

    const currentColour = getProductColor(product);
    if (!currentColour) return [];

    const currentName = (product.name || '').trim().toLowerCase();
    const currentSub = (product.subcategory || product.category || '').trim().toLowerCase();

    const matches = (products || []).filter((p) => {
      const pName = (p.name || '').trim().toLowerCase();
      const pSub = (p.subcategory || p.category || '').trim().toLowerCase();
      return pName === currentName && pSub === currentSub;
    });

    const validSiblings = matches.filter((p) => Boolean(getProductColor(p)));
    const seen = new Set();
    const distinct = [];
    validSiblings.forEach((p) => {
      const c = getProductColor(p).toLowerCase();
      if (!seen.has(c)) {
        seen.add(c);
        distinct.push(p);
      }
    });

    return distinct.length > 1 ? distinct : [];
  }, [products, product, isCombo]);

  const [isAdding, setIsAdding] = useState(false);
  const [added, setAdded] = useState(false);

  // Check if item is already in cart
  const isItemInCart = useMemo(() => {
    if (!Array.isArray(cartItems) || !product?.id) return false;
    if (needsModelSelection) {
      if (!selectedModel) return false;
      return cartItems.some(
        (item) =>
          (String(item.productId) === String(product.id) || String(item.id) === String(product.id)) &&
          String(item.selected_model) === String(selectedModel)
      );
    }
    return cartItems.some(
      (item) => String(item.productId) === String(product.id) || String(item.id) === String(product.id)
    );
  }, [cartItems, product?.id, needsModelSelection, selectedModel]);

  const showGoToCart = Boolean(added || isItemInCart);

  useEffect(() => {
    setAdded(false);
  }, [selectedModel]);

  useEffect(() => {
    if (isCombo && product?.empty_intersection) {
      console.warn(
        `[ProductInfoPanel] Combo "${product.name}" (id: ${product.id}) has an empty model intersection across its components - this combo is not available for any single phone model.`
      );
    }
  }, [isCombo, product]);

  const handleSiblingClick = (sibling) => {
    if (sibling.id === product.id) return;
    const modelQuery = selectedModel ? `?model=${encodeURIComponent(selectedModel)}` : '';
    navigate(`/product/${sibling.id}${modelQuery}`);
  };

  const handleAddToCart = () => {
    if (isOutOfStock) return;

    if (showGoToCart) {
      navigate('/cart');
      return;
    }

    if (needsModelSelection && !isModelSelected) {
      setModelError(true);
      if (modelSelectRef.current) {
        modelSelectRef.current.focus();
        modelSelectRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setIsAdding(true);
    const chosenColor = currentColor || (product.color_variants && product.color_variants[0]) || product.color || null;
    const modelToSave = (selectedModel && selectedModel.toLowerCase() !== 'universal') ? selectedModel : null;

    addItem(product, 1, modelToSave, chosenColor);

    // keep the short 'Adding' beat even when motion is off
    Promise.all([flyToBag(), new Promise((r) => setTimeout(r, 200))]).then(() => {
      setIsAdding(false);
      setAdded(true);
      openSheet({
        product,
        quantity: 1,
        selectedModel: modelToSave,
        selectedColor: chosenColor,
      });
      if (onAddToCart) {
        onAddToCart(product, 1, modelToSave, chosenColor);
      }
    });
  };

  return (
    <div className="flex flex-col space-y-6">
      
      {/* 1. Name (Poppins 600, 24px) */}
      <h1 className="type-display type-page font-sans font-semibold text-[24px] text-[#141414] leading-snug tracking-tight">
        {product.name}
      </h1>

      {/* 2. Price row (price, struck-through MRP, "N% off" in accent, "Inclusive of all taxes" muted) */}
      <div className="space-y-1">
        <div className="flex items-baseline gap-3 tabular-nums flex-wrap">
          <span className="font-sans text-[24px] font-semibold text-[#141414]">
            {formatINR(sellingPrice)}
          </span>
          {hasDiscount && (
            <span className="font-sans text-[15px] text-[#6B6B6B] line-through font-normal">
              {formatINR(mrp)}
            </span>
          )}
          {hasDiscount && (
            <span className="text-[14px] font-semibold text-[#B0521F]">
              {discountPercent}% off
            </span>
          )}
        </div>
        <p className="text-[12px] text-[#6B6B6B] font-normal">
          Inclusive of all taxes
        </p>
      </div>

      {/* 2b. Live product offer (Buy X Get Y, any N for ₹P, …) */}
      {!isCombo && <ProductOfferBanner product={product} />}

      {/* 3. The required model dropdown or Empty Intersection notice */}
      {isCombo && product.empty_intersection ? (
        <div className="p-4 bg-[#F4F3F0] border border-[#E5E5E3] rounded-[6px] text-center space-y-1">
          <p className="text-[14px] font-semibold text-[#141414]">
            This combo is not available for any single phone model
          </p>
          <p className="text-[12px] text-[#6B6B6B]">
            Its component items are configured for different phone models.
          </p>
        </div>
      ) : needsModelSelection && (
        <div className="space-y-2">
          <label
            htmlFor="phone-model-select"
            className="block text-[13px] font-medium text-[#141414]"
          >
            Select phone model <span className="text-[#B0521F]">*</span>
          </label>
          <div className="relative">
            <select
              id="phone-model-select"
              ref={modelSelectRef}
              value={selectedModel}
              onChange={(e) => {
                const newModel = e.target.value;
                setSelectedModel(newModel);
                setModelError(false);
                if (onModelChange) {
                  onModelChange(newModel);
                } else if (newModel && selectPhone) {
                  selectPhone(product.mobile_brand || 'Apple', newModel);
                }
              }}
              className={`w-full bg-white border rounded-[6px] px-3.5 py-3 min-h-[48px] text-[14px] text-[#141414] transition-all appearance-none cursor-pointer pr-10 focus:outline-none ${
                modelError
                  ? 'border-[#B0521F] ring-1 ring-[#B0521F]'
                  : 'border-[#E5E5E3] hover:border-[#141414] focus:border-[#141414]'
              }`}
            >
              <option value="">Choose your phone model</option>
              {(availableModels.length > 0 ? availableModels : compatibleModels)
                .filter((m) => m && m.trim().toLowerCase() !== 'universal')
                .map((m) => {
                const modelProduct = modelToProductMap instanceof Map ? modelToProductMap.get(m) : null;
                const isOutOfStockModel = modelProduct && (
                  modelProduct.stock_status === 'OUT_OF_STOCK' ||
                  (modelProduct.available_stock !== undefined && modelProduct.available_stock === 0) ||
                  (modelProduct.current_stock !== undefined && modelProduct.current_stock === 0)
                );
                return (
                  <option key={m} value={m}>
                    {m}{isOutOfStockModel ? ' (Out of stock)' : ''}
                  </option>
                );
              })}
            </select>
            <ChevronDown className="w-4 h-4 text-[#6B6B6B] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {isModelSelected ? (
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#141414] pt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#141414]" />
              <span>Compatible with {selectedModel}</span>
            </div>
          ) : modelError ? (
            <p className="text-[12px] text-[#B0521F] font-normal pt-0.5">
              Please choose your phone model to add to bag.
            </p>
          ) : (
            <p className="text-[12px] text-[#6B6B6B] font-normal pt-0.5">
              Choose your model to add to bag
            </p>
          )}
        </div>
      )}

      {/* 3B. VARIANT / PATTERN TILES (DailyObjects Style) - only shown when phone model is selected and 2+ variants exist */}
      {!isCombo && isModelSelected && selectedModel && collectionVariants.length > 1 && (
        <div className="space-y-2.5 pt-0.5">
          <div className="flex items-center justify-between text-[13px]">
            <div className="flex items-center gap-2">
              <span className="text-[#6B6B6B] uppercase tracking-wider text-[11px] font-semibold">
                Variant:
              </span>
              <span className="font-semibold text-[#141414]">
                {getVariantLabel(product, product.collection, collectionVariants)}
              </span>
            </div>
            <span className="text-[12px] text-[#6B6B6B]">
              {collectionVariants.length} designs available
            </span>
          </div>

          <div className="flex items-start gap-3 flex-wrap">
            {collectionVariants.map((variant) => {
              const isCurrent = String(variant.id) === String(product.id);
              const label = getVariantLabel(variant, product.collection, collectionVariants);
              const thumbImg =
                variant.image_url ||
                (Array.isArray(variant.images) && variant.images[0]) ||
                '/subcategories/iphone.jpg';

              const isVariantOutOfStock =
                variant.stock_status === 'OUT_OF_STOCK' ||
                (variant.available_stock !== undefined && variant.available_stock === 0) ||
                (variant.current_stock !== undefined && variant.current_stock === 0);

              return (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => {
                    if (onVariantChange) {
                      onVariantChange(variant);
                    } else {
                      handleSiblingClick(variant);
                    }
                  }}
                  className={`flex flex-col items-center p-2 rounded-[8px] bg-white transition-all cursor-pointer text-center group focus:outline-none relative select-none ${
                    isCurrent
                      ? 'border-2 border-[#141414] ring-1 ring-[#141414] shadow-xs'
                      : 'border border-[#E5E5E3] hover:border-[#141414]/60'
                  }`}
                  style={{ width: '84px', minWidth: '84px' }}
                  title={`${variant.name}${isVariantOutOfStock ? ' (Out of stock)' : ''}`}
                  aria-label={`Select ${label}`}
                  aria-pressed={isCurrent}
                >
                  {/* Thumbnail Container */}
                  <div className="w-[68px] h-[68px] rounded-[6px] bg-[#F4F3F0] overflow-hidden flex items-center justify-center mb-1.5 p-1 relative">
                    <img
                      src={thumbImg}
                      alt={label}
                      className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
                      loading="lazy"
                    />
                    {isCurrent && isVariantLoading && (
                      <span className="absolute inset-0 bg-white/60 flex items-center justify-center">
                        <span className="w-5 h-5 rounded-full border-2 border-[#E5E5E3] border-t-[#B0521F] animate-spin" />
                      </span>
                    )}
                    {isVariantOutOfStock && (
                      <span className="absolute inset-0 bg-white/70 flex items-center justify-center text-[10px] font-semibold text-[#B0521F]">
                        Sold out
                      </span>
                    )}
                  </div>

                  {/* Label */}
                  <span
                    className={`text-[12px] leading-tight line-clamp-2 px-0.5 ${
                      isCurrent
                        ? 'font-semibold text-[#141414]'
                        : 'font-normal text-[#6B6B6B] group-hover:text-[#141414]'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. COLOUR: Swatches for genuine colour options */}
      {!isCombo && ((allProductColors.length > 1 || availableColors.length > 1 || colourSiblings.length > 1)) && (() => {
        const rawColors = availableColors.length > 0
          ? availableColors
          : colourSiblings.map((s) => getValidColors(s.color_variants || s.color)[0] || s.color).filter(Boolean);

        // Show ONLY available colors of the product for the selected model, in a fixed order
        const displayColors = rawColors
          .filter((colorName) => {
            if (!colorName) return false;
            const availability = colorAvailabilityMap[colorName.toLowerCase()];
            if (availability && availability.available === false) return false;
            return true;
          })
          .sort((a, b) => a.localeCompare(b));

        if (displayColors.length === 0) return null;

        const activeColorDisplay =
          currentColor ||
          getValidColors(product.color_variants || product.color)[0] ||
          product.color ||
          'Standard';

        return (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-[#6B6B6B]">Colour:</span>
              <span className="font-semibold text-[#141414]">
                {activeColorDisplay}
              </span>
            </div>

            <div className="flex items-start gap-3.5 flex-wrap">
              {displayColors.map((colorName) => {
                if (!colorName) return null;
                const isCurrent = (activeColorDisplay || '').toLowerCase() === colorName.toLowerCase();
                const style = resolveColorStyle(colorName);
                const availability = colorAvailabilityMap[colorName.toLowerCase()];
                const isOutOfStockColor = availability && availability.available && !availability.inStock;

                const bg = (style.backgroundColor || '').toLowerCase();
                const isLightColor =
                  bg === '#ffffff' ||
                  bg === '#f4f3f0' ||
                  bg === '#f5f5f5' ||
                  bg === '#8eb4cb' ||
                  bg.includes('fff') ||
                  bg.includes('faf') ||
                  bg === '#e8eff5';

                return (
                  <button
                    key={colorName}
                    type="button"
                    onClick={() => {
                      if (onColorChange) {
                        onColorChange(colorName);
                      } else {
                        const sib = colourSiblings.find((s) => {
                          const sColor = getValidColors(s.color_variants || s.color)[0] || s.color;
                          return (sColor || '').toLowerCase() === colorName.toLowerCase();
                        });
                        if (sib) handleSiblingClick(sib);
                      }
                    }}
                    className="flex flex-col items-center gap-1.5 group cursor-pointer focus:outline-none"
                    aria-label={`Select ${colorName} colour`}
                    title={
                      isOutOfStockColor
                        ? `${colorName} (Out of stock)`
                        : colorName
                    }
                  >
                    <div
                      className={`relative w-9 h-9 rounded-full flex items-center justify-center p-0.5 transition-all ${
                        isCurrent
                          ? 'ring-2 ring-offset-2 ring-[#141414]'
                          : 'border border-[#E5E5E3] hover:scale-105'
                      }`}
                    >
                      <span
                        className="w-full h-full rounded-full border border-black/10 shadow-2xs block"
                        style={style}
                      />

                      {/* Active checkmark */}
                      {isCurrent && (
                        <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <Check
                            className={`w-3.5 h-3.5 ${isLightColor ? 'text-[#141414]' : 'text-white'}`}
                            strokeWidth={2.5}
                          />
                        </span>
                      )}

                      {/* Sold out cross-out */}
                      {isOutOfStockColor && (
                        <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                          <span className="w-full h-[1.5px] bg-[#141414] rotate-45 transform" />
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[11px] font-medium transition-colors ${
                        isCurrent
                          ? 'text-[#141414] font-semibold'
                          : isOutOfStockColor
                          ? 'text-[#6B6B6B] line-through'
                          : 'text-[#6B6B6B] group-hover:text-[#141414]'
                      }`}
                    >
                      {colorName}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Combo: Included in this combo list */}
      {isCombo && comboItems.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold text-[#141414] tracking-tight">
              Included in this combo
            </h3>
            <span className="text-[12px] text-[#6B6B6B]">
              {comboItems.length} {comboItems.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          <div className="border border-[#E5E5E3] rounded-[6px] bg-white divide-y divide-[#E5E5E3] overflow-hidden">
            {comboItems.map((c, idx) => {
              const qty = Number(c.qty_per_combo ?? c.unit_quantity ?? c.quantity ?? 1) || 1;
              const name = c.product_name || c.name || 'Component item';
              const photo = c.image || c.image_url || '/subcategories/iphone.jpg';
              const isModelSpecific =
                (c.mobile_model && c.mobile_model !== 'Universal') ||
                (c.category || '').toLowerCase().includes('case') ||
                (c.subcategory || '').toLowerCase().includes('iphone') ||
                (c.subcategory || '').toLowerCase().includes('samsung');
              const modelDisplay = isModelSpecific
                ? (selectedModel && selectedModel !== 'Universal' ? selectedModel : (c.mobile_model && c.mobile_model !== 'Universal' ? c.mobile_model : null))
                : null;

              return (
                <div key={c.product_id || idx} className="p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-12 h-12 rounded-[6px] bg-[#F4F3F0] border border-[#E5E5E3] overflow-hidden shrink-0">
                      <img
                        src={photo}
                        alt={name}
                        className="w-full h-full object-cover"
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.src = '/subcategories/iphone.jpg';
                        }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-medium text-[#141414] leading-snug truncate">
                        {name}
                      </p>
                      {modelDisplay && modelDisplay.toLowerCase() !== 'universal' && (
                        <p className="text-[12px] text-[#6B6B6B] truncate pt-0.5">
                          Model: {modelDisplay}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 pl-2 text-right">
                    <span className="inline-block px-2 py-0.5 bg-[#F4F3F0] border border-[#E5E5E3] rounded-[4px] text-[12px] font-medium text-[#141414] tabular-nums">
                      Qty: {qty}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 5. Stock line */}
      <div className="pt-0.5">
        {isOutOfStock ? (
          <p className="text-[13px] text-[#B0521F] font-medium">Currently out of stock</p>
        ) : availableQty <= 5 ? (
          <p className="text-[13px] text-[#B0521F] font-medium">Only {availableQty} left in stock</p>
        ) : (
          <p className="text-[13px] text-[#141414] font-medium">In stock</p>
        )}
      </div>

      {/* 6. Full-width Add to Bag (accent #B0521F, 52px; or in-store WhatsApp CTA for view-only combos)
          (Visible on desktop inside right column; mobile uses the sticky bar) */}
      <div ref={buyButtonRef} className="hidden lg:block pt-1">
        {isCombo && product.empty_intersection ? (
          <div className="p-3.5 bg-[#F4F3F0] border border-[#E5E5E3] rounded-[6px] text-center">
            <p className="text-[13px] font-medium text-[#6B6B6B]">
              Unavailable for purchase
            </p>
          </div>
        ) : isCombo && !combosOrderable ? (
          <div className="space-y-3">
            <div className="p-3.5 bg-[#F4F3F0] border border-[#E5E5E3] rounded-[6px] text-center">
              <p className="text-[14px] font-medium text-[#141414]">
                Coming soon online – available in store
              </p>
            </div>
            <a
              href={`https://wa.me/${store.whatsappNumber}?text=${encodeURIComponent(
                `Hi WrapStore, I would like to inquire about the ${product.name} combo.`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-[52px] min-h-[52px] rounded-[6px] text-[15px] font-semibold bg-[#141414] hover:bg-[#2A2A2A] text-white transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <MessageCircle className="w-4.5 h-4.5" />
              <span>Ask on WhatsApp</span>
            </a>
          </div>
        ) : (
          <button
            type="button"
            disabled={isOutOfStock || (needsModelSelection && !isModelSelected)}
            onClick={handleAddToCart}
            className={`w-full h-[52px] min-h-[52px] rounded-[6px] text-[15px] font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm ${
              isOutOfStock
                ? 'bg-[#E5E5E3] text-[#6B6B6B] cursor-not-allowed'
                : needsModelSelection && !isModelSelected
                ? 'bg-[#E5E5E3] text-[#6B6B6B] cursor-not-allowed'
                : showGoToCart
                ? 'bg-[#141414] hover:bg-[#262626] text-white active:scale-[0.99]'
                : 'bg-[#141414] hover:bg-black text-white active:scale-[0.99]'
            }`}
          >
            {isAdding ? (
              <span>Adding to bag...</span>
            ) : isOutOfStock ? (
              <span>Out of stock</span>
            ) : needsModelSelection && !isModelSelected ? (
              <span>Select a phone model above</span>
            ) : showGoToCart ? (
              <>
                <span>Go to Bag</span>
                <ArrowRight className="w-4 h-4" />
              </>
            ) : (
              <>
                <ShoppingBag className="w-4 h-4" />
                <span>Add to Bag</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* 6b. Check delivery: PIN code -> shipping fee + estimated delivery date */}
      {!isOutOfStock && !(isCombo && (product.empty_intersection || !combosOrderable)) && (
        <DeliveryEstimate />
      )}

      {/* 7. Accordions: Product details, Compatible models, Delivery and returns.
          Right under the stock line on mobile (Add to Bag is the sticky bar there),
          under Add to Bag on desktop, and always before Add Accessories. */}
      <div className="pt-2">
        <ProductAccordions product={product} />
      </div>

      {/* 8. "Add Accessories": carousel of up to 8 cards of screen protection for chosen model,
          then universal accessories, then combos with this product */}
      <CompleteYourSetup
        currentProduct={product}
        selectedModel={selectedModel}
      />

    </div>
  );
}

export default ProductInfoPanel;
