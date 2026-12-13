import React, { useState, useEffect, useCallback } from 'react';
import { Tag, ChevronDown, ChevronUp, Check, X, Loader2 } from 'lucide-react';
import { useCart } from '../../context/CartContext';

function formatOfferLabel(offer) {
  if (!offer) return '';
  if (offer.discount_type === 'free_shipping') {
    return `Get Free Shipping with ${offer.code}`;
  }
  if (offer.discount_type === 'percentage') {
    return `Get ${offer.discount_value}% off with ${offer.code}`;
  }
  return `Get ₹${Number(offer.discount_value || 0).toLocaleString('en-IN')} off with ${offer.code}`;
}

export function CouponOffersBox({ items = [], state = 'Tamil Nadu' }) {
  const { appliedCoupon, setAppliedCoupon, removeCoupon } = useCart();
  const [expanded, setExpanded] = useState(Boolean(appliedCoupon));
  const [codeInput, setCodeInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [offers, setOffers] = useState([]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/coupons/validate')
      .then((res) => res.json())
      .then((data) => {
        if (mounted && data?.success && Array.isArray(data.offers)) {
          setOffers(data.offers);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const validateAndApply = useCallback(
    async (rawCode, silent = false) => {
      const cleanCode = String(rawCode || '').trim().toUpperCase();
      if (!cleanCode) {
        if (!silent) setError('Please enter a coupon code.');
        return;
      }

      if (!silent) {
        setLoading(true);
        setError('');
        setSuccessMsg('');
      }

      try {
        const res = await fetch('/api/coupons/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: cleanCode,
            items: (items || []).map((it) => ({
              productId: it.productId,
              quantity: it.quantity,
              is_combo: Boolean(it.product?.is_combo || it.is_combo),
              selected_model: it.selected_model,
              selected_color: it.selected_color,
              custom_image_path: it.custom_image_path || null,
            })),
            state,
          }),
        });
        const data = await res.json();
        if (!data.valid) {
          if (silent) {
            removeCoupon();
          } else {
            setError(data.error || 'Coupon is not valid for this cart.');
          }
          return;
        }

        setAppliedCoupon({
          id: data.coupon.id,
          code: data.coupon.code,
          discount_type: data.coupon.discount_type,
          discount_value: data.coupon.discount_value,
          discountAmount: data.discountAmount,
          shippingFee: data.shippingFee,
          grandTotal: data.grandTotal,
        });
        if (!silent) {
          setCodeInput('');
          setSuccessMsg(
            data.discountAmount > 0
              ? `Coupon ${data.coupon.code} applied! You saved ₹${Number(data.discountAmount).toLocaleString('en-IN')}.`
              : `Coupon ${data.coupon.code} applied!`
          );
        }
      } catch {
        if (!silent) {
          setError('Unable to validate coupon right now. Please try again.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [items, state, setAppliedCoupon, removeCoupon]
  );

  // Re-validate applied coupon when cart items or state change
  useEffect(() => {
    if (appliedCoupon?.code && items.length > 0) {
      validateAndApply(appliedCoupon.code, true);
    }
  }, [items, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = (e) => {
    e.preventDefault();
    validateAndApply(codeInput, false);
  };

  const handleRemove = () => {
    removeCoupon();
    setError('');
    setSuccessMsg('');
  };

  return (
    <div className="border border-[#E5E5E3] rounded-[8px] bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3.5 flex items-center justify-between text-left hover:bg-[#FAFAF9] transition-colors cursor-pointer"
        aria-expanded={expanded}
      >
        <div className="flex items-center gap-2.5">
          <Tag className="w-4 h-4 text-[#141414]" />
          <span className="text-[12px] font-semibold tracking-wider uppercase text-[#141414]">
            COUPONS &amp; OFFERS
          </span>
          {appliedCoupon?.code && (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              {appliedCoupon.code}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[#6B6B6B]" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#6B6B6B]" />
        )}
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-1 space-y-3 border-t border-[#F4F3F0]">
          {/* Applied Coupon Banner */}
          {appliedCoupon?.code && (
            <div className="p-3 rounded-[6px] bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-semibold text-emerald-900">
                  <span>{appliedCoupon.code}</span>
                  <span className="inline-flex items-center gap-0.5 text-xs font-medium text-emerald-700">
                    Applied <Check className="w-3.5 h-3.5" />
                  </span>
                </div>
                <p className="text-xs text-emerald-700 mt-0.5">
                  {appliedCoupon.discount_type === 'free_shipping'
                    ? 'Free shipping applied'
                    : `You saved ₹${Number(appliedCoupon.discountAmount || 0).toLocaleString('en-IN')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={handleRemove}
                className="text-xs font-semibold text-red-600 hover:text-red-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>REMOVE</span>
              </button>
            </div>
          )}

          {/* Coupon Input */}
          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter coupon code"
              className="flex-1 min-w-0 px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] uppercase focus:outline-none focus:border-[#141414]"
            />
            <button
              type="submit"
              disabled={loading || !codeInput.trim()}
              className="px-4 py-2 rounded-[6px] bg-[#141414] hover:bg-[#2A2A2A] text-white text-xs font-semibold tracking-wider uppercase transition-colors disabled:opacity-40 cursor-pointer inline-flex items-center gap-1.5 shrink-0"
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>APPLY</span>
            </button>
          </form>

          {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
          {successMsg && !error && <p className="text-xs text-emerald-700 font-medium">{successMsg}</p>}

          {/* Additional Offers */}
          {offers.length > 0 && (
            <div className="pt-2 border-t border-[#F4F3F0] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">
                Additional offers
              </p>
              <ul className="space-y-1.5">
                {offers.slice(0, 4).map((offer) => {
                  const isCurrent = appliedCoupon?.code === offer.code;
                  return (
                    <li
                      key={offer.id}
                      className="flex items-center justify-between gap-2 text-xs text-[#4A4A4A] bg-[#FAFAF9] px-2.5 py-2 rounded-[6px] border border-[#F0EFEA]"
                    >
                      <span className="truncate">{formatOfferLabel(offer)}</span>
                      <button
                        type="button"
                        disabled={loading || isCurrent}
                        onClick={() => validateAndApply(offer.code, false)}
                        className="text-[11px] font-semibold text-[#141414] underline underline-offset-2 hover:text-[#B0521F] disabled:opacity-40 shrink-0 cursor-pointer"
                      >
                        {isCurrent ? 'Applied' : 'Apply'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
