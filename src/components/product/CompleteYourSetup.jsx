import React, { useState, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Check, ArrowRight } from 'lucide-react';
import { useProductsContext } from '../../context/ProductsContext';
import { useCart } from '../../context/CartContext';
import { usePhoneContext } from '../../context/PhoneContext';
import { formatINR } from '../../lib/currency';
import { groupProductsByDesign, isComboEligible, getComboImage } from '../../lib/models';
import { combosOrderable } from '../../config/store';

/**
 * CompleteYourSetup Component
 *
 * "Add Accessories": a swipeable one-card carousel (up to 8 cards, dots below) of compatible accessories or combos from `products`
 * that fit the chosen model.
 *
 * Quick-add rules (Amendment 2):
 * - Universal products (no model list): add directly.
 * - Model-specific products: add directly only when the model is known (the product page's
 *   chosen model, or the saved phone) AND the product fits it; save it as selected_model.
 *   Otherwise the button reads "Choose model" and opens the product page.
 * - Combos: if combosOrderable is false, the button reads "View" and opens the combo page.
 *   If true, apply the same model rule as above.
 * - Never show an item already in the bag. Respect stock: hide out-of-stock items.
 * - Data source: read ONLY from `products` (accessory categories / combos). Never read accessory_variants.
 */
export function CompleteYourSetup({ currentProduct, selectedModel }) {
  const navigate = useNavigate();
  const { products } = useProductsContext();
  const { cartItems, addItem } = useCart();
  const { savedPhone } = usePhoneContext();

  const [addedMap, setAddedMap] = useState({});
  const [activeIndex, setActiveIndex] = useState(0);
  const trackRef = useRef(null);

  // Determine active target model
  const effectiveModel = selectedModel || savedPhone?.model || null;

  // Filter compatible add-ons (Rule 9: exclude non-phone, Rule 10: group by design)
  const addOns = useMemo(() => {
    if (!products || !currentProduct) return [];

    const inCartIds = new Set(
      (cartItems || []).map((item) => String(item.productId || item.id))
    );

    // Rule: Never suggest a product that is already a component of the combo being viewed
    const comboComponentIds = new Set();
    const isCurrentCombo = Boolean(
      currentProduct.is_combo || currentProduct.product_type === 'combo'
    );
    if (isCurrentCombo) {
      (currentProduct.combo_items || currentProduct.items || []).forEach((c) => {
        if (c.product_id) comboComponentIds.add(String(c.product_id).toLowerCase());
        if (c.id) comboComponentIds.add(String(c.id).toLowerCase());
        if (c.product_code) comboComponentIds.add(String(c.product_code).toLowerCase());
      });
    }

    const NON_PHONE_SUBCATS = [
      'watch strap',
      'watch cases',
      'ipad case',
      'ipad temper',
      'airpods cases',
    ];

    const candidates = products.filter((p) => {
      // 1. Not the current product
      if (String(p.id) === String(currentProduct.id)) return false;

      // 2. Not already in bag
      if (inCartIds.has(String(p.id))) return false;

      // 3. Never suggest a component of the combo being viewed
      if (
        comboComponentIds.has(String(p.id).toLowerCase()) ||
        (p.product_id && comboComponentIds.has(String(p.product_id).toLowerCase()))
      ) {
        return false;
      }

      // 4. Must be in stock
      const isOutOfStock =
        p.stock_status === 'OUT_OF_STOCK' ||
        (p.available_stock !== undefined && p.available_stock === 0) ||
        (p.current_stock !== undefined && p.current_stock === 0);
      if (isOutOfStock) return false;

      const sub = (p.subcategory || '').toLowerCase();
      // Rule 9: Phone add-ons exclude non-phone subcategories
      if (NON_PHONE_SUBCATS.includes(sub)) return false;

      const isCombo = Boolean(p.is_combo || p.product_type === 'combo');
      if (isCombo && (!isComboEligible(p, effectiveModel) || p.empty_intersection)) return false;

      const categoryLower = (p.category || '').toLowerCase();
      const isAccessory =
        categoryLower.includes('accessor') ||
        (Array.isArray(p.categories) && p.categories.some((c) => c.toLowerCase().includes('accessor'))) ||
        sub.includes('protector') ||
        sub.includes('glass') ||
        sub.includes('lens') ||
        sub.includes('cable') ||
        sub.includes('charger') ||
        sub.includes('power bank');

      if (!isAccessory && !isCombo) return false;

      // 5. Model compatibility
      const compModels = Array.isArray(p.compatible_models) ? p.compatible_models : [];
      const isUniversal =
        compModels.length === 0 ||
        compModels.includes('Universal') ||
        compModels.includes('universal');

      if (isUniversal) return true;

      // If item is model-specific and we have a model context
      if (effectiveModel) {
        return compModels.includes(effectiveModel);
      }

      return true;
    });

    // Rule 10: Group colour siblings (one entry per design)
    const grouped = groupProductsByDesign(candidates);

    // Sort: exact model matches first, then universal accessories
    grouped.sort((a, b) => {
      const aComp =
        Array.isArray(a.compatible_models) &&
        effectiveModel &&
        a.compatible_models.includes(effectiveModel);
      const bComp =
        Array.isArray(b.compatible_models) &&
        effectiveModel &&
        b.compatible_models.includes(effectiveModel);
      if (aComp && !bComp) return -1;
      if (!aComp && bComp) return 1;
      return (Number(a.selling_price) || 0) - (Number(b.selling_price) || 0);
    });

    return grouped.slice(0, 8);
  }, [products, currentProduct, cartItems, effectiveModel]);

  if (!addOns || addOns.length === 0) return null;

  // the list shrinks when an item lands in the bag, so keep the index in range
  const current = Math.min(activeIndex, addOns.length - 1);

  const handleQuickAdd = (p) => {
    const isCombo = Boolean(p.is_combo || p.product_type === 'combo');
    const isOrderable = isCombo ? Boolean(combosOrderable) : true;
    const compModels = Array.isArray(p.compatible_models) ? p.compatible_models : [];
    const isUniversal = compModels.length === 0;

    // Combos not orderable -> View
    if (isCombo && !isOrderable) {
      navigate(`/product/${p.id}`);
      return;
    }

    // Universal product -> add directly
    if (isUniversal) {
      addItem(p, 1, null, null);
      setAddedMap((prev) => ({ ...prev, [p.id]: true }));
      setTimeout(() => {
        setAddedMap((prev) => ({ ...prev, [p.id]: false }));
      }, 2500);
      return;
    }

    // Model-specific product
    if (effectiveModel && compModels.includes(effectiveModel)) {
      addItem(p, 1, effectiveModel, null);
      setAddedMap((prev) => ({ ...prev, [p.id]: true }));
      setTimeout(() => {
        setAddedMap((prev) => ({ ...prev, [p.id]: false }));
      }, 2500);
      return;
    }

    // Model unknown or not fitting -> Open product page
    navigate(`/product/${p.id}`);
  };

  const subtitleFor = (p, isUniversal, isCombo, isDirectAdd) => {
    if (isCombo && !combosOrderable) return 'Combo deal';
    if (isUniversal) return 'Works with any phone';
    if (isDirectAdd && effectiveModel) return `Fits ${effectiveModel}`;
    return 'Select your phone model';
  };

  const blurbFor = (p) => {
    const d = (p.description || '').replace(/\s+/g, ' ').trim();
    if (!d || d.length < 20 || d.toLowerCase() === (p.name || '').trim().toLowerCase()) return '';
    return d;
  };

  const goTo = (i) => {
    const track = trackRef.current;
    if (!track) return;
    const slide = track.children[i];
    if (slide) track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: 'smooth' });
  };

  const onScroll = () => {
    const track = trackRef.current;
    if (!track) return;
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    if (i !== activeIndex) setActiveIndex(i);
  };

  return (
    <section className="pt-5 mt-2 border-t border-[#E5E5E3]" aria-label="Add accessories">
      <div className="flex items-baseline justify-between gap-2 mb-3">
        <h3 className="text-[18px] sm:text-[20px] font-semibold text-[#141414] tracking-[-0.015em]">
          Add Accessories
        </h3>
        {addOns.length > 1 && (
          <span className="text-[12px] text-[#6B6B6B] tabular-nums">
            {current + 1} / {addOns.length}
          </span>
        )}
      </div>

      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex overflow-x-auto snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {addOns.map((p) => {
          const compModels = Array.isArray(p.compatible_models) ? p.compatible_models : [];
          const isUniversal = compModels.length === 0;
          const isCombo = Boolean(p.is_combo || p.product_type === 'combo');
          const isOrderable = isCombo ? Boolean(combosOrderable) : true;

          let buttonText = 'Add';
          let isDirectAdd = true;

          if (isCombo && !isOrderable) {
            buttonText = 'View';
            isDirectAdd = false;
          } else if (!isUniversal && (!effectiveModel || !compModels.includes(effectiveModel))) {
            buttonText = 'Choose model';
            isDirectAdd = false;
          }

          const isAdded = Boolean(addedMap[p.id]);
          const blurb = blurbFor(p);

          const thumb = isCombo
            ? getComboImage(p)
            : p.image_url ||
              (Array.isArray(p.images) && p.images[0]) ||
              '/subcategories/iphone.jpg';

          return (
            <div key={p.id} className="w-full shrink-0 snap-start">
              <div className="flex gap-4 sm:gap-5 p-4 sm:p-5 bg-white border border-[#E5E5E3] rounded-[10px] h-full">
                {/* Photo */}
                <button
                  type="button"
                  onClick={() => navigate(`/product/${p.id}`)}
                  className="w-[96px] h-[120px] sm:w-[120px] sm:h-[136px] shrink-0 rounded-[8px] bg-[#F4F3F0] overflow-hidden cursor-pointer"
                  aria-label={`View ${p.name}`}
                >
                  <img
                    src={thumb}
                    alt={p.name}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                </button>

                {/* Details */}
                <div className="min-w-0 flex-1 flex flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => navigate(`/product/${p.id}`)}
                      className="text-left text-[14px] sm:text-[15px] font-semibold text-[#141414] leading-snug line-clamp-2 hover:underline cursor-pointer"
                    >
                      {p.name}
                    </button>
                    <div className="text-right shrink-0">
                      <div className="text-[14px] sm:text-[15px] font-semibold text-[#141414] tabular-nums">
                        {formatINR(p.selling_price)}
                      </div>
                      {p.mrp > p.selling_price && (
                        <div className="text-[11px] text-[#6B6B6B] line-through tabular-nums">
                          {formatINR(p.mrp)}
                        </div>
                      )}
                    </div>
                  </div>

                  <p className="text-[12px] text-[#6B6B6B] mt-1">
                    {subtitleFor(p, isUniversal, isCombo, isDirectAdd)}
                  </p>

                  {blurb && (
                    <p className="text-[12px] sm:text-[13px] text-[#3D3D3D] leading-relaxed mt-1.5 line-clamp-2">
                      {blurb}
                    </p>
                  )}

                  <div className="mt-auto pt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => handleQuickAdd(p)}
                      className={`min-h-[38px] px-4 text-[12px] font-bold uppercase tracking-[0.06em] rounded-[8px] transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 ${
                        isAdded
                          ? 'bg-[#16A34A] text-white'
                          : 'bg-[#141414] text-white hover:bg-[#2A2A2A]'
                      }`}
                      aria-label={`${buttonText} ${p.name}`}
                    >
                      {isAdded ? (
                        <>
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          <span>Added</span>
                        </>
                      ) : (
                        <>
                          {isDirectAdd ? <Plus className="w-3.5 h-3.5 stroke-[2.5]" /> : <ArrowRight className="w-3.5 h-3.5" />}
                          <span>{buttonText}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {addOns.length > 1 && (
        <div className="flex items-center justify-center gap-1.5 mt-3" role="tablist" aria-label="Accessories">
          {addOns.map((p, i) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={i === current}
              aria-label={`Show ${p.name}`}
              onClick={() => goTo(i)}
              className="p-1 cursor-pointer"
            >
              <span
                className={`block h-[6px] rounded-full transition-all duration-300 ${
                  i === current ? 'w-5 bg-[#141414]' : 'w-[6px] bg-[#D4D4D2] hover:bg-[#A3A3A1]'
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

export default CompleteYourSetup;

