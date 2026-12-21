import React, { useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Heart, ShoppingBag, Check } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { useFavorites } from '../../context/FavoritesContext';
import { useCart } from '../../context/CartContext';
import { usePhoneContext } from '../../context/PhoneContext';
import { usePurchaseSheet } from '../../context/PurchaseSheetContext';
import { ComboThumbnail } from '../cart/ComboThumbnail';
import { getComboImage, modelToSlug } from '../../lib/models';
import { combosOrderable } from '../../config/store';
import { flyToBag } from '../../lib/motion';
import { OfferBadge } from '../offers/OfferUI';

export function ProductCard({
  product,
  outlinedButton = true,
  contextModel = null,
  badge = null,
  infoLine = null,
}) {
  const navigate = useNavigate();
  const { isFavorite, toggleFavorite } = useFavorites();
  const { items = [], addItem } = useCart();
  const { savedPhone } = usePhoneContext();
  const { openSheet } = usePurchaseSheet();
  const imgRef = useRef(null);
  // bumps on every heart tap to replay the pop; ring only when saving
  const [heartPop, setHeartPop] = useState({ n: 0, ring: false });

  if (!product) return null;

  const isOutOfStock =
    product.stock_status === 'OUT_OF_STOCK' ||
    (product.available_stock ?? product.current_stock ?? 0) <= 0;

  // Rule: Do not show out of stock items
  if (isOutOfStock) return null;

  const mrp = product.mrp || product.original_value || product.raw_mrp || 0;
  const sellingPrice = product.selling_price || 0;
  const hasDiscount = mrp > sellingPrice;
  const discountPercent = hasDiscount ? Math.round(((mrp - sellingPrice) / mrp) * 100) : 0;
  const isFav = product.id ? isFavorite(product.id) : false;

  // Model page context: on /cases/:brand/:model, contextModel counts as known model for quick-add
  const effectiveModel = contextModel || savedPhone?.model || null;

  // Real link URL carrying the model if contextModel is present
  const productUrl = contextModel
    ? `/product/${product.id}?model=${modelToSlug(contextModel)}`
    : `/product/${product.id}`;

  // Check if item is already in the bag
  const isInBag = items.some(
    (item) => item.productId === product.id || item.product_id === product.id
  );

  const isCombo = Boolean(product.is_combo || product.product_type === 'combo');
  const isComboOrderable = isCombo ? Boolean(combosOrderable) : true;

  // Model compatibility check for quick-add
  const models = Array.isArray(product.compatible_models) ? product.compatible_models : [];
  const hasModelList = models.length > 0;
  const fitsEffectiveModel = Boolean(
    effectiveModel &&
      !product.empty_intersection &&
      (models.length === 0 ||
        models.some((m) => (m || '').toLowerCase().trim() === effectiveModel.toLowerCase().trim()))
  );
  const isDirectAdd = !hasModelList && !product.empty_intersection;

  const handleFavoriteClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (product.id) {
      setHeartPop((p) => ({ n: p.n + 1, ring: !isFav }));
      toggleFavorite(product.id, { returnUrl: productUrl });
    }
  };

  const handleQuickAdd = (e) => {
    e.stopPropagation();
    e.preventDefault();

    if (isCombo) {
      if (!isComboOrderable) {
        navigate(productUrl);
        return;
      }
      if (fitsEffectiveModel) {
        addItem(product, 1, effectiveModel);
        flyToBag(imgRef.current).then(() => openSheet({ product, quantity: 1, selectedModel: effectiveModel }));
      } else {
        navigate(productUrl);
      }
      return;
    }

    if (isDirectAdd) {
      addItem(product, 1, null);
      flyToBag(imgRef.current).then(() => openSheet({ product, quantity: 1, selectedModel: null }));
    } else if (fitsEffectiveModel) {
      addItem(product, 1, effectiveModel);
      flyToBag(imgRef.current).then(() => openSheet({ product, quantity: 1, selectedModel: effectiveModel }));
    } else {
      navigate(productUrl);
    }
  };

  const thumbnailSrc = product.is_combo
    ? getComboImage(product)
    : product.image_url ||
      (Array.isArray(product.images) && product.images[0]) ||
      '/subcategories/iphone.jpg';

  return (
    <Link
      to={productUrl}
      data-reveal
      className="motion-card group flex flex-col bg-white border border-[#E7E5E0] hover:border-[#141414] rounded-[12px] overflow-hidden shadow-2xs h-full text-left cursor-pointer"
      role="article"
      aria-label={`${product.name}, Price ₹${sellingPrice}`}
    >
      {/* Photo container with compact 1:1 aspect ratio on #F4F3F0 */}
      <div className="relative aspect-square w-full bg-[#F4F3F0] overflow-hidden">
        {/* Optional New / Category Badge */}
        {/* Top-left tags: New / category badge, then the live offer (wraps under it if narrow) */}
        {(badge || !product.is_combo) && (
          <div className="absolute top-2 left-2 right-10 sm:right-11 z-10 flex flex-wrap items-center gap-1 pointer-events-none">
            {badge && (
              <span className="bg-[#141414] text-white text-[10px] sm:text-[11px] font-semibold px-1.5 sm:px-2 py-0.5 rounded-[4px] uppercase tracking-wider">
                {badge}
              </span>
            )}
            {!product.is_combo && <OfferBadge product={product} />}
          </div>
        )}

        {product.is_combo ? (
          <div className="w-full h-full p-2 flex items-center justify-center">
            <ComboThumbnail combo={product} className="w-full h-full" />
          </div>
        ) : (
          <img
            src={thumbnailSrc}
            alt={product.name}
            ref={imgRef}
            className="motion-card-img w-full h-full object-cover"
            loading="lazy"
            onError={(e) => {
              e.currentTarget.src = '/subcategories/iphone.jpg';
            }}
          />
        )}

        {/* Quiet Guest Favorite Heart Button top-right */}
        <button
          type="button"
          onClick={handleFavoriteClick}
          aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
          title={isFav ? 'Remove from favourites' : 'Add to favourites'}
          className="absolute top-2 right-2 z-10 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white flex items-center justify-center transition-colors shadow-2xs cursor-pointer focus:outline-none"
        >
          <span key={heartPop.n} className={`flex ${heartPop.n ? 'heart-pop' : ''}`}>
            <Heart
              className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-colors ${
                isFav ? 'fill-[#B0521F] text-[#B0521F]' : 'text-[#141414]'
              }`}
            />
          </span>
          {heartPop.ring && <span key={`ring-${heartPop.n}`} className="heart-ring" aria-hidden="true" />}
        </button>
      </div>

      {/* Card Details */}
      <div className="p-2 sm:p-2.5 flex flex-col flex-1 justify-between">
        <div className="space-y-0.5 sm:space-y-1">
          {/* Product name: reduced font, single line truncated at card width */}
          <h3
            className="font-sans font-medium text-[12px] sm:text-[13px] text-[#141414] group-hover:text-[#B0521F] transition-colors truncate block leading-snug"
            title={product.name}
          >
            {product.name}
          </h3>

          {/* Optional Info line under name */}
          {infoLine && (
            <p className="text-[11px] text-[#6B6B6B] truncate leading-normal">
              {infoLine}
            </p>
          )}
        </div>

        {/* Price and Quick-Add CTA */}
        <div className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#E5E5E3] space-y-1.5 sm:space-y-2">
          <div className="flex items-baseline gap-1.5 flex-wrap">
            <span className="font-sans font-semibold text-[13px] sm:text-[14px] text-[#141414] tabular-nums">
              {formatINR(sellingPrice)}
            </span>
            {hasDiscount && (
              <span className="font-sans text-[11px] sm:text-[12px] text-[#6B6B6B] line-through tabular-nums">
                {formatINR(mrp)}
              </span>
            )}
            {/* Rule 18: Discount shown once per card as 'N% off' next to the price */}
            {hasDiscount && (
              <span className="text-[10px] sm:text-[11px] font-semibold text-[#B0521F]">
                {discountPercent}% off
              </span>
            )}
          </div>

          {/* Quick-Add Button */}
          {isInBag && (!isCombo || isComboOrderable) ? (
            <div className="w-full py-1.5 px-2 bg-[#F4F3F0] text-[#6B6B6B] text-[11px] sm:text-[12px] font-medium rounded-full text-center flex items-center justify-center gap-1 border-[1.5px] border-[#E5E5E3] min-h-[30px] sm:min-h-[34px]">
              <Check className="w-3.5 h-3.5 text-[#141414]" />
              <span>In bag</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleQuickAdd}
              className={`w-full py-1.5 px-2 text-[11px] sm:text-[12px] font-semibold rounded-full transition-colors text-center cursor-pointer flex items-center justify-center gap-1 min-h-[30px] sm:min-h-[34px] ${
                outlinedButton
                  ? 'motion-fill border-[1.5px] border-[#141414] text-[#141414] bg-white active:scale-[0.98]'
                  : 'bg-[#141414] hover:bg-[#2A2A2A] text-white'
              }`}
            >
              {isCombo ? (
                isComboOrderable ? (
                  fitsEffectiveModel ? (
                    <>
                      <ShoppingBag className="w-3.5 h-3.5" />
                      <span>Add for {effectiveModel}</span>
                    </>
                  ) : (
                    <span>View combo</span>
                  )
                ) : (
                  <span>View</span>
                )
              ) : isDirectAdd ? (
                <>
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>Add to bag</span>
                </>
              ) : fitsEffectiveModel ? (
                <>
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>Add for {effectiveModel}</span>
                </>
              ) : (
                <span>Choose model</span>
              )}
            </button>
          )}
        </div>
      </div>
    </Link>
  );
}

export default ProductCard;
