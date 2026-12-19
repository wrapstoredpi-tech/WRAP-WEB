import React, { useState } from 'react';
import { Truck, MapPin } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { deliveryQuote, isValidPincode } from '../../lib/pincode';

const STORAGE_KEY = 'wrapstore:pincode';

function readStoredPincode() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return isValidPincode(saved) ? saved : '';
  } catch {
    return '';
  }
}

function profilePincode(profile) {
  const addr = profile?.default_shipping_address || {};
  const fromAddress = String(addr.postal_code || addr.pincode || '').replace(/\D/g, '');
  return isValidPincode(fromAddress) ? fromAddress : '';
}

/**
 * Product page "Check delivery": PIN code in, shipping fee + estimated delivery date out.
 * The PIN is remembered in this browser so every product page shows it straight away.
 */
export function DeliveryEstimate() {
  const { customerProfile } = useAuth();
  const [chosenPincode, setChosenPincode] = useState(readStoredPincode);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [isEditing, setIsEditing] = useState(false);

  // A PIN typed here wins; otherwise use the signed-in customer's saved address
  const pincode = chosenPincode || profilePincode(customerProfile);
  const quote = pincode ? deliveryQuote(pincode) : null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const clean = input.replace(/\D/g, '');
    if (!isValidPincode(clean)) {
      setError('Enter a valid 6-digit PIN code');
      return;
    }
    setError('');
    setChosenPincode(clean);
    setIsEditing(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, clean);
    } catch {
      // ignore
    }
  };

  return (
    <div className="border border-[#E5E5E3] rounded-[6px] p-3.5 space-y-2.5" data-testid="delivery-estimate">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-[#141414]">
        <Truck className="w-4 h-4" aria-hidden="true" />
        <span>Check delivery</span>
      </div>

      {isEditing || !quote ? (
        <form onSubmit={handleSubmit} className="space-y-1.5" noValidate>
          <div className="flex gap-2">
            <label htmlFor="pdp-pincode" className="sr-only">PIN code</label>
            <input
              id="pdp-pincode"
              type="text"
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={6}
              placeholder="Enter PIN code"
              value={input}
              onChange={(e) => {
                setInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                if (error) setError('');
              }}
              className="flex-1 min-w-0 h-10 px-3 border border-[#E5E5E3] rounded-[6px] text-[14px] text-[#141414] placeholder:text-[#9A9A9A] focus:outline-none focus:border-[#141414] tabular-nums"
            />
            <button
              type="submit"
              className="h-10 px-4 rounded-[6px] border border-[#141414] text-[13px] font-semibold text-[#141414] hover:bg-[#141414] hover:text-white transition-colors cursor-pointer"
            >
              Check
            </button>
          </div>
          {error && <p className="text-[12px] text-[#B0521F]">{error}</p>}
        </form>
      ) : (
        <div className="space-y-1">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[14px] text-[#141414] leading-snug">
              Estimated delivery <strong className="font-semibold">{quote.dateText}</strong>
            </p>
            <button
              type="button"
              onClick={() => {
                setInput(pincode);
                setIsEditing(true);
              }}
              className="shrink-0 text-[12px] font-medium text-[#141414] underline underline-offset-2 cursor-pointer"
            >
              Change
            </button>
          </div>
          <p className="flex items-center gap-1.5 text-[12px] text-[#6B6B6B]">
            <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {pincode}
              {quote.label ? ` · ${quote.label}` : ''} · Shipping ₹{quote.fee} via {quote.courier}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

export default DeliveryEstimate;
