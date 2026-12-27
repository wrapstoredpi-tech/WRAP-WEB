import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import ProductsContext from './ProductsContext';
import { isRealColor, getValidColors } from '../lib/colors';
import { getShippingFee } from '../config/policies';
import OffersContext from './OffersContext';
import { applyOffers } from '../../shared/offerEngine.js';
import { myHeldQuantity } from '../lib/myStockHold';

const CartContext = createContext(undefined);
const LOCAL_STORAGE_KEY = 'wrapstore_cart_items_v4';

export function CartProvider({ children }) {
  const [cartItems, setCartItems] = useState(() => {
    try {
      const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Could not load cart from localStorage', e);
    }
    return [];
  });

  const [lastAddedItem, setLastAddedItem] = useState(null);
  const [appliedCoupon, setAppliedCouponState] = useState(() => {
    try {
      const raw = sessionStorage.getItem('wrapstore_applied_coupon');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  const setAppliedCoupon = (couponObj) => {
    setAppliedCouponState(couponObj || null);
    try {
      if (couponObj) {
        sessionStorage.setItem('wrapstore_applied_coupon', JSON.stringify(couponObj));
      } else {
        sessionStorage.removeItem('wrapstore_applied_coupon');
      }
    } catch {
      // ignore
    }
  };

  const removeCoupon = () => setAppliedCoupon(null);

  // Sync to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cartItems));
    } catch (e) {
      console.warn('Could not save cart to localStorage', e);
    }
  }, [cartItems]);

  // Item count (sum of line quantities - combos count as 1 per combo line quantity)
  const itemCount = useMemo(() => {
    return cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  }, [cartItems]);

  // ── Cart Actions ────────────────────────────────────────────────────────────
  const addItem = (product, quantityToAdd = 1, selectedModel = null, selectedColor = null) => {
    if (!product || !product.id) return false;
    // Out-of-stock guard
    if (product.stock_status === 'OUT_OF_STOCK' || product.available_stock === 0) return false;

    const maxStock = product.available_stock ?? product.current_stock ?? 99;
    const addQty = Math.max(1, Number(quantityToAdd) || 1);
    const rawModel = selectedModel || product.selected_model || null;
    const modelToSave = (rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal') ? rawModel.trim() : null;
    const rawColor = selectedColor || product.selected_color || null;
    const colorToSave = isRealColor(rawColor) ? rawColor : (getValidColors(product)[0] || null);

    // Custom printed case: every photo is its own line, never merged with another
    if (product.is_custom_case) {
      const path = product.custom_image_path;
      if (!path || !modelToSave) return false;
      setCartItems((prevItems) => [
        ...prevItems.filter((i) => i.custom_image_path !== path),
        {
          id: `${product.id}_${path}`,
          productId: product.id,
          quantity: addQty,
          selected_model: modelToSave,
          selected_color: null,
          added_price: product.selling_price,
          added_name: product.name || null,
          custom_image_path: path,
          custom_thumb: product.custom_thumb || null,
        },
      ]);
      return true;
    }

    setCartItems((prevItems) => {
      // Cart line key = productId + model + color
      const targetModel = modelToSave || '';
      const targetColor = colorToSave || '';
      const lineKey = `${product.id}_${targetModel}_${targetColor}`;

      // Find line matching both product ID, selected model, and color
      const existingIndex = prevItems.findIndex((i) => {
        if (i.id === lineKey) return true;
        const iModel = (i.selected_model && typeof i.selected_model === 'string' && i.selected_model.trim().toLowerCase() !== 'universal') ? i.selected_model.trim() : '';
        const iColor = i.selected_color || '';
        return i.productId === product.id && iModel === targetModel && iColor === targetColor;
      });

      if (existingIndex > -1) {
        const currentQty = prevItems[existingIndex].quantity || 0;
        const newQty = Math.min(currentQty + addQty, maxStock);
        const updated = [...prevItems];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: newQty,
          selected_model: modelToSave,
          selected_color: colorToSave || updated[existingIndex].selected_color,
          added_price: updated[existingIndex].added_price ?? product.selling_price,
          added_name: product.name || updated[existingIndex].added_name || null,
          added_is_combo: Boolean(product.is_combo),
        };
        return updated;
      } else {
        const finalQty = Math.min(addQty, maxStock);
        return [
          ...prevItems,
          {
            id: lineKey,
            productId: product.id,
            quantity: finalQty,
            selected_model: modelToSave,
            selected_color: colorToSave,
            added_price: product.selling_price,
            added_name: product.name || null,
            added_is_combo: Boolean(product.is_combo),
          },
        ];
      }
    });

    setLastAddedItem({ product, quantity: addQty, selected_model: modelToSave });
    return true;
  };

  const removeItem = (lineIdOrProductId) => {
    if (!lineIdOrProductId) return;
    setCartItems((prev) =>
      prev.filter((i) => i.id !== lineIdOrProductId && i.productId !== lineIdOrProductId)
    );
  };

  const updateQuantity = (lineIdOrProductId, newQuantity, maxStock = 99) => {
    if (!lineIdOrProductId) return;
    const targetQty = Number(newQuantity);
    if (isNaN(targetQty) || targetQty <= 0) {
      removeItem(lineIdOrProductId);
      return;
    }

    const capped = Math.min(targetQty, maxStock || 99);
    setCartItems((prev) =>
      prev.map((item) =>
        item.id === lineIdOrProductId || item.productId === lineIdOrProductId
          ? { ...item, quantity: capped }
          : item
      )
    );
  };

  const clearCart = () => {
    setCartItems([]);
    setAppliedCoupon(null);
  };

  const value = {
    cartItems,
    itemCount,
    lastAddedItem,
    appliedCoupon,
    setAppliedCoupon,
    removeCoupon,
    addItem,
    removeItem,
    updateQuantity,
    clearCart,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}

/**
 * useHydratedCart(products)
 * Hydrates cart stubs with live product prices, stock levels, model choices, and names.
 * For combos: resolves constituent items, stock, availability, and POS edits live.
 */
export function useHydratedCart(products = []) {
  const { cartItems } = useCart();
  const productsCtx = useContext(ProductsContext);
  const offersCtx = useContext(OffersContext);
  const liveOffers = offersCtx?.offers;
  const customCaseProduct = productsCtx?.customCaseProduct || null;

  const productMap = useMemo(() => {
    const map = {};
    for (const p of products) {
      if (p && p.id) {
        map[p.id] = p;
      }
    }
    if (customCaseProduct?.id) map[customCaseProduct.id] = customCaseProduct;
    return map;
  }, [products, customCaseProduct]);

  const items = useMemo(() => {
    return cartItems
      .map((item) => {
        const product = productMap[item.productId];

        // Model resolution: line choice > saved product model > null (never 'Universal')
        const rawModel = item.selected_model || (product ? product.mobile_model : null);
        const resolvedModel = (rawModel && typeof rawModel === 'string' && rawModel.trim().toLowerCase() !== 'universal') ? rawModel.trim() : null;
        const itemColor = isRealColor(item.selected_color) ? item.selected_color : null;
        const validProdColors = product ? getValidColors(product) : [];
        const resolvedColor = itemColor || (validProdColors.length > 0 ? validProdColors[0] : null);

        // Check if combo/product was deleted or hidden in POS while in bag
        if (!product || product.is_active === false || product.online_visible === false) {
          const wasCombo = Boolean(product?.is_combo ?? item.added_is_combo);
          return {
            id: item.id || item.productId,
            lineId: item.id || item.productId,
            productId: item.productId,
            product: product || {
              id: item.productId,
              name: item.added_name || (wasCombo ? 'Combo' : 'An item in your bag'),
              selling_price: item.added_price || 0,
            },
            quantity: item.quantity,
            selected_model: resolvedModel,
            selected_color: resolvedColor,
            isUnavailable: true,
            unavailableMessage: wasCombo ? 'This combo is no longer available' : 'This item is no longer available',
            stockWarning: true,
            isOutOfStock: true,
            exceedsStock: false,
            availableStock: 0,
            is_combo: wasCombo,
            components: [],
          };
        }

        // Price change detection: if POS edited price while in bag
        const priceChanged =
          item.added_price !== undefined &&
          Number(product.selling_price) !== Number(item.added_price);

        // Combo line resolution
        if (product.is_combo) {
          const rawComboItems = Array.isArray(product.combo_items) ? product.combo_items : [];

          // Derive component list and aggregate duplicate component IDs before computing availability
          const aggregatedQtyByProd = new Map();
          const components = rawComboItems.map((ci) => {
            const compProd = productMap[ci.product_id];
            const stock = compProd
              ? Math.max(0, Number(compProd.available_stock ?? compProd.current_stock ?? 0)) +
                myHeldQuantity(ci.product_id)
              : 0;
            const qtyPerCombo = Math.max(1, Number(ci.qty_per_combo ?? ci.unit_quantity ?? 1) || 1);
            if (ci.product_id) {
              const prev = aggregatedQtyByProd.get(ci.product_id) || { stock, qtyPerCombo: 0 };
              prev.qtyPerCombo += qtyPerCombo;
              prev.stock = stock;
              aggregatedQtyByProd.set(ci.product_id, prev);
            }
            return {
              product_id: ci.product_id,
              name: compProd?.name || ci.product_name || 'Component Item',
              image: compProd?.image_url || ci.image || null,
              stock,
              qty_per_combo: qtyPerCombo,
              allotted_qty: qtyPerCombo,
              mobile_model: ci.mobile_model || compProd?.mobile_model || null,
              category: compProd?.category || ci.category || '',
              subcategory: compProd?.subcategory || ci.subcategory || '',
              maxCombosPossible: Math.floor(stock / qtyPerCombo),
            };
          });

          // Availability = min over unique components of floor(current_stock / sum(qty_per_combo))
          const comboAvailability = aggregatedQtyByProd.size > 0
            ? Math.min(
                ...Array.from(aggregatedQtyByProd.values()).map((entry) =>
                  Math.floor(entry.stock / entry.qtyPerCombo)
                )
              )
            : 0;

          const isOutOfStock = comboAvailability === 0;
          const exceedsStock = item.quantity > comboAvailability;
          const stockWarning = isOutOfStock || exceedsStock;

          let stockWarningMessage = null;
          if (isOutOfStock) {
            const outOfStockComp = components.find((c) => c.maxCombosPossible === 0);
            stockWarningMessage = outOfStockComp
              ? `Out of stock: ${outOfStockComp.name}`
              : 'Out of stock';
          } else if (exceedsStock) {
            const limitingComp = [...components].sort((a, b) => a.maxCombosPossible - b.maxCombosPossible)[0];
            stockWarningMessage = limitingComp
              ? `Only ${comboAvailability} ${comboAvailability === 1 ? 'combo' : 'combos'} available because ${limitingComp.name} is running low`
              : `Only ${comboAvailability} combos available`;
          }

          // Savings calculation
          const originalValue = Number(product.raw_mrp || product.original_value || product.mrp || 0);
          const sellingPrice = Number(product.selling_price) || 0;
          const hasRealSavings = originalValue > sellingPrice;
          const savings = hasRealSavings ? originalValue - sellingPrice : 0;

          // Check if any component has model specificity
          const hasModelSpecificComponent = components.some(
            (c) =>
              (c.mobile_model && c.mobile_model !== 'Universal') ||
              (c.category || '').toLowerCase().includes('case') ||
              (c.subcategory || '').toLowerCase().includes('iphone') ||
              (c.subcategory || '').toLowerCase().includes('samsung')
          );

          return {
            id: item.id || item.productId,
            lineId: item.id || item.productId,
            productId: item.productId,
            product,
            quantity: item.quantity,
            selected_model: resolvedModel,
            selected_color: resolvedColor,
            is_combo: true,
            components,
            comboAvailability,
            availableStock: comboAvailability,
            isOutOfStock,
            exceedsStock,
            stockWarning,
            stockWarningMessage,
            priceChanged,
            originalValue,
            hasRealSavings,
            savings,
            hasModelSpecificComponent,
          };
        }

        // Standard product line. Pieces this customer's own unpaid checkout is
        // holding count as theirs, not as sold out.
        const ownHeld = myHeldQuantity(item.productId);
        const availableStock = Math.max(0, Number(product.available_stock ?? product.current_stock ?? 0)) + ownHeld;
        const isOutOfStock = (product.stock_status === 'OUT_OF_STOCK' && ownHeld === 0) || availableStock <= 0;
        const exceedsStock = item.quantity > availableStock;
        const stockWarning = isOutOfStock || exceedsStock;

        if (item.custom_image_path) {
          return {
            id: item.id,
            lineId: item.id,
            productId: item.productId,
            product: {
              ...product,
              image_url: item.custom_thumb || product.image_url,
              images: item.custom_thumb ? [item.custom_thumb] : product.images,
            },
            quantity: item.quantity,
            selected_model: resolvedModel,
            selected_color: null,
            custom_image_path: item.custom_image_path,
            is_custom_case: true,
            stockWarning,
            isOutOfStock,
            exceedsStock,
            availableStock,
            priceChanged,
            is_combo: false,
          };
        }

        return {
          id: item.id || item.productId,
          lineId: item.id || item.productId,
          productId: item.productId,
          product,
          quantity: item.quantity,
          selected_model: resolvedModel,
          selected_color: resolvedColor,
          stockWarning,
          isOutOfStock,
          exceedsStock,
          availableStock,
          priceChanged,
          is_combo: false,
        };
      })
      .filter(Boolean);
  }, [cartItems, productMap]);

  const subtotal = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + (item.product.selling_price || 0) * (item.quantity || 1),
        0
      ),
    [items]
  );

  // Default base shipping fee based on user's saved state or Tamil Nadu (₹55)
  const defaultSavedState = (() => {
    try {
      const stored = localStorage.getItem('wrapstore_checkout_user_v2');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.state) return parsed.state;
      }
    } catch {}
    return 'Tamil Nadu';
  })();

  // Product offers preview (same engine the server uses at checkout)
  const offerPricing = useMemo(() => {
    const lines = items
      .filter((it) => !it.isUnavailable)
      .map((it) => ({
        key: it.lineId,
        productId: it.productId,
        categoryId: it.product?.category_id || null,
        subcategoryId: it.product?.subcategory_id || null,
        collection: it.product?.collection || null,
        unitPrice: Number(it.product?.selling_price) || 0,
        quantity: Number(it.quantity) || 0,
        isCombo: Boolean(it.is_combo || it.product?.is_combo),
      }));
    return applyOffers(lines, liveOffers || []);
  }, [items, liveOffers]);

  const itemsWithOffers = useMemo(
    () =>
      offerPricing.discount > 0
        ? items.map((it) => ({ ...it, offerDiscount: offerPricing.lineDiscounts[it.lineId] || 0 }))
        : items,
    [items, offerPricing]
  );

  const offerDiscount = offerPricing.discount;
  const baseShippingFee = items.length === 0 ? 0 : getShippingFee(defaultSavedState);
  const estimatedTotal = subtotal - offerDiscount + baseShippingFee;
  const hasStockWarnings = items.some((item) => item.stockWarning || item.isUnavailable);

  return {
    items: itemsWithOffers,
    subtotal,
    offerDiscount,
    appliedOffers: offerPricing.applied,
    offerNudges: offerPricing.nudges,
    offersAllowCoupons: offerPricing.allowCoupons,
    blockingOffer: offerPricing.blockingOffer,
    shippingFee: baseShippingFee,
    estimatedTotal,
    hasStockWarnings,
  };
}

export default CartContext;
