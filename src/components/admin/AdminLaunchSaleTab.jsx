import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Gift, Loader2, ExternalLink } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { fetchLaunchSaleSettings, saveLaunchSaleSettings } from '../../lib/launchSale';
import { formatINR } from '../../lib/currency';
import { isOfferLive } from '../../../shared/offerEngine.js';
import {
  SALE_DEFAULTS,
  SALE_PATH,
  availableStock,
  buildSaleCards,
  isPhoneCase,
  isSaleProductShown,
  realModels,
  saleOfferPayload,
  validateSaleForm,
} from '../../../shared/launchSale.js';

const API = '/api/admin/coupons?kind=offers';

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error('Admin session expired. Please sign in again.');
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
}

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const toIso = (local) => (local ? new Date(local).toISOString() : null);

const suggestLimit = (price) => Math.max(1, Math.round((Number(price) || 0) * 0.7));

function statusOf(offer) {
  if (!offer) return { label: 'Not saved yet', cls: 'bg-[#F4F3F0] text-[#6B6B6B]' };
  if (!offer.is_active) return { label: 'Off', cls: 'bg-[#F4F3F0] text-[#6B6B6B]' };
  if (isOfferLive(offer)) return { label: 'Live', cls: 'bg-emerald-50 text-emerald-700' };
  if (offer.starts_at && new Date(offer.starts_at).getTime() > Date.now()) return { label: 'Scheduled', cls: 'bg-sky-50 text-sky-700' };
  return { label: 'Ended', cls: 'bg-amber-50 text-amber-700' };
}

const input = 'w-full h-10 px-3 text-[14px] border border-[#E5E5E3] rounded-[6px] bg-white focus:outline-none focus:border-[#141414]';
const small = 'h-10 px-3 rounded-[6px] border border-[#E5E5E3] bg-white text-[13px] font-medium hover:border-[#141414] cursor-pointer';

export function AdminLaunchSaleTab({ products = [] }) {
  const [form, setForm] = useState(null);
  const [offer, setOffer] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ type: '', text: '' });
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');

  const pickable = useMemo(() => products.filter(isSaleProductShown), [products]);
  const defaultPicks = (price) =>
    pickable.filter((p) => availableStock(p) > 0 && Number(p.selling_price) <= suggestLimit(price)).map((p) => String(p.id));

  const load = async () => {
    setLoadError('');
    setForm(null);
    try {
      const settings = await fetchLaunchSaleSettings();
      if (!settings) throw new Error('The sale settings table is not set up in the database yet (migration pending).');
      let linked = null;
      if (settings.offer_id) {
        const res = await fetch(API, { headers: await authHeaders() });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Could not load offers.');
        linked = (data.offers || []).find((o) => o.id === settings.offer_id) || null;
      }
      setOffer(linked);
      setForm({
        title: settings.title || SALE_DEFAULTS.title,
        searchWord: settings.search_word || SALE_DEFAULTS.searchWord,
        qty: linked?.bundle_qty ?? SALE_DEFAULTS.qty,
        price: linked?.bundle_price ?? SALE_DEFAULTS.price,
        startsAt: toLocalInput(linked?.starts_at),
        endsAt: toLocalInput(linked?.ends_at),
        isEnabled: linked ? linked.is_active === true : false,
        productIds: linked ? (linked.product_ids || []).map(String) : null, // null = suggest once products load
      });
    } catch (err) {
      const msg = err?.message || String(err);
      setLoadError(/storefront_launch_sale|schema cache|does not exist/i.test(msg) ? 'The sale settings table is not set up in the database yet (migration pending).' : msg);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // First visit: tick the suggestion once the catalogue is here
  useEffect(() => {
    if (form && form.productIds === null && pickable.length > 0) {
      setForm((f) => ({ ...f, productIds: defaultPicks(f.price) }));
    }
  }, [form, pickable]);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setStatus({ type: '', text: '' });
  };

  const picked = useMemo(() => new Set(form?.productIds || []), [form]);
  const offerPrice = Number(form?.price) || 0;
  const qty = Number(form?.qty) || 0;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pickable
      .filter((p) => {
        if (view === 'cases' && !isPhoneCase(p)) return false;
        if (view === 'accessories' && isPhoneCase(p)) return false;
        if (view === 'ticked' && !picked.has(String(p.id))) return false;
        if (view === 'flagged' && !(Number(p.selling_price) >= offerPrice)) return false;
        if (!q) return true;
        return `${p.name} ${p.category || ''} ${realModels(p).join(' ')}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (availableStock(b) > 0) - (availableStock(a) > 0) || String(a.name).localeCompare(String(b.name)));
  }, [pickable, query, view, picked, offerPrice]);

  const kpis = useMemo(() => {
    if (!form) return null;
    const ids = form.productIds || [];
    const chosen = pickable.filter((p) => picked.has(String(p.id)));
    const cards = buildSaleCards(pickable, ids).filter((c) => !c.soldOut).length;
    const top = chosen
      .filter((p) => availableStock(p) > 0)
      .flatMap((p) => Array(Math.min(availableStock(p), qty)).fill(Number(p.selling_price) || 0))
      .sort((a, b) => b - a)
      .slice(0, qty);
    const maxSave = top.length === qty ? Math.max(0, top.reduce((s, v) => s + v, 0) - offerPrice) : 0;
    const flagged = chosen.filter((p) => Number(p.selling_price) >= offerPrice).length;
    return { ticked: ids.length, cards, maxSave, flagged };
  }, [form, pickable, picked, qty, offerPrice]);

  const toggle = (id) => {
    const key = String(id);
    set('productIds', picked.has(key) ? form.productIds.filter((x) => x !== key) : [...(form.productIds || []), key]);
  };
  const tickShown = (on) => {
    const shownIds = rows.map((p) => String(p.id));
    const next = on ? [...new Set([...(form.productIds || []), ...shownIds])] : (form.productIds || []).filter((x) => !shownIds.includes(x));
    set('productIds', next);
  };

  const save = async () => {
    const errs = validateSaleForm(form);
    setErrors(errs);
    if (Object.keys(errs).length) {
      setStatus({ type: 'error', text: 'Fix the highlighted fields.' });
      return;
    }
    setSaving(true);
    setStatus({ type: '', text: 'Saving…' });
    try {
      const payload = saleOfferPayload({ ...form, startsAt: toIso(form.startsAt), endsAt: toIso(form.endsAt) });
      const res = await fetch(API, {
        method: offer ? 'PATCH' : 'POST',
        headers: await authHeaders(),
        body: JSON.stringify(offer ? { ...payload, id: offer.id } : payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save the offer.');
      await saveLaunchSaleSettings({ title: form.title, searchWord: form.searchWord, offerId: data.offer.id });
      setOffer(data.offer);
      const st = statusOf(data.offer).label;
      setStatus({ type: 'saved', text: st === 'Live' ? 'Saved. The sale is live.' : `Saved. Status: ${st}.` });
    } catch (err) {
      setStatus({ type: 'error', text: err.message || 'Could not save.' });
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] p-8 text-center">
        <p className="text-[14px] text-[#141414]">{loadError}</p>
        <button type="button" onClick={load} className="mt-4 px-4 h-10 rounded-[6px] bg-[#141414] text-white text-[13px] font-medium cursor-pointer">
          Try again
        </button>
      </div>
    );
  }
  if (!form) return <p className="py-16 text-center text-[14px] text-[#6B6B6B]">Loading launch sale…</p>;

  const st = statusOf(offer);
  const errCls = (k) => (errors[k] ? ' border-red-400' : '');
  const limit = suggestLimit(offerPrice);

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold text-[#141414] tracking-tight flex items-center gap-2">
            <Gift className="w-5 h-5" /> Launch sale
            <span className={`ml-1 text-[12px] font-semibold px-2 py-0.5 rounded-[4px] ${st.cls}`}>{st.label}</span>
          </h1>
          <p className="text-[13px] text-[#6B6B6B] mt-0.5">
            The hidden page customers open by typing the search word. Checkout charges the set price on these products anywhere on the site.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span role="status" className={`empty:hidden text-[13px] font-medium ${status.type === 'error' ? 'text-red-700' : status.type === 'saved' ? 'text-emerald-700' : 'text-[#6B6B6B]'}`}>
            {status.text}
          </span>
          {offer && isOfferLive(offer) && (
            <Link to={SALE_PATH} target="_blank" className={`${small} inline-flex items-center gap-1.5`}>
              Open page <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          )}
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 h-10 rounded-[6px] bg-[#141414] hover:bg-black text-white text-[14px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save
          </button>
        </div>
      </div>

      <section className="bg-white border border-[#E5E5E3] rounded-[8px] p-5 grid grid-cols-2 lg:grid-cols-6 gap-4 items-start">
        <label className="block col-span-2 lg:col-span-1">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Sale name</span>
          <input className={input + errCls('title')} maxLength={60} value={form.title} onChange={(e) => set('title', e.target.value)} />
          {errors.title && <span className="block text-[12px] text-red-700 mt-1">{errors.title}</span>}
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Search word</span>
          <input className={input + errCls('searchWord')} maxLength={20} value={form.searchWord} onChange={(e) => set('searchWord', e.target.value)} />
          {errors.searchWord && <span className="block text-[12px] text-red-700 mt-1">{errors.searchWord}</span>}
        </label>
        <div className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Offer</span>
          <div className="flex items-center gap-1.5 text-[14px] font-semibold whitespace-nowrap">
            Any
            <input type="number" min={2} max={10} inputMode="numeric" aria-label="How many products" className={`${input} !w-16${errCls('qty')}`} value={form.qty} onChange={(e) => set('qty', e.target.value)} />
            for ₹
            <input type="number" min={1} inputMode="numeric" aria-label="Price for the set" className={`${input} !w-24${errCls('price')}`} value={form.price} onChange={(e) => set('price', e.target.value)} />
          </div>
          {(errors.qty || errors.price) && <span className="block text-[12px] text-red-700 mt-1">{errors.qty || errors.price}</span>}
        </div>
        <label className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Starts</span>
          <input type="datetime-local" className={input + errCls('startsAt')} value={form.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
          {errors.startsAt && <span className="block text-[12px] text-red-700 mt-1">{errors.startsAt}</span>}
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Ends</span>
          <input type="datetime-local" className={input + errCls('endsAt')} value={form.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
          {errors.endsAt && <span className="block text-[12px] text-red-700 mt-1">{errors.endsAt}</span>}
        </label>
        <div className="flex items-center gap-3 col-span-2 lg:col-span-1 lg:pt-6">
          <button
            type="button"
            role="switch"
            aria-checked={form.isEnabled}
            aria-label="Sale is on"
            onClick={() => set('isEnabled', !form.isEnabled)}
            className={`w-11 h-6 rounded-full p-0.5 flex shrink-0 cursor-pointer transition-colors ${form.isEnabled ? 'bg-emerald-600 justify-end' : 'bg-[#CFCDC8] justify-start'}`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow" />
          </button>
          <span className="text-[13px] leading-snug">
            <b className="font-semibold">Sale is on</b>
            <span className="block text-[12px] text-[#6B6B6B]">Off hides the page; the word gives normal results</span>
          </span>
        </div>
      </section>

      {kpis && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { v: kpis.ticked, t: 'Products ticked' },
            { v: kpis.cards, t: 'Cards on the page (one per phone a case fits)' },
            { v: formatINR(kpis.maxSave), t: `Most a shopper saves on one set of ${qty || '?'}` },
            { v: kpis.flagged, t: `Ticked products that cost ₹${offerPrice || '?'} or more alone`, warn: kpis.flagged > 0 },
          ].map((k) => (
            <div key={k.t} className={`rounded-[8px] border p-4 ${k.warn ? 'border-[#f0b37e] bg-[#fff7ed]' : 'border-[#E5E5E3] bg-white'}`}>
              <b className={`block text-[26px] font-semibold tabular-nums leading-tight ${k.warn ? 'text-[#9a4518]' : 'text-[#141414]'}`}>{k.v}</b>
              <p className="text-[12px] text-[#6B6B6B]">{k.t}</p>
            </div>
          ))}
        </section>
      )}

      <section className="bg-white border border-[#E5E5E3] rounded-[8px]">
        <div className="flex flex-wrap justify-between gap-3 p-4 sm:px-5 border-b border-[#E5E5E3]">
          <div>
            <h2 className="text-[16px] font-semibold text-[#141414]">Products in the sale</h2>
            <p className={`text-[13px] ${errors.productIds ? 'text-red-700' : 'text-[#6B6B6B]'}`}>
              {errors.productIds || 'Tick what customers may pick. Sold-out products stay ticked but show as sold out.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <button type="button" className={small} onClick={() => set('productIds', defaultPicks(offerPrice))}>
              Suggest: ₹{limit} and under
            </button>
            <button type="button" className={small} onClick={() => set('productIds', pickable.filter(isPhoneCase).map((p) => String(p.id)))}>
              All cases
            </button>
            <button type="button" className={small} onClick={() => set('productIds', [])}>
              Clear all
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center p-3 sm:px-5 border-b border-[#E5E5E3]">
          <input type="search" placeholder="Search name or phone" aria-label="Search products" className={`${input} !w-[240px] max-w-full`} value={query} onChange={(e) => setQuery(e.target.value)} />
          {[
            ['all', 'All'],
            ['cases', 'Cases'],
            ['accessories', 'Accessories'],
            ['ticked', 'Ticked'],
            ['flagged', 'Check price'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className={`${small} ${view === id ? '!bg-[#141414] !text-white !border-[#141414]' : ''}`}
            >
              {label}
            </button>
          ))}
          <button type="button" className={small} onClick={() => tickShown(true)}>Tick all shown</button>
          <button type="button" className={small} onClick={() => tickShown(false)}>Untick all shown</button>
        </div>
        <div className="max-h-[620px] overflow-auto">
          <table className="w-full text-[13px] border-collapse">
            <thead>
              <tr className="text-left">
                {['', 'Product', 'Fits', 'Price', 'Stock', 'Check'].map((h, i) => (
                  <th key={i} className={`sticky top-0 z-[1] bg-[#FAFAF9] font-semibold px-3 py-2.5 border-b border-[#E5E5E3] ${i === 2 || i === 4 ? 'hidden sm:table-cell' : ''}`}>
                    {i === 0 ? <span className="sr-only">In sale</span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const stock = availableStock(p);
                const price = Number(p.selling_price) || 0;
                const on = picked.has(String(p.id));
                const models = realModels(p);
                const flag =
                  stock <= 0
                    ? { t: 'Sold out, shown as sold out', c: 'text-[#6B6B6B]' }
                    : price >= offerPrice
                      ? { t: `Costs ${formatINR(price)} alone, so ${Math.max(0, qty - 1)} more come free`, c: 'text-red-700' }
                      : { t: 'OK', c: 'text-emerald-700' };
                return (
                  <tr key={p.id} className={`border-b border-[#EFEFED] ${stock <= 0 ? 'text-[#9E9E9C]' : ''}`}>
                    <td className="px-3 py-2 w-[52px]">
                      <input type="checkbox" className="w-5 h-5 accent-[#141414] cursor-pointer block" checked={on} onChange={() => toggle(p.id)} aria-label={`Include ${p.name}`} />
                    </td>
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-2.5 font-medium text-[#141414]">
                        <img src={p.image_url || '/placeholder.png'} alt="" className={`w-10 h-10 rounded-[4px] object-cover shrink-0 ${stock <= 0 ? 'opacity-50' : ''}`} loading="lazy" />
                        <span className="min-w-0">
                          {p.name}
                          <small className="block text-[#6B6B6B] font-normal">{p.category || ''}</small>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2 hidden sm:table-cell">{models.length === 0 ? 'Any' : models.length === 1 ? models[0] : `${models.length} phones`}</td>
                    <td className="px-3 py-2 tabular-nums">{formatINR(price)}</td>
                    <td className="px-3 py-2 tabular-nums hidden sm:table-cell">{stock}</td>
                    <td className={`px-3 py-2 font-semibold ${flag.c}`}>{flag.t}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-[#6B6B6B]">No products match.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-[12px] text-[#6B6B6B]">
        Buying prices are empty for every product, so this page can&apos;t warn when a set would sell at a loss. Coupons can&apos;t be added on top of the sale price.
      </p>
    </div>
  );
}

export default AdminLaunchSaleTab;
