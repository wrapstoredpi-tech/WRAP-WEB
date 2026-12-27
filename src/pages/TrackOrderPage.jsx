import React, { useState, useEffect, Suspense, lazy } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { policies, getDeliveryLine } from '../config/policies';
import { Search, Check, AlertCircle, Truck, PackageCheck, RotateCcw } from 'lucide-react';
import { trackOrder, ORDER_STATUS_STEPS } from '../lib/checkout';
import { formatINR } from '../lib/currency';
import { groupOrderItems, CompactComboComponentList } from '../components/cart/OrderItemsList';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';

const OrderConfirmedScene = lazy(() => import('../components/order/OrderConfirmedScene'));

export function TrackOrderPage() {
  const { state } = useLocation();
  const { user } = useAuth();

  const [orderIdInput, setOrderIdInput] = useState(state?.orderId || '');
  const [phoneInput, setPhoneInput] = useState(state?.phone || '');
  const [isSearching, setIsSearching] = useState(false);
  const [result, setResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  // Auto-lookup if navigated with state
  useEffect(() => {
    if (state?.orderId) {
      handleSearch(null, state.orderId, state.phone || '');
    }
  }, [state]);

  const handleSearch = async (e, forceId = null, forcePhone = null) => {
    if (e) e.preventDefault();
    const targetId = forceId !== null ? forceId : orderIdInput;
    const targetPhone = forcePhone !== null ? forcePhone : phoneInput;

    if (!targetId.trim()) {
      setErrorMessage('Please enter an order number (e.g. WS-ONL-000001).');
      return;
    }
    // Guests prove the order is theirs with the mobile number used at checkout
    if (!user && String(targetPhone || '').replace(/\D/g, '').length < 10) {
      setErrorMessage('Please enter the 10-digit mobile number you used when ordering.');
      return;
    }

    setErrorMessage('');
    setIsSearching(true);

    try {
      const res = await trackOrder(targetId, targetPhone);
      if (res.success) {
        setResult(res);
      } else {
        setResult(null);
        setErrorMessage(res.message || 'No order found with this order number and phone.');
      }
    } catch (err) {
      setErrorMessage('Could not track order. Please try again.');
    } finally {
      setIsSearching(false);
    }
  };

  // Realtime subscription on the viewed order
  useEffect(() => {
    if (!result?.order?.id) return;
    const targetOrderId = result.order.id;
    const orderNum = result.order.orderId || result.order.order_number;

    const channel = supabase
      .channel(`tracking-order-${targetOrderId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'online_orders',
        },
        (payload) => {
          if (payload?.new && (payload.new.id === targetOrderId || payload.new.order_number === orderNum)) {
            handleSearch(null, orderNum, phoneInput);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [result?.order?.id]);

  const getStatusIndex = (currentStatus) => {
    const idx = ORDER_STATUS_STEPS.indexOf(currentStatus);
    return idx >= 0 ? idx : 1; // Default to Payment received
  };

  const trackOrderState = result?.order?.shipping_state || result?.order?.delivery?.state || (() => {
    const addr = result?.order?.delivery?.address || '';
    if (addr.toLowerCase().includes('tamil nadu')) return 'Tamil Nadu';
    return null;
  })();

  const isReturned = result?.status === 'Returned' || result?.order?.order_status === 'RETURNED';
  const isCancelledOrRefunded =
    result?.status === 'Cancelled' || result?.order?.order_status === 'CANCELLED' || isReturned;

  return (
    <main className="flex-1 max-w-[800px] w-full mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-8">
      {/* Title */}
      <div className="space-y-1">
        <h1 className="type-display type-page text-[28px] font-semibold text-[#141414] tracking-[-0.01em]">
          Track order
        </h1>
        <p className="text-[14px] text-[#6B6B6B]">
          Enter your order number and phone to check real-time fulfillment status.
        </p>
      </div>

      {/* Lookup Form */}
      <form onSubmit={handleSearch} className="bg-white border border-[#E5E5E3] rounded-[6px] p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="orderId" className="block text-[14px] font-semibold text-[#141414] mb-1">
              Order Number *
            </label>
            <input
              id="orderId"
              type="text"
              required
              placeholder="WS-ONL-000001"
              value={orderIdInput}
              onChange={(e) => setOrderIdInput(e.target.value)}
              className="w-full bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] px-3.5 py-2.5 min-h-[44px] text-[14px] text-[#141414] focus:outline-none focus:border-[#141414]"
            />
          </div>

          <div>
            <label htmlFor="phone" className="block text-[14px] font-semibold text-[#141414] mb-1">
              {user ? 'Mobile Number (Optional)' : 'Mobile Number *'}
            </label>
            <input
              id="phone"
              type="tel"
              inputMode="tel"
              placeholder="9876543210"
              required={!user}
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              className="w-full bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] px-3.5 py-2.5 min-h-[44px] text-[14px] text-[#141414] focus:outline-none focus:border-[#141414]"
            />
          </div>
        </div>

        {errorMessage && (
          <div className="p-3 bg-[#F9EDE7] border border-[#B0521F] rounded-[6px] text-[#B0521F] text-[14px] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isSearching}
          className="min-h-[44px] px-6 py-2.5 bg-[#141414] hover:bg-black text-white text-[14px] font-semibold rounded-[6px] transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {isSearching ? (
            <span>Looking up...</span>
          ) : (
            <>
              <Search className="w-4 h-4" />
              <span>Track Order</span>
            </>
          )}
        </button>
      </form>

      {/* Result Status */}
      {result && result.order && (
        <div className="bg-white border border-[#E5E5E3] rounded-[6px] p-6 sm:p-8 space-y-6">
          {/* Status-matching Delivery Scene */}
          <Suspense fallback={<div className="w-full aspect-[16/9] bg-[#F4F3F0] rounded-[6px] animate-pulse" />}>
            <OrderConfirmedScene
              mode="tracking"
              orderStatus={result.order.status}
              orderNumber={result.order.orderId || result.order.order_number}
              className="border border-[#E5E5E3]"
            />
          </Suspense>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-[#E5E5E3] gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-[#6B6B6B]">Order #{result.order.orderId || result.order.order_number}</span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live Tracking
                </span>
              </div>
              <h2 className="text-[20px] font-semibold text-[#141414] flex flex-wrap items-center gap-2 sm:gap-3">
                <span>Fulfillment:</span>
                <span
                  className={
                    isCancelledOrRefunded ? 'text-red-600 font-bold' : 'text-[#B0521F]'
                  }
                >
                  {result.order.status}
                </span>
                <span className="text-[12px] font-semibold px-2.5 py-0.5 rounded-full border border-[#E5E5E3] bg-[#FAFAF9] text-[#141414]">
                  Payment: {result.order.payment_status || 'PENDING'}
                </span>
              </h2>
            </div>
            <span className="text-[12px] text-[#6B6B6B]">
              Ordered on {new Date(result.order.createdAt).toLocaleDateString()}
            </span>
          </div>

          {/* Stepper (for standard stages) */}
          {!isCancelledOrRefunded ? (
            <div className="py-4 space-y-4">
              <h3 className="text-[14px] font-semibold text-[#141414]">Fulfillment Progress</h3>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center">
                {ORDER_STATUS_STEPS.map((stage, idx) => {
                  const currentIdx = getStatusIndex(result.order.status);
                  const isDone = idx <= currentIdx;
                  const isCurrent = idx === currentIdx;

                  return (
                    <div key={stage} className="flex flex-col items-center gap-2">
                      <div
                        className={`w-8 h-8 rounded-[6px] flex items-center justify-center text-[12px] font-semibold border ${
                          isDone
                            ? 'bg-[#141414] text-white border-[#141414]'
                            : 'bg-white text-[#6B6B6B] border-[#E5E5E3]'
                        }`}
                      >
                        {isDone ? <Check className="w-4 h-4" /> : idx + 1}
                      </div>
                      <span
                        className={`text-[12px] leading-tight ${
                          isCurrent ? 'font-semibold text-[#141414]' : 'text-[#6B6B6B]'
                        }`}
                      >
                        {stage}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Tracking number banner if shipped */}
              {(result.order.tracking_number || result.order.courier_name || result.order.courier_partner) && (
                <div className="mt-4 p-4 bg-[#eff6ff] border border-[#bfdbfe] rounded-[6px] flex items-start gap-3">
                  <Truck className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-[14px] font-semibold text-blue-900">
                      Dispatched for delivery
                    </h4>
                    {(result.order.courier_partner || result.order.courier_name) && (
                      <p className="text-[13px] text-blue-800 mt-0.5">
                        Courier: <strong>{result.order.courier_partner || result.order.courier_name}</strong>
                      </p>
                    )}
                    {result.order.tracking_number && (
                      <p className="text-[13px] text-blue-800 mt-0.5">
                        Tracking Number:{' '}
                        <strong className="font-mono">{result.order.tracking_number}</strong>
                      </p>
                    )}
                    {result.order.tracking_url && (
                      <a
                        href={result.order.tracking_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block mt-2 text-[12px] font-semibold text-blue-700 underline hover:text-blue-900"
                      >
                        Track on carrier website →
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 bg-red-50 border border-red-200 rounded-[6px] text-[14px] text-red-800 space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <RotateCcw className="w-4 h-4 text-red-600" />
                <span>{isReturned ? 'This order was returned.' : 'This order was cancelled.'}</span>
              </div>
              {!isReturned && result.order.cancelled_reason && (
                <p className="text-[13px] text-red-700">
                  Reason: <em>{result.order.cancelled_reason}</em>
                </p>
              )}
              {result.order.refund_status && result.order.refund_status !== 'NONE' && (
                <p className="text-[12px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1 inline-block">
                  Refund Status: {result.order.refund_status}
                  {result.order.refund_amount > 0 ? ` (${formatINR(result.order.refund_amount)})` : ''}
                  {result.order.refund_id ? ` • Ref: ${result.order.refund_id}` : ''}
                </p>
              )}
            </div>
          )}

          {/* Status History Timeline */}
          {Array.isArray(result.order.status_history) && result.order.status_history.length > 0 && (
            <div className="p-4 bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] space-y-2">
              <p className="text-[13px] font-semibold text-[#141414]">Status History</p>
              <div className="space-y-1.5 text-[12px]">
                {result.order.status_history.map((h, idx) => (
                  <div key={h.id || idx} className="flex items-start justify-between gap-2 text-[#6B6B6B]">
                    <span>
                      <strong className="text-[#141414]">{h.to_status}</strong>
                      {h.note ? ` — ${h.note}` : ''}
                    </span>
                    <span className="text-[11px] whitespace-nowrap">
                      {h.created_at ? new Date(h.created_at).toLocaleString('en-IN') : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Estimated Delivery */}
          {!isCancelledOrRefunded && (
            <div className="p-4 bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] text-[13px] text-[#6B6B6B] space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-[#141414]">Estimated Delivery</p>
                
              </div>
              {trackOrderState ? (
                <p>{getDeliveryLine(trackOrderState)}</p>
              ) : (
                <div className="space-y-0.5">
                  <p>Orders delivered within {policies.delivery.tn.label}: {policies.delivery.tn.text}.</p>
                  <p>Orders delivered to {policies.delivery.other.label.toLowerCase()}: {policies.delivery.other.text.toLowerCase()}.</p>
                </div>
              )}
              <p className="pt-1">
                <Link to="/shipping-policy" className="text-[#B0521F] hover:underline font-medium inline-flex items-center gap-1">
                  View shipping policy →
                </Link>
              </p>
            </div>
          )}

          {/* Items preview with model */}
          <div className="pt-4 border-t border-[#E5E5E3] space-y-2">
            <h3 className="text-[14px] font-semibold text-[#141414]">Items in Shipment</h3>
            <div className="divide-y divide-[#E5E5E3]">
              {groupOrderItems(result.order.items || []).map((item, idx) => (
                <div key={idx} className="py-2.5 text-[14px] space-y-1">
                  <div className="flex justify-between">
                    <div>
                      <span className="font-semibold text-[#141414]">{item.name}</span>
                      <span className="text-[12px] text-[#6B6B6B] block">
                        {Boolean(item.selected_model || item.mobile_model) && (item.selected_model || item.mobile_model).toLowerCase() !== 'universal' ? (
                          <>Model: {item.selected_model || item.mobile_model} · </>
                        ) : null}
                        {item.color ? 'Color: ' + item.color + ' • ' : ''}Qty: {item.quantity}
                      </span>
                    </div>
                    <span className="font-semibold text-[#141414]">
                      {formatINR((item.price || 0) * (item.quantity || 1))}
                    </span>
                  </div>

                  {item.is_combo && Array.isArray(item.components) && item.components.length > 0 && (
                    <CompactComboComponentList components={item.components} quantity={item.quantity} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default TrackOrderPage;
