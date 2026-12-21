import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, Plus, Pencil, Trash2, Power, X, Loader2, AlertCircle, Search } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { describeOffer, offerBadge, isOfferLive, applyOffers } from '../../../shared/offerEngine.js';

const API = '/api/admin/coupons?kind=offers';

const TYPE_LABELS = {
  buy_x_get_y: 'Buy X Get Y free',
  bundle_price: 'Bundle price (any N for ₹P)',
  qty_discount: '% or ₹ off on N+ items',
};

const SCOPE_LABELS = {
  all: 'Whole store',
  products: 'Chosen products',
  category: 'A category',
  subcategory: 'A subcategory',
  collection: 'A collection',
};

const EMPTY_FORM = {
  id: null,
  name: '',
  offer_type: 'buy_x_get_y',
  buy_qty: '1',
  get_qty: '1',
  bundle_qty: '3',
  bundle_price: '999',
  min_qty: '2',
  discount_type: 'percentage',
  discount_value: '10',
  applies_to: 'all',
  product_ids: [],
  category_id: '',
  subcategory_id: '',
  collection: '',
  badge_text: '',
  card_text: '',
  priority: '0',
  allow_coupons: false,
  starts_at: '',
  ends_at: '',
  is_active: true,
};

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Admin session expired. Please sign in again.');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

function formToPayload(form) {
  return {
    ...form,
    starts_at: form.starts_at ? new Date(form.starts_at).toISOString() : null,
    ends_at: form.ends_at ? new Date(form.ends_at).toISOString() : null,
  };
}

function statusOf(offer) {
  if (!offer.is_active) return { label: 'Off', cls: 'bg-[#F4F3F0] text-[#6B6B6B]' };
  if (isOfferLive(offer)) return { label: 'Live', cls: 'bg-emerald-50 text-emerald-700' };
  const now = Date.now();
  if (offer.starts_at && new Date(offer.starts_at).getTime() > now) return { label: 'Scheduled', cls: 'bg-sky-50 text-sky-700' };
  return { label: 'Ended', cls: 'bg-amber-50 text-amber-700' };
}

export function AdminProductOffersTab({ products = [] }) {
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [productSearch, setProductSearch] = useState('');

  const singles = useMemo(() => products.filter((p) => p && !p.is_combo), [products]);

  const categories = useMemo(() => {
    const m = new Map();
    singles.forEach((p) => p.category_id && m.set(p.category_id, p.category || 'Category'));
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [singles]);

  const subcategories = useMemo(() => {
    const m = new Map();
    singles.forEach((p) => p.subcategory_id && m.set(p.subcategory_id, `${p.category || ''} › ${p.subcategory || 'Subcategory'}`));
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [singles]);

  const collections = useMemo(
    () => [...new Set(singles.map((p) => p.collection).filter(Boolean))].sort(),
    [singles]
  );

  const productName = useMemo(() => new Map(singles.map((p) => [String(p.id), p.name])), [singles]);
  const catName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const subName = useMemo(() => new Map(subcategories.map((c) => [c.id, c.name])), [subcategories]);

  const scopeText = (o) => {
    if (o.applies_to === 'products') {
      const names = (o.product_ids || []).map((id) => productName.get(String(id)) || 'Product');
      return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2} more` : names.join(', ');
    }
    if (o.applies_to === 'category') return `Category: ${catName.get(o.category_id) || '—'}`;
    if (o.applies_to === 'subcategory') return `Subcategory: ${subName.get(o.subcategory_id) || '—'}`;
    if (o.applies_to === 'collection') return `Collection: ${o.collection}`;
    return 'Whole store';
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(API, { headers: await authHeaders() });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load offers.');
      setOffers(data.offers || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setFormError('');
    setProductSearch('');
    setModalOpen(true);
  };

  const openEdit = (o) => {
    setForm({
      ...EMPTY_FORM,
      ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === null ? '' : v])),
      buy_qty: String(o.buy_qty ?? EMPTY_FORM.buy_qty),
      get_qty: String(o.get_qty ?? EMPTY_FORM.get_qty),
      bundle_qty: String(o.bundle_qty ?? EMPTY_FORM.bundle_qty),
      bundle_price: String(o.bundle_price ?? EMPTY_FORM.bundle_price),
      min_qty: String(o.min_qty ?? EMPTY_FORM.min_qty),
      discount_type: o.discount_type || 'percentage',
      discount_value: String(o.discount_value ?? EMPTY_FORM.discount_value),
      priority: String(o.priority ?? 0),
      product_ids: o.product_ids || [],
      starts_at: toLocalInput(o.starts_at),
      ends_at: toLocalInput(o.ends_at),
      allow_coupons: Boolean(o.allow_coupons),
      is_active: Boolean(o.is_active),
    });
    setFormError('');
    setProductSearch('');
    setModalOpen(true);
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const res = await fetch(API, {
        method: form.id ? 'PATCH' : 'POST',
        headers: await authHeaders(),
        body: JSON.stringify(formToPayload(form)),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save the offer.');
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (o) => {
    try {
      const res = await fetch(API, {
        method: 'PATCH',
        headers: await authHeaders(),
        body: JSON.stringify({ id: o.id, action: 'toggle_active', is_active: !o.is_active }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not update the offer.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (o) => {
    if (!window.confirm(`Delete offer "${o.name}"? Past orders keep their record of it.`)) return;
    try {
      const res = await fetch(`${API}&id=${encodeURIComponent(o.id)}`, { method: 'DELETE', headers: await authHeaders() });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not delete the offer.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  // Live preview of the form: badge, card line, and a worked example
  const preview = useMemo(() => {
    const draft = {
      ...form,
      id: 'preview',
      is_active: true,
      starts_at: null,
      ends_at: null,
      applies_to: 'all',
      buy_qty: Number(form.buy_qty),
      get_qty: Number(form.get_qty),
      bundle_qty: Number(form.bundle_qty),
      bundle_price: Number(form.bundle_price),
      min_qty: Number(form.min_qty),
      discount_value: Number(form.discount_value),
      badge_text: form.badge_text || null,
      card_text: form.card_text || null,
    };
    const qty =
      form.offer_type === 'buy_x_get_y'
        ? draft.buy_qty + draft.get_qty
        : form.offer_type === 'bundle_price'
          ? draft.bundle_qty
          : draft.min_qty;
    const price = 499;
    const r = applyOffers([{ key: 'x', productId: 'x', unitPrice: price, quantity: qty || 0 }], [draft]);
    return {
      badge: offerBadge(draft),
      line: describeOffer(draft),
      example: qty > 0 ? `${qty} × ₹${price} = ₹${(qty * price).toLocaleString('en-IN')} → customer pays ₹${r.total.toLocaleString('en-IN')}` : '',
      saving: r.discount,
    };
  }, [form]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = q ? singles.filter((p) => `${p.name} ${p.product_id || ''}`.toLowerCase().includes(q)) : singles;
    return list.slice(0, 60);
  }, [singles, productSearch]);

  const input = 'w-full px-3 py-2 text-sm border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]';
  const label = 'block text-xs font-semibold text-[#141414] mb-1';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#141414] flex items-center gap-2">
            <Gift className="w-5 h-5" />
            <span>Product offers</span>
          </h1>
          <p className="text-sm text-[#6B6B6B] mt-1">
            Buy 1 Get 1, any 3 for ₹999 and more. Applied automatically in the bag; offers never stack.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[6px] bg-[#141414] hover:bg-[#2A2A2A] text-white text-sm font-medium cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Create offer</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-[6px] bg-red-50 border border-red-200 text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="bg-white border border-[#E5E5E3] rounded-[8px] overflow-hidden">
        {loading ? (
          <div className="p-8 flex items-center justify-center text-sm text-[#6B6B6B] gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading offers…
          </div>
        ) : offers.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#6B6B6B]">No product offers yet. Create your first one.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-[#FAFAF9] text-[11px] uppercase tracking-wider text-[#6B6B6B]">
                <tr>
                  <th className="text-left px-4 py-2.5">Offer</th>
                  <th className="text-left px-4 py-2.5">Applies to</th>
                  <th className="text-left px-4 py-2.5">Dates</th>
                  <th className="text-left px-4 py-2.5">Coupons</th>
                  <th className="text-left px-4 py-2.5">Status</th>
                  <th className="text-right px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => {
                  const st = statusOf(o);
                  return (
                    <tr key={o.id} className="border-t border-[#F0EFEC] align-top">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex bg-[#B0521F] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-[4px] uppercase tracking-wider">
                            {offerBadge(o)}
                          </span>
                          <span className="font-semibold text-[#141414]">{o.name}</span>
                        </div>
                        <p className="text-xs text-[#6B6B6B] mt-1">{describeOffer(o)}</p>
                      </td>
                      <td className="px-4 py-3 text-[#4A4A4A] max-w-[220px]">{scopeText(o)}</td>
                      <td className="px-4 py-3 text-xs text-[#6B6B6B] whitespace-nowrap">
                        {o.starts_at ? new Date(o.starts_at).toLocaleDateString('en-IN') : 'Now'} →{' '}
                        {o.ends_at ? new Date(o.ends_at).toLocaleDateString('en-IN') : 'No end'}
                      </td>
                      <td className="px-4 py-3 text-xs">{o.allow_coupons ? 'Allowed' : 'Blocked'}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${st.cls}`}>{st.label}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button type="button" title="Edit" onClick={() => openEdit(o)} className="p-1.5 rounded hover:bg-[#F4F3F0] cursor-pointer">
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button type="button" title={o.is_active ? 'Turn off' : 'Turn on'} onClick={() => toggle(o)} className="p-1.5 rounded hover:bg-[#F4F3F0] cursor-pointer">
                            <Power className={`w-4 h-4 ${o.is_active ? 'text-emerald-600' : 'text-[#6B6B6B]'}`} />
                          </button>
                          <button type="button" title="Delete" onClick={() => remove(o)} className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer">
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-start sm:items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <form onSubmit={save} className="bg-white w-full max-w-2xl rounded-[10px] shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E5E3]">
              <h2 className="text-lg font-semibold">{form.id ? 'Edit offer' : 'Create offer'}</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded hover:bg-[#F4F3F0] cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className={label}>Offer name</label>
                  <input className={input} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Leather Buy 1 Get 1" required />
                </div>
                <div>
                  <label className={label}>Type</label>
                  <select className={input} value={form.offer_type} onChange={(e) => set('offer_type', e.target.value)}>
                    {Object.entries(TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>

              {form.offer_type === 'buy_x_get_y' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={label}>Customer buys</label>
                    <input type="number" min="1" max="20" className={input} value={form.buy_qty} onChange={(e) => set('buy_qty', e.target.value)} />
                  </div>
                  <div>
                    <label className={label}>Gets free (cheapest items)</label>
                    <input type="number" min="1" max="20" className={input} value={form.get_qty} onChange={(e) => set('get_qty', e.target.value)} />
                  </div>
                </div>
              )}
              {form.offer_type === 'bundle_price' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={label}>Any (items)</label>
                    <input type="number" min="2" max="20" className={input} value={form.bundle_qty} onChange={(e) => set('bundle_qty', e.target.value)} />
                  </div>
                  <div>
                    <label className={label}>For (₹)</label>
                    <input type="number" min="1" className={input} value={form.bundle_price} onChange={(e) => set('bundle_price', e.target.value)} />
                  </div>
                </div>
              )}
              {form.offer_type === 'qty_discount' && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className={label}>Min. items</label>
                    <input type="number" min="1" max="50" className={input} value={form.min_qty} onChange={(e) => set('min_qty', e.target.value)} />
                  </div>
                  <div>
                    <label className={label}>Discount</label>
                    <select className={input} value={form.discount_type} onChange={(e) => set('discount_type', e.target.value)}>
                      <option value="percentage">% off</option>
                      <option value="flat">₹ off</option>
                    </select>
                  </div>
                  <div>
                    <label className={label}>Value</label>
                    <input type="number" min="1" className={input} value={form.discount_value} onChange={(e) => set('discount_value', e.target.value)} />
                  </div>
                </div>
              )}

              <div>
                <label className={label}>Applies to</label>
                <select className={input} value={form.applies_to} onChange={(e) => set('applies_to', e.target.value)}>
                  {Object.entries(SCOPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>

              {form.applies_to === 'category' && (
                <select className={input} value={form.category_id} onChange={(e) => set('category_id', e.target.value)}>
                  <option value="">Choose a category…</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
              {form.applies_to === 'subcategory' && (
                <select className={input} value={form.subcategory_id} onChange={(e) => set('subcategory_id', e.target.value)}>
                  <option value="">Choose a subcategory…</option>
                  {subcategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
              {form.applies_to === 'collection' && (
                <select className={input} value={form.collection} onChange={(e) => set('collection', e.target.value)}>
                  <option value="">Choose a collection…</option>
                  {collections.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              )}
              {form.applies_to === 'products' && (
                <div className="border border-[#E5E5E3] rounded-[6px]">
                  <div className="relative border-b border-[#E5E5E3]">
                    <Search className="w-4 h-4 text-[#6B6B6B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      className="w-full pl-9 pr-3 py-2 text-sm focus:outline-none rounded-t-[6px]"
                      placeholder={`Search products (${form.product_ids.length} selected)`}
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-[#F0EFEC]">
                    {filteredProducts.map((p) => {
                      const checked = form.product_ids.map(String).includes(String(p.id));
                      return (
                        <label key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-[#FAFAF9]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              set(
                                'product_ids',
                                checked ? form.product_ids.filter((id) => String(id) !== String(p.id)) : [...form.product_ids, p.id]
                              )
                            }
                          />
                          <span className="truncate">{p.name}</span>
                          <span className="ml-auto text-xs text-[#6B6B6B]">₹{p.selling_price}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className={label}>Badge text (optional)</label>
                  <input className={input} maxLength={24} value={form.badge_text} onChange={(e) => set('badge_text', e.target.value)} placeholder={preview.badge} />
                </div>
                <div>
                  <label className={label}>Card line (optional)</label>
                  <input className={input} maxLength={80} value={form.card_text} onChange={(e) => set('card_text', e.target.value)} placeholder={preview.line} />
                </div>
                <div>
                  <label className={label}>Starts</label>
                  <input type="datetime-local" className={input} value={form.starts_at} onChange={(e) => set('starts_at', e.target.value)} />
                </div>
                <div>
                  <label className={label}>Ends</label>
                  <input type="datetime-local" className={input} value={form.ends_at} onChange={(e) => set('ends_at', e.target.value)} />
                </div>
                <div>
                  <label className={label}>Priority (0–100, badge order)</label>
                  <input type="number" min="0" max="100" className={input} value={form.priority} onChange={(e) => set('priority', e.target.value)} />
                </div>
                <div className="flex flex-col justify-end gap-2 text-sm">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={form.allow_coupons} onChange={(e) => set('allow_coupons', e.target.checked)} />
                    Allow coupons with this offer
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
                    Offer is on
                  </label>
                </div>
              </div>

              <div className="rounded-[8px] border border-[#F1D9C9] bg-[#FDF5EF] p-3 text-sm space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">Preview</p>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex bg-[#B0521F] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-[4px] uppercase tracking-wider">
                    {form.badge_text || preview.badge}
                  </span>
                  <span className="font-semibold">{form.card_text || preview.line}</span>
                </div>
                {preview.example && (
                  <p className="text-xs text-[#4A4A4A]">
                    Example: {preview.example}
                    {preview.saving > 0 ? ` (saves ₹${preview.saving.toLocaleString('en-IN')})` : ' (no saving — check the numbers)'}
                  </p>
                )}
              </div>

              {formError && (
                <div className="p-3 rounded-[6px] bg-red-50 border border-red-200 text-sm text-red-700">{formError}</div>
              )}
            </div>

            <div className="flex justify-end gap-2 px-5 py-4 border-t border-[#E5E5E3]">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-[6px] border border-[#E5E5E3] text-sm cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-[6px] bg-[#141414] text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {form.id ? 'Save changes' : 'Create offer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default AdminProductOffersTab;
