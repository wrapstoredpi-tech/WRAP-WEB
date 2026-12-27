import React, { useState, useMemo, useEffect } from 'react';
import {
  Search,
  CheckCircle2,
  Clock,
  Truck,
  Package,
  X,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  RefreshCw,
  AlertCircle,
  RotateCcw,
  History,
  ExternalLink,
} from 'lucide-react';
import { formatINR } from '../../lib/currency';
import {
  filterAdminOrders,
  getAllowedNextFulfillmentStatus,
  canCancelOrderInAdmin,
} from '../../lib/checkout';
import { CompactComboComponentList } from '../cart/OrderItemsList';

const ORDER_FILTER_PILLS = [
  { id: 'ALL', label: 'All Orders' },
  { id: 'CONFIRMED', label: 'Confirmed' },
  { id: 'PACKED', label: 'Packed' },
  { id: 'SHIPPED', label: 'Shipped' },
  { id: 'DELIVERED', label: 'Delivered' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

const PAYMENT_FILTER_OPTIONS = [
  { id: 'ALL', label: 'All Payments' },
  { id: 'PAID', label: 'Paid' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'FAILED', label: 'Failed' },
  { id: 'REFUNDED', label: 'Refunded' },
];

function getFulfillmentBadge(status = '') {
  const s = String(status || '').toUpperCase();
  if (s === 'DELIVERED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-emerald-50 text-emerald-800 text-[11px] font-semibold border border-emerald-200">
        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
        <span>Delivered</span>
      </span>
    );
  }
  if (s === 'SHIPPED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-blue-50 text-blue-800 text-[11px] font-semibold border border-blue-200">
        <Truck className="w-3 h-3 text-blue-600" />
        <span>Shipped</span>
      </span>
    );
  }
  if (s === 'PACKED' || s === 'READY_FOR_PICKUP') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-amber-50 text-amber-800 text-[11px] font-semibold border border-amber-200">
        <Package className="w-3 h-3 text-amber-600" />
        <span>Packed</span>
      </span>
    );
  }
  if (s === 'CANCELLED' || s === 'RETURNED') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-red-50 text-red-800 text-[11px] font-semibold border border-red-200">
        <X className="w-3 h-3 text-red-600" />
        <span>{s === 'RETURNED' ? 'Returned' : 'Cancelled'}</span>
      </span>
    );
  }
  if (s === 'CONFIRMED' || s === 'PROCESSING') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#FAFAF9] text-[#141414] text-[11px] font-semibold border border-[#E5E5E3]">
        <CheckCircle2 className="w-3 h-3 text-[#B0521F]" />
        <span>Confirmed</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#FAFAF9] text-[#6B6B6B] text-[11px] font-semibold border border-[#E5E5E3]">
      <Clock className="w-3 h-3 text-[#6B6B6B]" />
      <span>{status || 'Pending'}</span>
    </span>
  );
}

function getPaymentBadge(paymentStatus = '', refundStatus = 'NONE') {
  const ps = String(paymentStatus || 'PENDING').toUpperCase();
  const rs = String(refundStatus || 'NONE').toUpperCase();

  let badgeClass = 'bg-[#FAFAF9] text-[#6B6B6B] border-[#E5E5E3]';
  if (ps === 'PAID') badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
  else if (ps === 'REFUNDED') badgeClass = 'bg-slate-100 text-slate-800 border-slate-300';
  else if (ps === 'FAILED') badgeClass = 'bg-red-50 text-red-700 border-red-200';
  else if (ps === 'AUTHORIZED') badgeClass = 'bg-amber-50 text-amber-800 border-amber-200';

  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className={`inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-semibold border ${badgeClass}`}>
        {ps}
      </span>
      {rs && rs !== 'NONE' && (
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded-[4px] text-[10px] font-semibold border ${
            rs === 'PROCESSED'
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : rs === 'FAILED'
                ? 'bg-red-50 text-red-700 border-red-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          Refund: {rs}
        </span>
      )}
    </div>
  );
}

function formatDeliveryLine(delivery, shippingAddress) {
  if (shippingAddress && typeof shippingAddress === 'string') return shippingAddress;
  if (typeof delivery === 'string' && delivery.trim()) return delivery;
  if (delivery && typeof delivery === 'object') {
    const parts = [delivery.address, delivery.city, delivery.state, delivery.pincode].filter(Boolean);
    if (parts.length > 0) return parts.join(', ');
  }
  return '—';
}

export function AdminOrdersTab({
  orders = [],
  loading = false,
  error = '',
  onRefresh,
  onUpdateOrderStatus,
  onUpdateOrderTracking,
  onCancelOrder,
  onInitiateRefund,
  selectedOrder,
  onSelectOrder,
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Drawer action state
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [trackingNumberInput, setTrackingNumberInput] = useState('');
  const [courierNameInput, setCourierNameInput] = useState('');
  const [trackingUrlInput, setTrackingUrlInput] = useState('');
  const [statusNoteInput, setStatusNoteInput] = useState('');
  const [cancelReasonInput, setCancelReasonInput] = useState('');

  useEffect(() => {
    setActionError('');
    setActionSuccess('');
    setStatusNoteInput('');
    setCancelReasonInput('');
    if (selectedOrder) {
      setTrackingNumberInput(selectedOrder.tracking_number || '');
      setCourierNameInput(selectedOrder.courier_name || selectedOrder.courier_partner || '');
      setTrackingUrlInput(selectedOrder.tracking_url || '');
    } else {
      setTrackingNumberInput('');
      setCourierNameInput('');
      setTrackingUrlInput('');
    }
  }, [selectedOrder?.id, selectedOrder?.orderId]);

  const filteredOrders = useMemo(
    () =>
      filterAdminOrders(orders, {
        search,
        orderStatus: statusFilter,
        paymentStatus: paymentFilter,
        dateFrom,
        dateTo,
      }),
    [orders, search, statusFilter, paymentFilter, dateFrom, dateTo]
  );

  const hasActiveFilters =
    search.trim() !== '' ||
    statusFilter !== 'ALL' ||
    paymentFilter !== 'ALL' ||
    dateFrom !== '' ||
    dateTo !== '';

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setPaymentFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const handleAdvanceStatus = async (order, nextStatus) => {
    if (!onUpdateOrderStatus || !nextStatus) return;
    setActionBusy(true);
    setActionError('');
    setActionSuccess('');
    try {
      const targetId = order.id || order.orderId;
      await onUpdateOrderStatus(targetId, nextStatus, {
        trackingNumber: trackingNumberInput || order.tracking_number || null,
        courierName: courierNameInput || order.courier_name || order.courier_partner || null,
        trackingUrl: trackingUrlInput || order.tracking_url || null,
        note: statusNoteInput || null,
      });
      setActionSuccess(`Order moved to ${nextStatus}.`);
      setStatusNoteInput('');
    } catch (err) {
      setActionError(err.message || 'Unable to update order status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveTracking = async () => {
    if (!selectedOrder || !onUpdateOrderTracking) return;
    setActionBusy(true);
    setActionError('');
    setActionSuccess('');
    try {
      await onUpdateOrderTracking(selectedOrder.id || selectedOrder.orderId, {
        trackingNumber: trackingNumberInput,
        courierName: courierNameInput,
        trackingUrl: trackingUrlInput,
      });
      setActionSuccess('Tracking details saved.');
    } catch (err) {
      setActionError(err.message || 'Unable to save tracking details.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelOrder = async ({ initiateRefund = false } = {}) => {
    if (!selectedOrder || !onCancelOrder) return;
    setActionBusy(true);
    setActionError('');
    setActionSuccess('');
    try {
      const reason = cancelReasonInput.trim() || 'Cancelled by store admin';
      const res = await onCancelOrder(selectedOrder.id || selectedOrder.orderId, {
        reason,
        initiateRefund,
      });
      if (res?.refundError) {
        setActionError(
          `Order cancelled${res.stockRestored ? ' and stock restored' : ''}, but Razorpay refund failed: ${res.refundError.message}`
        );
      } else if (res?.refund) {
        setActionSuccess(
          `Order cancelled${res.stockRestored ? ', stock restored' : ''}, and Razorpay refund ${res.refund.refundId} is ${res.refund.refundStatus}.`
        );
      } else {
        setActionSuccess(
          `Order cancelled${res?.stockRestored ? ' and inventory restored atomically.' : '.'}`
        );
      }
      setCancelReasonInput('');
    } catch (err) {
      setActionError(err.message || 'Unable to cancel order.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRefundClick = async () => {
    if (!selectedOrder || !onInitiateRefund) return;
    setActionBusy(true);
    setActionError('');
    setActionSuccess('');
    try {
      const res = await onInitiateRefund(selectedOrder.id || selectedOrder.orderId, {
        reason:
          selectedCurrStatus === 'RETURNED'
            ? 'Customer refund for returned order'
            : selectedOrder.cancelled_reason || 'Customer refund for cancelled order',
      });
      setActionSuccess(
        `Razorpay refund ${res.refundId} recorded with status ${res.refundStatus} (${formatINR(res.refundAmount)}).`
      );
    } catch (err) {
      setActionError(err.message || 'Razorpay refund initiation failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const selectedCurrStatus = String(selectedOrder?.order_status || selectedOrder?.status || '').toUpperCase();
  const selectedPaymentStatus = String(selectedOrder?.payment_status || 'PENDING').toUpperCase();
  const selectedRefundStatus = String(selectedOrder?.refund_status || 'NONE').toUpperCase();
  const nextFulfillment = selectedOrder
    ? getAllowedNextFulfillmentStatus(selectedCurrStatus, selectedPaymentStatus)
    : null;
  const canCancelSelected = selectedOrder ? canCancelOrderInAdmin(selectedCurrStatus) : false;
  const canRefundSelected =
    selectedOrder &&
    ['CANCELLED', 'RETURNED'].includes(selectedCurrStatus) &&
    selectedPaymentStatus === 'PAID' &&
    ['NONE', 'FAILED'].includes(selectedRefundStatus);

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Tab Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold text-[#141414] tracking-tight">
            Orders & Shipments
          </h1>
          <p className="text-[13px] text-[#6B6B6B] mt-0.5">
            Monitor incoming customer purchases, inspect order lines, manage fulfillment, cancellations, and Razorpay refunds
          </p>
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E5E3] bg-white hover:border-[#141414] text-[12px] font-semibold text-[#141414] transition-colors cursor-pointer disabled:opacity-50 self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Refreshing...' : 'Refresh Orders'}</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-[6px] text-[13px] text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          {/* Search */}
          <div className="relative flex-1 max-w-xl">
            <Search className="w-4 h-4 text-[#6B6B6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search order #, customer name, phone, pay_... reference, or tracking #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-[13px] bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] text-[#141414] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#141414] focus:bg-white"
            />
          </div>

          {/* Payment status & date filters */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by payment status"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              className="text-[12px] font-medium bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] px-2.5 py-2 text-[#141414] focus:outline-none focus:border-[#141414]"
            >
              {PAYMENT_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <input
              type="date"
              aria-label="Filter from date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="text-[12px] bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] px-2.5 py-1.5 text-[#141414] focus:outline-none focus:border-[#141414]"
            />
            <span className="text-[11px] text-[#6B6B6B]">to</span>
            <input
              type="date"
              aria-label="Filter to date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="text-[12px] bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] px-2.5 py-1.5 text-[#141414] focus:outline-none focus:border-[#141414]"
            />

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-2.5 py-1.5 text-[12px] font-semibold text-[#B0521F] hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Order Status Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
          {ORDER_FILTER_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`px-3 py-1.5 text-[12px] font-semibold rounded-[6px] transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === pill.id
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#FAFAF9] text-[#6B6B6B] hover:text-[#141414] hover:bg-[#E5E5E3]/50 border border-[#E5E5E3]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Orders Table */}
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] border-collapse">
            <thead>
              <tr className="bg-[#FAFAF9] border-b border-[#E5E5E3] text-[#6B6B6B]">
                <th className="py-3 px-4 font-medium">Order #</th>
                <th className="py-3 px-4 font-medium">Date</th>
                <th className="py-3 px-4 font-medium">Customer Details</th>
                <th className="py-3 px-4 font-medium">Items & Models</th>
                <th className="py-3 px-4 font-medium">Total</th>
                <th className="py-3 px-4 font-medium">Payment</th>
                <th className="py-3 px-4 font-medium">Fulfillment</th>
                <th className="py-3 px-4 font-medium text-right">Next Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5E3]">
              {filteredOrders.length > 0 ? (
                filteredOrders.map((ord) => {
                  const nextStep = getAllowedNextFulfillmentStatus(
                    ord.order_status || ord.status,
                    ord.payment_status
                  );
                  return (
                    <tr
                      key={ord.id || ord.orderId}
                      onClick={() => onSelectOrder(ord)}
                      className="hover:bg-[#FAFAF9]/60 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 font-mono font-semibold text-[#141414] whitespace-nowrap">
                        <div>{ord.order_number || ord.orderId}</div>
                        {ord.razorpay_payment_id && (
                          <div className="text-[10px] font-normal text-[#6B6B6B]">
                            {ord.razorpay_payment_id}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-[#6B6B6B] whitespace-nowrap">
                        {ord.createdAt
                          ? new Date(ord.createdAt).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })
                          : '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-[#141414]">
                          {ord.contact?.name || 'Customer'}
                        </div>
                        <div className="text-[11px] text-[#6B6B6B]">
                          {ord.contact?.phone || '—'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="space-y-0.5">
                          {(ord.items || []).slice(0, 2).map((it, idx) => (
                            <div key={idx} className="text-[#141414] text-[12px] line-clamp-1">
                              <span>
                                {it.quantity}x {it.name}
                                {it.custom_image_path && (
                                  <span className="ml-1 px-1.5 py-0.5 rounded-[4px] bg-[#F9EDE7] text-[#B0521F] text-[10px] font-semibold uppercase">Custom</span>
                                )}
                              </span>
                              {it.selected_model && it.selected_model.toLowerCase() !== 'universal' && (
                                <span className="text-[#6B6B6B] ml-1">({it.selected_model})</span>
                              )}
                              {it.color && (
                                <span className="text-[#B0521F] ml-1">[{it.color}]</span>
                              )}
                            </div>
                          ))}
                          {(ord.items?.length || 0) > 2 && (
                            <span className="text-[11px] text-[#6B6B6B]">
                              +{ord.items.length - 2} more items
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-[#141414] tabular-nums whitespace-nowrap">
                        {formatINR(ord.total)}
                      </td>
                      <td className="py-3.5 px-4">
                        {getPaymentBadge(ord.payment_status, ord.refund_status)}
                      </td>
                      <td className="py-3.5 px-4">
                        {getFulfillmentBadge(ord.order_status || ord.status)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {nextStep ? (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleAdvanceStatus(ord, nextStep)}
                            className="text-[12px] font-semibold bg-[#141414] hover:bg-black text-white rounded-[4px] px-2.5 py-1 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            Mark {nextStep.charAt(0) + nextStep.slice(1).toLowerCase()}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectOrder(ord)}
                            className="text-[12px] font-semibold text-[#B0521F] hover:underline cursor-pointer"
                          >
                            Details
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="8" className="py-16 text-center text-[#6B6B6B]">
                    <div className="w-12 h-12 rounded-full bg-[#FAFAF9] border border-[#E5E5E3] flex items-center justify-center mx-auto mb-3 text-[#8C8C8C]">
                      <Package className="w-6 h-6 text-[#8C8C8C]" />
                    </div>
                    {orders.length === 0 ? (
                      <>
                        <p className="text-[15px] font-semibold text-[#141414]">
                          {loading ? 'Loading Orders...' : 'No Orders Recorded Yet'}
                        </p>
                        <p className="text-[12px] text-[#6B6B6B] mt-1 max-w-sm mx-auto">
                          New orders placed online will appear here in real time from Supabase.
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-[15px] font-semibold text-[#141414]">No Matching Orders</p>
                        <p className="text-[12px] text-[#6B6B6B] mt-1 max-w-sm mx-auto">
                          No orders match your search query or filters.
                        </p>
                      </>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Details Drawer */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-black/40 flex justify-end animate-fade-in">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl flex flex-col border-l border-[#E5E5E3]">
            {/* Drawer Header */}
            <div className="p-5 border-b border-[#E5E5E3] flex items-center justify-between">
              <div>
                <span className="text-[11px] uppercase tracking-wider text-[#6B6B6B] font-semibold">
                  Order Details
                </span>
                <h3 className="text-[18px] font-semibold text-[#141414] font-mono">
                  {selectedOrder.order_number || selectedOrder.orderId}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onSelectOrder(null)}
                className="w-8 h-8 rounded-full hover:bg-[#FAFAF9] flex items-center justify-center text-[#6B6B6B] hover:text-[#141414] cursor-pointer"
                aria-label="Close details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {actionError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-[6px] text-[12px] text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{actionError}</span>
                </div>
              )}

              {actionSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-[6px] text-[12px] text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{actionSuccess}</span>
                </div>
              )}

              {/* Fulfillment & Payment Status Summary */}
              <div className="p-4 bg-[#FAFAF9] border border-[#E5E5E3] rounded-[6px] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-[#6B6B6B] block mb-1">
                      Fulfillment Status
                    </span>
                    {getFulfillmentBadge(selectedCurrStatus)}
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] uppercase tracking-wider text-[#6B6B6B] block mb-1">
                      Payment & Refund Status
                    </span>
                    {getPaymentBadge(selectedPaymentStatus, selectedRefundStatus)}
                  </div>
                </div>

                {/* Strict Progression Bar: CONFIRMED -> PACKED -> SHIPPED -> DELIVERED */}
                {selectedPaymentStatus === 'PAID' &&
                  !['CANCELLED', 'RETURNED', 'DELIVERED'].includes(selectedCurrStatus) && (
                    <div className="pt-2 border-t border-[#E5E5E3] space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] text-[#6B6B6B]">
                        <span>Progression: CONFIRMED → PACKED → SHIPPED → DELIVERED</span>
                      </div>

                      <input
                        type="text"
                        placeholder="Optional status note (recorded in history)..."
                        value={statusNoteInput}
                        onChange={(e) => setStatusNoteInput(e.target.value)}
                        className="w-full px-3 py-1.5 text-[12px] bg-white border border-[#E5E5E3] rounded-[4px] text-[#141414] focus:outline-none focus:border-[#141414]"
                      />

                      <div className="grid grid-cols-3 gap-2">
                        {['PACKED', 'SHIPPED', 'DELIVERED'].map((stage) => {
                          const isAllowed = nextFulfillment === stage;
                          return (
                            <button
                              key={stage}
                              type="button"
                              disabled={!isAllowed || actionBusy}
                              onClick={() => handleAdvanceStatus(selectedOrder, stage)}
                              className={`py-2 px-2 text-[11px] font-semibold rounded-[4px] border transition-colors ${
                                isAllowed
                                  ? 'bg-[#141414] text-white border-[#141414] hover:bg-black cursor-pointer'
                                  : 'bg-white text-[#9CA3AF] border-[#E5E5E3] cursor-not-allowed opacity-60'
                              }`}
                            >
                              Mark {stage.charAt(0) + stage.slice(1).toLowerCase()}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Shipment & Courier Tracking Editor */}
                {['PACKED', 'READY_FOR_PICKUP', 'SHIPPED', 'DELIVERED'].includes(selectedCurrStatus) && (
                  <div className="pt-3 border-t border-[#E5E5E3] space-y-2">
                    <span className="text-[12px] font-semibold text-[#141414] block">
                      Shipment & Tracking Details
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Courier partner (e.g. ST Courier)"
                        value={courierNameInput}
                        onChange={(e) => setCourierNameInput(e.target.value)}
                        disabled={selectedCurrStatus === 'DELIVERED'}
                        className="px-2.5 py-1.5 text-[12px] bg-white border border-[#E5E5E3] rounded-[4px] text-[#141414] disabled:bg-[#FAFAF9]"
                      />
                      <input
                        type="text"
                        placeholder="Tracking number / AWB"
                        value={trackingNumberInput}
                        onChange={(e) => setTrackingNumberInput(e.target.value)}
                        disabled={selectedCurrStatus === 'DELIVERED'}
                        className="px-2.5 py-1.5 text-[12px] bg-white border border-[#E5E5E3] rounded-[4px] text-[#141414] font-mono disabled:bg-[#FAFAF9]"
                      />
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        placeholder="Tracking URL (https://...)"
                        value={trackingUrlInput}
                        onChange={(e) => setTrackingUrlInput(e.target.value)}
                        disabled={selectedCurrStatus === 'DELIVERED'}
                        className="flex-1 px-2.5 py-1.5 text-[12px] bg-white border border-[#E5E5E3] rounded-[4px] text-[#141414] disabled:bg-[#FAFAF9]"
                      />
                      {['PACKED', 'READY_FOR_PICKUP', 'SHIPPED'].includes(selectedCurrStatus) && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={handleSaveTracking}
                          className="px-3 py-1.5 text-[11px] font-semibold border border-[#141414] text-[#141414] hover:bg-[#141414] hover:text-white rounded-[4px] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Save Tracking
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Customer Contact & Delivery Address */}
              <div className="space-y-3">
                <h4 className="text-[13px] font-semibold text-[#141414]">Customer & Delivery</h4>
                <div className="border border-[#E5E5E3] rounded-[6px] p-3.5 space-y-2 text-[13px]">
                  <div className="font-semibold text-[#141414]">{selectedOrder.contact?.name || 'Customer'}</div>
                  <div className="flex items-center gap-2 text-[#6B6B6B]">
                    <Phone className="w-3.5 h-3.5 text-[#141414]" />
                    <span>{selectedOrder.contact?.phone || '—'}</span>
                  </div>
                  {selectedOrder.contact?.email && (
                    <div className="flex items-center gap-2 text-[#6B6B6B]">
                      <Mail className="w-3.5 h-3.5 text-[#141414]" />
                      <span>{selectedOrder.contact.email}</span>
                    </div>
                  )}
                  <div className="flex items-start gap-2 text-[#6B6B6B]">
                    <MapPin className="w-3.5 h-3.5 text-[#141414] shrink-0 mt-0.5" />
                    <span>{formatDeliveryLine(selectedOrder.delivery, selectedOrder.shipping_address)}</span>
                  </div>
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-3">
                <h4 className="text-[13px] font-semibold text-[#141414]">
                  Ordered Items ({selectedOrder.items?.length || 0})
                </h4>
                <div className="divide-y divide-[#E5E5E3] border border-[#E5E5E3] rounded-[6px] overflow-hidden">
                  {(selectedOrder.items || []).map((it, idx) => (
                    <div key={it.id || idx} className="p-3 bg-white space-y-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-semibold text-[#141414] truncate">{it.name}</div>
                          <div className="text-[11px] text-[#6B6B6B] flex flex-wrap gap-x-2">
                            {it.product_type && (
                              <span className="uppercase font-medium">{it.product_type}</span>
                            )}
                            {it.selected_model && it.selected_model.toLowerCase() !== 'universal' && (
                              <span>Model: {it.selected_model}</span>
                            )}
                            {it.color && <span className="text-[#B0521F]">Colour: {it.color}</span>}
                          </div>
                          <div className="text-[12px] text-[#6B6B6B] mt-0.5">
                            Qty: {it.quantity} × {formatINR(it.unit_price ?? it.price)}
                          </div>
                        </div>
                        <div className="text-[13px] font-semibold text-[#141414] tabular-nums">
                          {formatINR(it.line_total ?? (it.price || 0) * (it.quantity || 1))}
                        </div>
                      </div>

                      {it.custom_image_path && (
                        <div className="flex items-center gap-3 pt-1">
                          {it.custom_image_url ? (
                            <a href={it.custom_image_url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                              <img
                                src={it.custom_image_url}
                                alt="Customer photo to print"
                                className="w-16 h-28 object-cover rounded-[6px] border border-[#E5E5E3] bg-[#FAFAF9]"
                              />
                            </a>
                          ) : (
                            <div className="w-16 h-28 rounded-[6px] border border-dashed border-[#E5E5E3] flex items-center justify-center text-[10px] text-[#6B6B6B] text-center px-1">
                              Photo unavailable
                            </div>
                          )}
                          <div className="text-[12px] text-[#6B6B6B] space-y-1">
                            <div className="font-semibold text-[#141414]">Photo to print</div>
                            <div>Already cropped to the case shape the customer saw.</div>
                            {it.custom_image_url && (
                              <a
                                href={it.custom_image_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                download
                                className="inline-block text-[#B0521F] font-semibold hover:underline"
                              >
                                Open / download full size
                              </a>
                            )}
                          </div>
                        </div>
                      )}

                      {it.is_combo && Array.isArray(it.combo_components || it.components) &&
                        (it.combo_components || it.components).length > 0 && (
                          <CompactComboComponentList
                            components={it.combo_components || it.components}
                            quantity={it.quantity}
                          />
                        )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Order Financials & Payment Info */}
              <div className="border border-[#E5E5E3] rounded-[6px] p-4 space-y-2 bg-[#FAFAF9] text-[13px]">
                <div className="flex items-center gap-2 font-semibold text-[#141414] pb-1">
                  <CreditCard className="w-4 h-4 text-[#B0521F]" />
                  <span>Payment & Refund Ledger</span>
                </div>
                <div className="flex justify-between text-[#6B6B6B]">
                  <span>Subtotal</span>
                  <span className="tabular-nums font-medium text-[#141414]">
                    {formatINR(selectedOrder.subtotal || selectedOrder.total)}
                  </span>
                </div>
                <div className="flex justify-between text-[#6B6B6B]">
                  <span>Shipping Fee</span>
                  <span className="tabular-nums font-medium text-[#141414]">
                    {formatINR(selectedOrder.shippingFee || 0)}
                  </span>
                </div>
                <div className="pt-2 border-t border-[#E5E5E3] flex justify-between text-[15px] font-semibold text-[#141414]">
                  <span>Grand Total</span>
                  <span className="tabular-nums">{formatINR(selectedOrder.total)}</span>
                </div>
                <div className="pt-2 border-t border-[#E5E5E3] text-[12px] space-y-1 text-[#6B6B6B]">
                  <div>
                    Payment Status:{' '}
                    <strong className="text-[#141414]">{selectedPaymentStatus}</strong>
                    {selectedOrder.payment_method ? ` (${selectedOrder.payment_method})` : ''}
                  </div>
                  {selectedOrder.razorpay_order_id && (
                    <div className="font-mono text-[11px]">
                      Razorpay Order: {selectedOrder.razorpay_order_id}
                    </div>
                  )}
                  {(selectedOrder.razorpay_payment_id || selectedOrder.payment_reference) && (
                    <div className="font-mono text-[11px]">
                      Payment Ref: {selectedOrder.razorpay_payment_id || selectedOrder.payment_reference}
                    </div>
                  )}
                  {selectedRefundStatus !== 'NONE' && (
                    <div className="pt-1 text-[12px] text-[#141414]">
                      Refund: <strong>{selectedRefundStatus}</strong>
                      {selectedOrder.refund_amount > 0 && ` • ${formatINR(selectedOrder.refund_amount)}`}
                      {selectedOrder.refund_id && (
                        <span className="font-mono text-[11px] block text-[#6B6B6B]">
                          Refund ID: {selectedOrder.refund_id}
                        </span>
                      )}
                      {selectedOrder.refund_failure_reason && (
                        <span className="block text-red-700 text-[11px]">
                          Failure: {selectedOrder.refund_failure_reason}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Cancellation & Razorpay Refund Actions */}
              <div className="border border-[#E5E5E3] rounded-[6px] p-4 space-y-3 bg-white">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#141414]">
                  <RotateCcw className="w-4 h-4 text-[#B0521F]" />
                  <span>Cancellation & Razorpay Refund</span>
                </div>

                {canCancelSelected && (
                  <div className="space-y-2.5">
                    <p className="text-[12px] text-[#6B6B6B]">
                      {selectedPaymentStatus === 'PAID'
                        ? 'Cancelling this paid pre-shipped order atomically restores deducted product and combo snapshot stock. You can initiate the Razorpay refund immediately or afterwards.'
                        : 'Pending or unpaid orders cancel safely without altering product inventory.'}
                    </p>
                    <input
                      type="text"
                      placeholder="Cancellation reason (required for audit log)"
                      value={cancelReasonInput}
                      onChange={(e) => setCancelReasonInput(e.target.value)}
                      className="w-full px-3 py-1.5 text-[12px] bg-[#FAFAF9] border border-[#E5E5E3] rounded-[4px] text-[#141414] focus:outline-none focus:border-[#141414]"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleCancelOrder({ initiateRefund: false })}
                        className="px-3.5 py-2 text-[12px] font-semibold rounded-[4px] border border-red-300 bg-red-50 text-red-800 hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Cancel Order
                      </button>
                      {selectedPaymentStatus === 'PAID' && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleCancelOrder({ initiateRefund: true })}
                          className="px-3.5 py-2 text-[12px] font-semibold rounded-[4px] bg-[#141414] text-white hover:bg-black transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Cancel, Restock & Refund via Razorpay
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {['SHIPPED', 'DELIVERED'].includes(selectedCurrStatus) && (
                  <p className="text-[12px] text-[#6B6B6B]">
                    Order is <strong>{selectedCurrStatus}</strong>. Ordinary cancellation is blocked once an order leaves for delivery.
                  </p>
                )}

                {['CANCELLED', 'RETURNED'].includes(selectedCurrStatus) && (
                  <div className="space-y-2 text-[12px]">
                    {selectedCurrStatus === 'RETURNED' ? (
                      <p className="text-red-700 font-medium">
                        Order returned. Stock for returned items is added back when the order is marked Returned.
                      </p>
                    ) : (
                      <p className="text-red-700 font-medium">
                        Order cancelled
                        {selectedOrder.cancelled_reason ? `: "${selectedOrder.cancelled_reason}"` : '.'}
                      </p>
                    )}
                    {canRefundSelected && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleRefundClick}
                        className="px-4 py-2 text-[12px] font-semibold rounded-[4px] bg-[#141414] text-white hover:bg-black transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Initiate Full Razorpay Refund ({formatINR(selectedOrder.total)})
                      </button>
                    )}
                    {selectedRefundStatus === 'PENDING' && (
                      <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-[4px] px-3 py-2">
                        Refund {selectedOrder.refund_id || ''} is pending confirmation from Razorpay webhooks. Duplicate refund initiation is blocked.
                      </p>
                    )}
                    {selectedRefundStatus === 'PROCESSED' && (
                      <p className="text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-[4px] px-3 py-2">
                        Full Razorpay refund ({selectedOrder.refund_id}) has been processed.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Status History Timeline */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#141414]">
                  <History className="w-4 h-4 text-[#B0521F]" />
                  <span>Status History</span>
                </div>
                {Array.isArray(selectedOrder.status_history) && selectedOrder.status_history.length > 0 ? (
                  <div className="border border-[#E5E5E3] rounded-[6px] divide-y divide-[#E5E5E3]">
                    {selectedOrder.status_history.map((entry, idx) => (
                      <div key={entry.id || idx} className="p-3 text-[12px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#141414]">
                            {entry.from_status ? `${entry.from_status} → ${entry.to_status}` : entry.to_status}
                          </span>
                          <span className="text-[11px] text-[#6B6B6B]">
                            {entry.created_at
                              ? new Date(entry.created_at).toLocaleString('en-IN')
                              : ''}
                          </span>
                        </div>
                        {entry.note && <p className="text-[#6B6B6B]">{entry.note}</p>}
                        <div className="text-[11px] text-[#6B6B6B] flex flex-wrap gap-x-3">
                          <span>Source: {entry.actor_type || 'SYSTEM'}</span>
                          {entry.changed_by_email && <span>By: {entry.changed_by_email}</span>}
                          {entry.tracking_number && (
                            <span className="font-mono">
                              Tracking: {entry.courier_name ? `${entry.courier_name} ` : ''}
                              {entry.tracking_number}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[12px] text-[#6B6B6B]">
                    No transition history recorded yet.
                  </p>
                )}
              </div>

              {selectedOrder.tracking_url && (
                <a
                  href={selectedOrder.tracking_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-blue-700 hover:underline"
                >
                  <span>Open Carrier Tracking</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminOrdersTab;
