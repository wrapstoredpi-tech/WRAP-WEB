import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Flame, GripVertical, Loader2, Plus, Search, X } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { fetchMostWanted, makeCutout, saveMostWanted } from '../../lib/mostWanted';
import { LINEUP_SIZE, MAX_PICKS, isSoldOut } from '../../../shared/mostWanted.js';
import { OfferBadge } from '../offers/OfferUI';

const iconButton =
  'w-8 h-8 inline-flex items-center justify-center rounded-[6px] text-[#6B6B6B] hover:text-[#141414] hover:bg-[#F4F3F0] cursor-pointer disabled:opacity-30 disabled:cursor-default';

function Price({ product }) {
  return (
    <span className="text-[13px] tabular-nums">
      <span className="font-semibold text-[#141414]">{formatINR(product.selling_price)}</span>
      {product.mrp > product.selling_price && (
        <span className="ml-1.5 text-[12px] text-[#6B6B6B] line-through">{formatINR(product.mrp)}</span>
      )}
    </span>
  );
}

export function AdminMostWantedTab({ products = [] }) {
  const [draft, setDraft] = useState(null);
  const [savedItems, setSavedItems] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState({ type: 'loading', text: '' });
  const [search, setSearch] = useState('');
  const [dragId, setDragId] = useState(null);
  const previewUrls = useRef([]);

  const load = () => {
    setStatus({ type: 'loading', text: '' });
    fetchMostWanted()
      .then((config) => {
        if (!config) throw new Error('The Most Wanted settings are missing from the database.');
        setDraft(config);
        setSavedItems(config.items);
        setDirty(false);
        setStatus({ type: 'idle', text: '' });
      })
      .catch((err) => setStatus({ type: 'load-error', text: err.message || 'Could not load the section.' }));
  };
  useEffect(load, []);
  useEffect(() => () => previewUrls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const pickedIds = useMemo(() => new Set((draft?.items || []).map((it) => it.product_id)), [draft]);
  const results = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return products.filter((p) => {
      if (p.is_combo) return false;
      const text = [p.name, p.category, p.subcategory, p.collection, p.mobile_brand, ...(p.compatible_models || [])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [products, search]);

  const change = (patch) => {
    setDraft((d) => ({ ...d, ...(typeof patch === 'function' ? patch(d) : patch) }));
    setDirty(true);
    setStatus((s) => (s.type === 'saved' || s.type === 'error' ? { type: 'idle', text: '' } : s));
  };
  const setItems = (fn) => change((d) => ({ items: fn(d.items) }));
  const patchItem = (id, photoUrl, patch) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((it) => (it.product_id === id && it.photo_url === photoUrl ? { ...it, ...patch } : it)),
    }));

  const cutOut = async (product) => {
    const photo = product.image_url;
    try {
      const blob = product.hasRealImages === false ? null : await makeCutout(photo);
      let preview = null;
      if (blob) {
        preview = URL.createObjectURL(blob);
        previewUrls.current.push(preview);
      }
      patchItem(product.id, photo, { cutting: false, tried: true, blob, preview });
    } catch (err) {
      console.warn('[AdminMostWanted] cut-out failed:', err);
      patchItem(product.id, photo, { cutting: false, tried: true, blob: null, preview: null });
    }
  };

  const addProduct = (product) => {
    if (pickedIds.has(product.id) || draft.items.length >= MAX_PICKS) return;
    setItems((items) => [...items, { product_id: product.id, photo_url: product.image_url, cutout_url: null, cutting: true }]);
    cutOut(product);
  };

  // The product got a new main photo since it was picked: make a fresh cut-out
  useEffect(() => {
    if (!draft) return;
    const outdated = draft.items.filter((it) => {
      const p = byId.get(it.product_id);
      return p && it.photo_url !== p.image_url;
    });
    if (outdated.length === 0) return;
    const ids = new Set(outdated.map((it) => it.product_id));
    setItems((items) =>
      items.map((it) =>
        ids.has(it.product_id)
          ? { product_id: it.product_id, photo_url: byId.get(it.product_id).image_url, cutout_url: null, cutting: true }
          : it
      )
    );
    outdated.forEach((it) => cutOut(byId.get(it.product_id)));
  }, [draft?.items, byId]);

  const toggleFramed = (id) =>
    setItems((items) => items.map((it) => (it.product_id === id ? { ...it, framed: !it.framed } : it)));

  // A photo that was saved as framed can be cut out again later
  const retryCutOut = (product) => {
    setItems((items) => items.map((it) => (it.product_id === product.id ? { ...it, cutting: true } : it)));
    cutOut(product);
  };

  const move = (id, targetIndex) =>
    setItems((items) => {
      const from = items.findIndex((it) => it.product_id === id);
      if (from < 0 || targetIndex < 0 || targetIndex >= items.length || from === targetIndex) return items;
      const next = [...items];
      const [item] = next.splice(from, 1);
      next.splice(targetIndex, 0, item);
      return next;
    });

  const cutting = Boolean(draft?.items.some((it) => it.cutting));
  const saving = status.type === 'saving';

  const save = async () => {
    if (!draft.title.trim()) {
      setStatus({ type: 'error', text: 'Give the section a name first.' });
      return;
    }
    setStatus({ type: 'saving', text: '' });
    try {
      const items = draft.items.map((it) => (it.framed ? { ...it, blob: null, cutout_url: null } : it));
      const config = await saveMostWanted({ ...draft, items }, savedItems);
      setDraft(config);
      setSavedItems(config.items);
      setDirty(false);
      setStatus({ type: 'saved', text: 'Saved. The home page is updated.' });
    } catch (err) {
      console.error('[AdminMostWanted] save failed:', err);
      setStatus({ type: 'error', text: `Not saved: ${err.message || 'database error'}` });
    }
  };

  if (!draft) {
    return status.type === 'load-error' ? (
      <div className="bg-white border border-[#E5E5E3] rounded-[8px] p-8 text-center">
        <p className="text-[14px] text-[#141414]">{status.text}</p>
        <button type="button" onClick={load} className="mt-4 px-4 h-10 rounded-[6px] bg-[#141414] text-white text-[13px] font-medium cursor-pointer">
          Try again
        </button>
      </div>
    ) : (
      <p className="py-16 text-center text-[14px] text-[#6B6B6B]">Loading Most Wanted…</p>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold text-[#141414] tracking-tight flex items-center gap-2">
            <Flame className="w-5 h-5" /> Most Wanted
          </h1>
          <p className="text-[13px] text-[#6B6B6B] mt-0.5">
            The line-up on the home page, between Shop by phone and Shop by category.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span role="status" className={`empty:hidden text-[13px] font-medium ${status.type === 'error' ? 'text-red-700' : status.type === 'saved' ? 'text-emerald-700' : 'text-[#6B6B6B]'}`}>
            {status.text || (cutting ? 'Preparing photos…' : dirty && !saving ? 'Unsaved changes' : '')}
          </span>
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving || cutting}
            className="inline-flex items-center gap-2 px-5 h-10 rounded-[6px] bg-[#141414] hover:bg-black text-white text-[14px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>

      <div className="bg-white border border-[#E5E5E3] rounded-[8px] p-5 grid sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] gap-5 items-end">
        <label className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Section name</span>
          <input
            type="text"
            maxLength={40}
            value={draft.title}
            onChange={(e) => change({ title: e.target.value })}
            className="w-full h-10 px-3 text-[14px] border border-[#E5E5E3] rounded-[6px] focus:outline-none focus:border-[#141414]"
          />
        </label>
        <label className="block">
          <span className="block text-[12px] font-semibold text-[#141414] mb-1.5">Line under the name (optional)</span>
          <input
            type="text"
            maxLength={80}
            value={draft.tagline}
            onChange={(e) => change({ tagline: e.target.value })}
            className="w-full h-10 px-3 text-[14px] border border-[#E5E5E3] rounded-[6px] focus:outline-none focus:border-[#141414]"
          />
        </label>
        <div className="flex items-center gap-3 min-h-10">
          <button
            type="button"
            role="switch"
            aria-checked={draft.isEnabled}
            aria-label="Show on home page"
            onClick={() => change({ isEnabled: !draft.isEnabled })}
            className={`w-11 h-6 rounded-full p-0.5 flex shrink-0 cursor-pointer transition-colors ${draft.isEnabled ? 'bg-emerald-600 justify-end' : 'bg-[#CFCDC8] justify-start'}`}
          >
            <span className="w-5 h-5 rounded-full bg-white" />
          </button>
          <span>
            <span className="block text-[13px] font-semibold text-[#141414]">Show on home page</span>
            <span className="block text-[12px] text-[#6B6B6B]">Hides by itself when no products are picked</span>
          </span>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <div className="bg-white border border-[#E5E5E3] rounded-[8px] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E5E3]">
            <h2 className="text-[16px] font-semibold text-[#141414]">Picked products ({draft.items.length})</h2>
            <p className="text-[12px] text-[#6B6B6B] mt-0.5">
              Drag to reorder. The first {LINEUP_SIZE} stand in the line-up, the rest show under View all.
            </p>
          </div>
          {draft.items.length === 0 && (
            <p className="px-5 py-10 text-center text-[13px] text-[#6B6B6B]">
              No products picked, so the section is hidden on the home page.
            </p>
          )}
          <ul>
            {draft.items.map((it, i) => {
              const p = byId.get(it.product_id);
              const cut = it.framed ? null : it.preview || it.cutout_url;
              return (
                <React.Fragment key={it.product_id}>
                  {i === LINEUP_SIZE && (
                    <li className="px-5 py-2 bg-[#FAFAF9] border-b border-[#E5E5E3] text-[12px] font-medium text-[#6B6B6B]">Only under View all</li>
                  )}
                  <li
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', it.product_id);
                      setDragId(it.product_id);
                    }}
                    onDragEnter={() => dragId && dragId !== it.product_id && move(dragId, i)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => e.preventDefault()}
                    onDragEnd={() => setDragId(null)}
                    className={`flex items-center gap-2.5 px-3 sm:px-4 py-2.5 border-b border-[#EFEFED] last:border-0 ${dragId === it.product_id ? 'opacity-40' : ''}`}
                  >
                    <GripVertical className="hidden sm:block w-4 h-4 text-[#9E9E9C] shrink-0 cursor-grab" />
                    <span className="w-4 text-[12px] text-[#6B6B6B] tabular-nums shrink-0">{i + 1}</span>
                    <span className="w-12 h-14 rounded-[4px] bg-[#CFCCC6] flex items-center justify-center overflow-hidden shrink-0">
                      {it.cutting ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#55524D]" />
                      ) : (
                        p && <img src={cut || p.image_url} alt="" className={cut ? 'h-[50px] w-auto object-contain' : 'w-9 h-11 object-cover border-2 border-white'} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium text-[#141414] truncate">{p ? p.name : 'Hidden or deleted product'}</span>
                        {p && (isSoldOut(p) ? <span className="text-[11px] font-semibold text-red-700 shrink-0">Sold out</span> : <OfferBadge product={p} />)}
                      </div>
                      {p ? <Price product={p} /> : <span className="text-[12px] text-[#6B6B6B]">Not shown to customers</span>}
                      {p && !it.cutting && i < LINEUP_SIZE && (
                        <div className="text-[12px] text-[#6B6B6B]">
                          {it.preview || it.cutout_url || it.framed ? (
                            <button type="button" onClick={() => toggleFramed(it.product_id)} className="underline underline-offset-2 hover:text-[#141414] cursor-pointer">
                              {it.framed ? 'Use the cut-out' : 'Show as a framed photo'}
                            </button>
                          ) : !it.tried ? (
                            <button type="button" onClick={() => retryCutOut(p)} className="underline underline-offset-2 hover:text-[#141414] cursor-pointer">
                              Framed photo. Try a cut-out
                            </button>
                          ) : (
                            <span className="text-[#9A4518]">Background isn't plain, so it shows as a framed photo</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center shrink-0">
                      <button type="button" className={iconButton} disabled={i === 0} onClick={() => move(it.product_id, i - 1)} aria-label={`Move ${p?.name || 'product'} up`}>
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button type="button" className={iconButton} disabled={i === draft.items.length - 1} onClick={() => move(it.product_id, i + 1)} aria-label={`Move ${p?.name || 'product'} down`}>
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button type="button" className={iconButton} onClick={() => setItems((items) => items.filter((x) => x.product_id !== it.product_id))} aria-label={`Remove ${p?.name || 'product'}`}>
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
        </div>

        <div className="bg-white border border-[#E5E5E3] rounded-[8px] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5E5E3] space-y-3">
            <h2 className="text-[16px] font-semibold text-[#141414]">Add products</h2>
            <div className="relative">
              <Search className="w-4 h-4 text-[#6B6B6B] absolute left-3 top-3 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, category or phone model"
                aria-label="Search products to add"
                className="w-full h-10 pl-9 pr-3 text-[14px] border border-[#E5E5E3] rounded-[6px] focus:outline-none focus:border-[#141414]"
              />
            </div>
            {draft.items.length >= MAX_PICKS && (
              <p className="text-[12px] text-[#9A4518]">You've picked the maximum of {MAX_PICKS} products. Remove one to add another.</p>
            )}
          </div>
          <ul className="max-h-[620px] overflow-y-auto">
            {results.length === 0 && <li className="px-5 py-10 text-center text-[13px] text-[#6B6B6B]">No products match your search.</li>}
            {results.map((p) => {
              const picked = pickedIds.has(p.id);
              return (
                <li key={p.id} className="flex items-center gap-3 px-5 py-2.5 border-b border-[#EFEFED] last:border-0">
                  <img src={p.image_url} alt="" loading="lazy" className="w-11 h-12 rounded-[4px] object-cover border border-[#E5E5E3] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium text-[#141414] truncate" title={p.name}>{p.name}</div>
                    <Price product={p} />
                    <span className={`ml-2 text-[12px] ${isSoldOut(p) ? 'text-red-700' : 'text-[#6B6B6B]'}`}>
                      {isSoldOut(p) ? 'Sold out' : `${p.available_stock} in stock`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => addProduct(p)}
                    disabled={picked || draft.items.length >= MAX_PICKS}
                    aria-label={picked ? `${p.name} is added` : `Add ${p.name}`}
                    className={`inline-flex items-center gap-1 h-9 px-3 rounded-[6px] text-[12px] font-semibold shrink-0 ${
                      picked ? 'bg-[#F4F3F0] text-[#6B6B6B]' : 'border border-[#141414] text-[#141414] hover:bg-[#141414] hover:text-white cursor-pointer disabled:opacity-40'
                    }`}
                  >
                    {picked ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    {picked ? 'Added' : 'Add'}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}

export default AdminMostWantedTab;
