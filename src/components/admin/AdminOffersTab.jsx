import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Tag,
  Plus,
  Search,
  Pencil,
  Trash2,
  Power,
  X,
  Check,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';

const DISCOUNT_TYPE_LABELS = {
  percentage: 'Percentage Off (%)',
  flat: 'Flat Amount Off (₹)',
  free_shipping: 'Free Shipping',
};

const EMPTY_FORM = {
  id: null,
  code: '',
  discount_type: 'percentage',
  discount_value: '',
  applies_to: 'all',
  applicable_product_ids: [],
  min_order_value: '0',
  usage_limit: '',
  expires_at: '',
  is_active: true,
  applies_to_combos: false,
};

function toLocalDatetimeInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function getAdminAuthHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export function AdminOffersTab({ products = [] }) {
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [productSearch, setProductSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchCoupons = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/admin/coupons', { headers });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load coupons.');
      }
      setCoupons(data.coupons || []);
    } catch (err) {
      setError(err.message || 'Could not load coupons.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCoupons();
  }, [fetchCoupons]);

  const filteredCoupons = useMemo(() => {
    const q = search.trim().toUpperCase();
    return coupons.filter((c) => {
      if (q && !String(c.code || '').toUpperCase().includes(q)) return false;
      if (statusFilter === 'active' && !c.is_active) return false;
      if (statusFilter === 'inactive' && c.is_active) return false;
      if (typeFilter !== 'ALL' && c.discount_type !== typeFilter) return false;
      return true;
    });
  }, [coupons, search, statusFilter, typeFilter]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return (products || [])
      .filter((p) => !q || String(p.name || '').toLowerCase().includes(q))
      .slice(0, 50);
  }, [products, productSearch]);

  const openCreateModal = () => {
    setForm(EMPTY_FORM);
    setProductSearch('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (coupon) => {
    setForm({
      id: coupon.id,
      code: coupon.code || '',
      discount_type: coupon.discount_type || 'percentage',
      discount_value:
        coupon.discount_type === 'free_shipping' ? '' : String(coupon.discount_value ?? ''),
      applies_to: coupon.applies_to || 'all',
      applicable_product_ids: Array.isArray(coupon.applicable_product_ids)
        ? coupon.applicable_product_ids
        : [],
      min_order_value: String(coupon.min_order_value ?? 0),
      usage_limit:
        coupon.usage_limit === null || coupon.usage_limit === undefined
          ? ''
          : String(coupon.usage_limit),
      expires_at: toLocalDatetimeInput(coupon.expires_at),
      is_active: Boolean(coupon.is_active),
      applies_to_combos: Boolean(coupon.applies_to_combos),
    });
    setProductSearch('');
    setFormError('');
    setModalOpen(true);
  };

  const toggleProductSelection = (productId) => {
    setForm((prev) => {
      const exists = prev.applicable_product_ids.includes(productId);
      return {
        ...prev,
        applicable_product_ids: exists
          ? prev.applicable_product_ids.filter((id) => id !== productId)
          : [...prev.applicable_product_ids, productId],
      };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError('');

    const normalizedCode = form.code.trim().toUpperCase();
    if (!normalizedCode) {
      setFormError('Coupon code is required.');
      return;
    }

    if (form.discount_type !== 'free_shipping') {
      const val = Number(form.discount_value);
      if (!Number.isFinite(val) || val <= 0) {
        setFormError('Discount value must be greater than 0.');
        return;
      }
      if (form.discount_type === 'percentage' && val > 100) {
        setFormError('Percentage discount cannot exceed 100%.');
        return;
      }
    }

    if (form.applies_to === 'selected' && form.applicable_product_ids.length === 0) {
      setFormError('Please select at least one product.');
      return;
    }

    if (form.usage_limit !== '') {
      const limitNum = Number(form.usage_limit);
      if (!Number.isInteger(limitNum) || limitNum <= 0) {
        setFormError('Usage limit must be a positive whole number.');
        return;
      }
    }

    setSaving(true);
    try {
      const headers = await getAdminAuthHeaders();
      const payload = {
        ...(form.id ? { id: form.id } : {}),
        code: normalizedCode,
        discount_type: form.discount_type,
        discount_value: form.discount_type === 'free_shipping' ? 0 : Number(form.discount_value),
        applies_to: form.applies_to,
        applicable_product_ids:
          form.applies_to === 'selected' ? form.applicable_product_ids : [],
        min_order_value: form.min_order_value === '' ? 0 : Number(form.min_order_value),
        usage_limit: form.usage_limit === '' ? null : Number(form.usage_limit),
        expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
        is_active: form.is_active,
        applies_to_combos: form.applies_to_combos,
      };

      const res = await fetch('/api/admin/coupons', {
        method: form.id ? 'PATCH' : 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save coupon.');
      }
      setModalOpen(false);
      await fetchCoupons();
    } catch (err) {
      setFormError(err.message || 'Could not save coupon.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (coupon) => {
    const nextState = !coupon.is_active;
    const actionLabel = nextState ? 'activate' : 'deactivate';
    if (!window.confirm(`Are you sure you want to ${actionLabel} coupon "${coupon.code}"?`)) {
      return;
    }
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch('/api/admin/coupons', {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          id: coupon.id,
          action: 'toggle_active',
          is_active: nextState,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update coupon status.');
      }
      await fetchCoupons();
    } catch (err) {
      setError(err.message || 'Failed to update coupon.');
    }
  };

  const handleDelete = async (coupon) => {
    if (!window.confirm(`Delete coupon "${coupon.code}"? This cannot be undone.`)) {
      return;
    }
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(`/api/admin/coupons?id=${encodeURIComponent(coupon.id)}`, {
        method: 'DELETE',
        headers,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to delete coupon.');
      }
      await fetchCoupons();
    } catch (err) {
      setError(err.message || 'Failed to delete coupon.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#141414] flex items-center gap-2">
            <Tag className="w-5 h-5" />
            <span>Offers &amp; Coupons</span>
          </h1>
          <p className="text-sm text-[#6B6B6B] mt-1">
            Create and manage promotional coupon codes for checkout.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[6px] bg-[#141414] hover:bg-[#2A2A2A] text-white text-sm font-medium transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create Coupon</span>
        </button>
      </div>

      {/* Search & Filters */}
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#6B6B6B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by coupon code..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] focus:outline-none focus:border-[#141414]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]"
        >
          <option value="ALL">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]"
        >
          <option value="ALL">All Discount Types</option>
          <option value="percentage">Percentage Off (%)</option>
          <option value="flat">Flat Amount Off (₹)</option>
          <option value="free_shipping">Free Shipping</option>
        </select>
      </div>

      {error && (
        <div className="p-3.5 rounded-[6px] bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[#6B6B6B]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading coupons...</span>
          </div>
        ) : filteredCoupons.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#6B6B6B]">
            No coupons found. Click &ldquo;Create Coupon&rdquo; to add your first offer.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FAFAF9] border-b border-[#E5E5E3] text-xs uppercase text-[#6B6B6B]">
                <tr>
                  <th className="px-4 py-3 font-medium">Coupon Code</th>
                  <th className="px-4 py-3 font-medium">Discount Type</th>
                  <th className="px-4 py-3 font-medium">Applies To</th>
                  <th className="px-4 py-3 font-medium">Discount Value</th>
                  <th className="px-4 py-3 font-medium">Min Order</th>
                  <th className="px-4 py-3 font-medium">Usage</th>
                  <th className="px-4 py-3 font-medium">Expiry Date</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E3]">
                {filteredCoupons.map((c) => {
                  const isExpired = c.expires_at && new Date(c.expires_at).getTime() <= Date.now();
                  return (
                    <tr key={c.id} className="hover:bg-[#FAFAF9]">
                      <td className="px-4 py-3 font-semibold text-[#141414]">
                        {c.code}
                        {c.applies_to_combos && (
                          <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#F4F3F0] text-[#4A4A4A] font-medium">
                            +Combos
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A]">
                        {DISCOUNT_TYPE_LABELS[c.discount_type] || c.discount_type}
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A]">
                        {c.applies_to === 'selected'
                          ? `Selected (${(c.applicable_product_ids || []).length})`
                          : 'All Products'}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#141414]">
                        {c.discount_type === 'free_shipping'
                          ? 'Free Shipping'
                          : c.discount_type === 'percentage'
                            ? `${c.discount_value}%`
                            : `₹${Number(c.discount_value).toLocaleString('en-IN')}`}
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A]">
                        ₹{Number(c.min_order_value || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A]">
                        {c.usage_count || 0} / {c.usage_limit ?? '∞'}
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A]">
                        {c.expires_at ? new Date(c.expires_at).toLocaleString('en-IN') : 'No expiry'}
                      </td>
                      <td className="px-4 py-3">
                        {isExpired ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800">
                            Expired
                          </span>
                        ) : c.is_active ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800">
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-neutral-200 text-neutral-700">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            title="Edit coupon"
                            className="p-1.5 rounded hover:bg-[#EFEFEB] text-[#141414] cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(c)}
                            title={c.is_active ? 'Deactivate' : 'Activate'}
                            className="p-1.5 rounded hover:bg-[#EFEFEB] text-[#141414] cursor-pointer"
                          >
                            <Power className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(c)}
                            title="Delete coupon"
                            className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-[10px] border border-[#E5E5E3] w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E5E3]">
              <h2 className="text-lg font-semibold text-[#141414]">
                {form.id ? 'Edit Coupon' : 'Create Coupon'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded hover:bg-[#F4F3F0] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              {formError && (
                <div className="p-3 rounded bg-red-50 border border-red-200 text-red-700 text-sm">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                  Coupon Code *
                </label>
                <input
                  type="text"
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  placeholder="e.g. WRAP10"
                  className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] uppercase focus:outline-none focus:border-[#141414]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                    Discount Type *
                  </label>
                  <select
                    value={form.discount_type}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        discount_type: e.target.value,
                        discount_value: e.target.value === 'free_shipping' ? '' : form.discount_value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]"
                  >
                    <option value="percentage">Percentage Off (%)</option>
                    <option value="flat">Flat Amount Off (₹)</option>
                    <option value="free_shipping">Free Shipping</option>
                  </select>
                </div>

                {form.discount_type !== 'free_shipping' && (
                  <div>
                    <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                      Discount Value *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max={form.discount_type === 'percentage' ? '100' : undefined}
                      required
                      value={form.discount_value}
                      onChange={(e) => setForm({ ...form, discount_value: e.target.value })}
                      placeholder={form.discount_type === 'percentage' ? '10' : '300'}
                      className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] focus:outline-none focus:border-[#141414]"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                  Applies To
                </label>
                <select
                  value={form.applies_to}
                  onChange={(e) => setForm({ ...form, applies_to: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]"
                >
                  <option value="all">All Products</option>
                  <option value="selected">Selected Products</option>
                </select>
              </div>

              {form.applies_to === 'selected' && (
                <div className="border border-[#E5E5E3] rounded-[6px] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#4A4A4A]">
                      Select Products ({form.applicable_product_ids.length} selected)
                    </span>
                  </div>
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search catalog products..."
                    className="w-full px-2.5 py-1.5 text-sm border border-[#E5E5E3] rounded-[6px]"
                  />
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#F4F3F0]">
                    {filteredProducts.map((p) => {
                      const selected = form.applicable_product_ids.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleProductSelection(p.id)}
                          className="w-full flex items-center justify-between px-2 py-1.5 text-left text-xs hover:bg-[#FAFAF9] cursor-pointer"
                        >
                          <span className="truncate pr-2">{p.name}</span>
                          {selected && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                    Minimum Order Value (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={form.min_order_value}
                    onChange={(e) => setForm({ ...form, min_order_value: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                    Usage Limit (blank = unlimited)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={form.usage_limit}
                    onChange={(e) => setForm({ ...form, usage_limit: e.target.value })}
                    placeholder="Unlimited"
                    className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-[#4A4A4A] mb-1">
                  Expiry Date (optional)
                </label>
                <input
                  type="datetime-local"
                  value={form.expires_at}
                  onChange={(e) => setForm({ ...form, expires_at: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px]"
                />
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-sm text-[#141414] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                    className="rounded border-[#E5E5E3]"
                  />
                  <span>Coupon Active &amp; Usable at Checkout</span>
                </label>

                <label className="inline-flex items-center gap-2 text-sm text-[#141414] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.applies_to_combos}
                    onChange={(e) => setForm({ ...form, applies_to_combos: e.target.checked })}
                    className="rounded border-[#E5E5E3]"
                  />
                  <span>Applies to Combos</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-[#E5E5E3]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-[6px] border border-[#E5E5E3] text-sm font-medium text-[#4A4A4A] hover:bg-[#FAFAF9] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-[6px] bg-[#141414] hover:bg-[#2A2A2A] text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{form.id ? 'Save Changes' : 'Create Coupon'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
