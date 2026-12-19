import React, { useState, useMemo, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, X, ChevronDown, ChevronUp, ArrowRight } from 'lucide-react';
import { useProductsContext } from '../context/ProductsContext';
import { usePhoneContext } from '../context/PhoneContext';
import {
  getLiveModelsWithCases,
  hasLiveCasesForBrand,
  getModelCaseDesigns,
  modelToSlug,
  DEFAULT_APPLE_MODELS,
  DEFAULT_SAMSUNG_MODELS,
  sortModels,
} from '../lib/models';
import { setPageMeta } from '../lib/seo';
import { getPhoneImage } from '../config/shopByPhoneData';

export function CasesPickerPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { products = [] } = useProductsContext();
  const { savedPhone, selectPhone } = usePhoneContext();

  const brandParam = searchParams.get('brand');
  const isChangeRequested = searchParams.get('change') === 'true';

  useEffect(() => {
    setPageMeta({
      title: 'Find your phone | WrapStore',
      description: 'Find cases and protection designed for your phone.',
    });
  }, []);

  // Check which brands have live cases
  const hasAppleCases = useMemo(() => hasLiveCasesForBrand(products, 'Apple') || true, [products]);
  const hasSamsungCases = useMemo(() => hasLiveCasesForBrand(products, 'Samsung'), [products]);

  // Brand list: Apple always, Samsung only when it has cases
  const liveBrands = useMemo(() => {
    const list = [];
    if (hasAppleCases) list.push({ name: 'Apple', label: 'Apple' });
    if (hasSamsungCases) list.push({ name: 'Samsung', label: 'Samsung' });
    return list;
  }, [hasAppleCases, hasSamsungCases]);

  // Step 1 "Brand" / Step 2 "Model" state
  const [selectedBrand, setSelectedBrand] = useState(() => {
    if (brandParam) {
      const lower = brandParam.toLowerCase();
      if (lower === 'samsung' && hasSamsungCases) return 'Samsung';
      return 'Apple';
    }
    // If a saved phone exists and change is not requested, preselect step 2
    if (savedPhone?.brand && !isChangeRequested) {
      return savedPhone.brand;
    }
    // On desktop, default to the first available brand (Apple)
    return 'Apple';
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [showOtherModels, setShowOtherModels] = useState(false);

  // Sync with brand URL parameter
  useEffect(() => {
    if (brandParam) {
      const lower = brandParam.toLowerCase();
      setSelectedBrand(lower === 'samsung' && hasSamsungCases ? 'Samsung' : 'Apple');
    }
  }, [brandParam, hasSamsungCases]);

  // Active brand: fallback to 'Apple' if none selected
  const activeBrand = selectedBrand || (liveBrands[0]?.name ?? 'Apple');

  // Models with cases available (newest first, each with N designs)
  const availableModelsWithDesigns = useMemo(() => {
    const models = getLiveModelsWithCases(products, activeBrand);
    return models.map((m) => {
      const { designsCount, slug } = getModelCaseDesigns(products, m, activeBrand);
      return {
        model: m,
        designsCount,
        slug,
        hasCases: true,
      };
    });
  }, [products, activeBrand]);

  // Other models (from brand default models that currently have 0 cases)
  const otherModels = useMemo(() => {
    const defaults = activeBrand === 'Samsung' ? DEFAULT_SAMSUNG_MODELS : DEFAULT_APPLE_MODELS;
    const availableSet = new Set(availableModelsWithDesigns.map((item) => item.model.toLowerCase()));
    const remaining = defaults.filter((m) => !availableSet.has(m.toLowerCase()));
    return sortModels(remaining).map((m) => ({
      model: m,
      designsCount: 0,
      slug: modelToSlug(m),
      hasCases: false,
    }));
  }, [activeBrand, availableModelsWithDesigns]);

  // Filtered lists based on search query
  const filteredAvailable = useMemo(() => {
    if (!searchQuery.trim()) return availableModelsWithDesigns;
    const q = searchQuery.toLowerCase().trim();
    return availableModelsWithDesigns.filter((item) => item.model.toLowerCase().includes(q));
  }, [availableModelsWithDesigns, searchQuery]);

  const filteredOther = useMemo(() => {
    if (!searchQuery.trim()) return otherModels;
    const q = searchQuery.toLowerCase().trim();
    return otherModels.filter((item) => item.model.toLowerCase().includes(q));
  }, [otherModels, searchQuery]);

  // Handle brand selection
  const handleSelectBrand = (brand) => {
    setSelectedBrand(brand);
    setSearchParams({ brand });
    setSearchQuery('');
    setShowOtherModels(false);
    setActiveGroup('all');
  };

  // Select a model -> save wrapstore_phone and navigate to /cases/<brand>/<model-slug>
  const handleSelectModel = (modelName) => {
    const brand = activeBrand;
    selectPhone(brand, modelName);
    navigate(`/cases/${brand.toLowerCase()}/${modelToSlug(modelName)}`);
  };

  // Has saved phone for current view
  const hasSavedPhone = Boolean(savedPhone?.model) && savedPhone.brand === activeBrand;

  // Generation filter chip ('all' or a group key)
  const [activeGroup, setActiveGroup] = useState('all');

  // Group models: iPhone by generation, Samsung by series
  const groups = useMemo(() => {
    const map = new Map();
    for (const item of filteredAvailable) {
      const g = getModelGroup(item.model, activeBrand);
      if (!map.has(g.key)) map.set(g.key, { ...g, items: [] });
      map.get(g.key).items.push(item);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [filteredAvailable, activeBrand]);

  const chipGroups = useMemo(() => {
    const map = new Map();
    for (const item of availableModelsWithDesigns) {
      const g = getModelGroup(item.model, activeBrand);
      if (!map.has(g.key)) map.set(g.key, g);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [availableModelsWithDesigns, activeBrand]);

  const groupKey = chipGroups.some((g) => g.key === activeGroup) ? activeGroup : 'all';
  const visibleGroups = groupKey === 'all' ? groups : groups.filter((g) => g.key === groupKey);
  const brandIndex = Math.max(0, liveBrands.findIndex((b) => b.name === activeBrand));

  return (
    <div className="min-h-[calc(100vh-140px)] bg-[#FAFAF8] text-[#141414] pb-12">
      <style>{PICKER_CSS}</style>
      <div className="w-full max-w-[1160px] mx-auto px-5 md:px-8">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-[13.5px] text-[#77736C] pt-5" aria-label="Breadcrumb">
          <Link to="/" className="hover:text-[#141414] transition-colors">WrapStore</Link>
          <span>/</span>
          <span>Cases</span>
          <span>/</span>
          <span className="text-[#141414] font-medium">{activeBrand}</span>
        </nav>

        {/* Hero + saved phone */}
        <div className="lg:grid lg:grid-cols-[1.25fr_1fr] lg:gap-10 lg:items-end">
          <div className="pt-7">
            <h1 className="type-display type-page text-[34px] sm:text-[46px] lg:text-[54px] leading-[1.03] font-semibold tracking-[-0.03em] max-w-[12em]">
              Hi <span className="wsp-wave" aria-hidden="true">👋</span> which phone are you{' '}
              <span className="text-[#FF7A45]">carrying</span>?
            </h1>
            <p className="text-[16px] sm:text-[16.5px] text-[#77736C] mt-3.5">
              Tap your model and we&apos;ll only show cases that fit.
            </p>

            {liveBrands.length > 1 && (
              <div role="tablist" aria-label="Phone brand" className="relative inline-flex mt-5 p-1 rounded-full bg-[#F1EFEB]">
                <span
                  aria-hidden="true"
                  className="wsp-pill absolute top-1 left-1 h-10 rounded-full bg-white"
                  style={{ width: `calc(${100 / liveBrands.length}% - 4px)`, transform: `translateX(${brandIndex * 100}%)` }}
                />
                {liveBrands.map((brand) => (
                  <button
                    key={brand.name}
                    type="button"
                    role="tab"
                    aria-selected={activeBrand === brand.name}
                    onClick={() => handleSelectBrand(brand.name)}
                    className={`relative z-[1] h-10 px-6 rounded-full text-[14.5px] font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                      activeBrand === brand.name ? 'text-[#141414]' : 'text-[#77736C] hover:text-[#141414]'
                    }`}
                  >
                    {brand.label}
                    {activeBrand === brand.name && (
                      <span className="text-[12px] text-[#77736C]">{availableModelsWithDesigns.length}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {hasSavedPhone && (
            <div className="mt-6 lg:mt-0 flex items-center gap-4 bg-white border border-[#ECEAE6] rounded-[22px] p-3.5 sm:p-4">
              <div className="w-16 h-[76px] shrink-0 rounded-2xl bg-[#FFF1EA] grid place-items-center overflow-hidden">
                <img
                  src={getPhoneImage(savedPhone.model, activeBrand)}
                  alt=""
                  className="wsp-bob h-[66px] w-auto object-contain mix-blend-multiply"
                />
              </div>
              <div className="flex-1 min-w-0">
                <span className="text-[12.5px] text-[#77736C]">Welcome back</span>
                <p className="text-[17px] sm:text-[18px] font-semibold leading-tight tracking-[-0.01em]">
                  Still on {savedPhone.model}?
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleSelectModel(savedPhone.model)}
                className="group shrink-0 h-[42px] px-4 sm:px-5 rounded-full bg-[#141414] text-white text-[14px] font-medium flex items-center gap-1.5 cursor-pointer"
              >
                My cases
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
          )}
        </div>

        {/* Search */}
        <div className="relative mt-6 mb-4">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-[#141414] pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={activeBrand === 'Samsung' ? 'Type your model, like S24' : 'Type your model, like 16 Pro'}
            aria-label="Search your model"
            className="w-full h-[54px] pl-12 pr-28 text-[16px] bg-white border border-[#ECEAE6] rounded-2xl outline-none transition-shadow focus:border-[#CFCAC2] focus:shadow-[0_0_0_4px_#F1EFEB] placeholder-[#9A968F]"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#77736C] hover:text-[#141414] rounded-full cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[12.5px] font-medium text-[#77736C] pointer-events-none">
              {availableModelsWithDesigns.length} models
            </span>
          )}
        </div>

        {/* Generation / series chips */}
        {chipGroups.length > 1 && (
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {[{ key: 'all', label: 'All' }, ...chipGroups].map((g) => {
              const on = groupKey === g.key;
              return (
                <button
                  key={g.key}
                  type="button"
                  onClick={() => setActiveGroup(g.key)}
                  aria-pressed={on}
                  className={`wsp-chip shrink-0 h-[38px] ${g.key === 'all' ? 'px-3.5' : 'pl-2.5 pr-3.5'} rounded-full border text-[14px] font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                    on ? 'bg-[#141414] text-white border-[#141414]' : 'bg-white text-[#3D3A35] border-[#ECEAE6] hover:border-[#CFCAC2]'
                  }`}
                >
                  {g.dot && <i className="w-2.5 h-2.5 rounded-full" style={{ background: g.dot }} />}
                  {g.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Model groups */}
        {visibleGroups.length > 0 ? (
          visibleGroups.map((g) => (
            <section key={g.key} aria-label={g.label}>
              <div className="flex items-baseline gap-2.5 mt-8 mb-3">
                <h2 className="type-display type-sub text-[21px] font-semibold tracking-[-0.02em]">{g.label}</h2>
                <span className="text-[13.5px] text-[#77736C]">
                  {g.items.length} {g.items.length === 1 ? 'model' : 'models'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-3.5">
                {g.items.map((item) => {
                  const isCurrent = savedPhone?.model === item.model;
                  const isNew = g.order <= 0 && activeBrand === 'Apple';
                  return (
                    <button
                      key={item.model}
                      type="button"
                      onClick={() => handleSelectModel(item.model)}
                      className={`wsp-tile group relative text-left rounded-[22px] bg-white overflow-hidden cursor-pointer ${
                        isCurrent ? 'shadow-[0_0_0_1.5px_#141414]' : 'shadow-[0_0_0_1px_#ECEAE6]'
                      }`}
                      aria-label={`Shop cases for ${item.model}`}
                    >
                      <div className="h-[130px] sm:h-[150px] lg:h-[180px] grid place-items-center overflow-hidden" style={{ background: g.tint }}>
                        {!hasRealPhoto(item.model, activeBrand) ? (
                          <span className="text-[52px] lg:text-[60px] font-semibold tracking-[-0.04em] text-[#141414]/20">
                            {shortName(item.model)}
                          </span>
                        ) : (
                          <img
                            src={getPhoneImage(item.model, activeBrand)}
                            alt=""
                            loading="lazy"
                            className={`wsp-phone h-[106px] sm:h-[124px] lg:h-[150px] w-auto max-w-[82%] object-contain ${
                              activeBrand === 'Apple' ? 'mix-blend-multiply' : ''
                            }`}
                          />
                        )}
                      </div>
                      {isCurrent && (
                        <span className="absolute left-2.5 top-2.5 bg-white rounded-full pl-2 pr-2.5 py-[3px] text-[12px] font-medium flex items-center gap-1.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)]">
                          <i className="wsp-pulse w-[7px] h-[7px] rounded-full bg-[#FF7A45]" />
                          Your phone
                        </span>
                      )}
                      {isNew && !isCurrent && (
                        <span className="absolute right-2.5 top-2.5 bg-[#141414] text-white rounded-full px-2.5 py-0.5 text-[11.5px] font-medium">
                          New
                        </span>
                      )}
                      <div className="flex items-end justify-between gap-2 px-3.5 pt-3 pb-3.5">
                        <div className="min-w-0">
                          <span className="block text-[14.5px] sm:text-[15.5px] font-semibold leading-tight tracking-[-0.01em]">
                            {item.model.replace(/^Samsung /, '')}
                          </span>
                          <span className="block text-[13px] text-[#77736C] mt-0.5">
                            {item.designsCount} {item.designsCount === 1 ? 'design' : 'designs'}
                          </span>
                        </div>
                        <span className="wsp-go hidden sm:grid shrink-0 w-[30px] h-[30px] rounded-full bg-[#F4F2EF] place-items-center">
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        ) : (
          <p className="text-center text-[15px] text-[#77736C] py-12">
            No match for &ldquo;{searchQuery}&rdquo; yet. Try &ldquo;{activeBrand === 'Samsung' ? 'S24' : '16 Pro'}&rdquo;.
          </p>
        )}

        {/* Other models (no cases yet) */}
        {filteredOther.length > 0 && (
          <div className="mt-10 pt-6 border-t border-[#ECEAE6]">
            <button
              type="button"
              onClick={() => setShowOtherModels((prev) => !prev)}
              className="w-full flex items-center justify-between py-2 text-[15px] font-semibold hover:text-[#FF7A45] transition-colors cursor-pointer"
            >
              <span>{showOtherModels ? 'Hide other models' : 'Other models'}</span>
              {showOtherModels ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showOtherModels && (
              <div className="flex flex-wrap gap-2 pt-3">
                {filteredOther.map((item) => (
                  <button
                    key={item.model}
                    type="button"
                    onClick={() => handleSelectModel(item.model)}
                    className="h-10 px-4 rounded-full bg-white border border-[#ECEAE6] hover:border-[#CFCAC2] text-[14px] text-[#3D3A35] flex items-center gap-2 cursor-pointer"
                  >
                    {item.model.replace(/^Samsung /, '')}
                    <span className="text-[12px] text-[#9A968F]">Request</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Help */}
        <div className="mt-12 bg-white border border-[#ECEAE6] rounded-[22px] px-6 py-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-[19px] font-semibold tracking-[-0.01em]">Can&apos;t spot your phone?</h3>
            <p className="text-[15px] text-[#77736C] mt-0.5">Send us a photo of the back and we&apos;ll find one that fits.</p>
          </div>
          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="h-11 px-5 rounded-full bg-[#25D366] text-white font-medium flex items-center"
          >
            Ask on WhatsApp
          </a>
        </div>
      </div>
    </div>
  );
}

const WHATSAPP_URL = 'https://wa.me/916383940534';

// Pale tint + dot colour per iPhone generation / Samsung series
const APPLE_GEN_STYLE = {
  18: { tint: '#EEF6D8', dot: '#A8D13A' },
  17: { tint: '#FFEDE3', dot: '#FF7A45' },
  16: { tint: '#E3F1FB', dot: '#4FA8E8' },
  15: { tint: '#FCE9F1', dot: '#F06BA8' },
  14: { tint: '#EEEAFB', dot: '#9A86F0' },
};
const OLDER_STYLE = { tint: '#E4F5EC', dot: '#3FBF84' };
const SAMSUNG_SERIES = [
  { key: 's', match: /\bs\d+|s series/i, label: 'Galaxy S', tint: '#E3F1FB', dot: '#4FA8E8' },
  { key: 'z', match: /fold|flip|\bz\b|z series/i, label: 'Galaxy Z', tint: '#EEEAFB', dot: '#9A86F0' },
  { key: 'a', match: /\ba\d+|a series/i, label: 'Galaxy A', tint: '#FFEDE3', dot: '#FF7A45' },
];

function getModelGroup(model, brand) {
  if (brand === 'Samsung') {
    const i = SAMSUNG_SERIES.findIndex((s) => s.match.test(model));
    if (i >= 0) return { ...SAMSUNG_SERIES[i], order: i };
    return { key: 'other', label: 'Other Galaxy', tint: '#F1EFEB', dot: '#9A968F', order: 9 };
  }
  const m = model.toLowerCase();
  if (m.includes('duo')) return { key: 'duo', label: 'iPhone Duo', order: -1, tint: '#F4EFE6', dot: '#C9A979' };
  let gen = Number((m.match(/iphone\s*(\d+)/) || [])[1]) || 0;
  if (!gen && m.includes('air')) gen = 17;
  if (gen >= 14 && APPLE_GEN_STYLE[gen]) {
    const top = Math.max(...Object.keys(APPLE_GEN_STYLE).map(Number));
    return { key: String(gen), label: `iPhone ${gen}`, order: top - gen, ...APPLE_GEN_STYLE[gen] };
  }
  if (gen >= 13) return { key: 'older', label: 'Older', order: 10, ...OLDER_STYLE };
  return { key: 'older', label: 'Older', order: 10, ...OLDER_STYLE };
}

// iPhone 12 and older and unknown models have no real photo: show the name instead
function hasRealPhoto(model, brand) {
  if (brand !== 'Apple') return true;
  const m = model.toLowerCase();
  const gen = Number((m.match(/iphone\s*(\d+)/) || [])[1]) || 0;
  return gen >= 13 || m.includes('air') || m.includes('duo');
}

function shortName(model) {
  const n = model.match(/iphone\s*(\d+)/i);
  if (n) return n[1];
  return model.replace(/^iphone\s*/i, '').slice(0, 3);
}

const PICKER_CSS = `
.wsp-wave{display:inline-block;transform-origin:70% 80%;animation:wsp-wave 2.4s ease-in-out 1s 2}
@keyframes wsp-wave{0%,60%,100%{transform:rotate(0)}10%,30%{transform:rotate(14deg)}20%,40%{transform:rotate(-8deg)}}
.wsp-pill{box-shadow:0 1px 3px rgba(0,0,0,.08),0 4px 12px -6px rgba(0,0,0,.15);transition:transform .45s cubic-bezier(.4,1.4,.5,1)}
.wsp-bob{animation:wsp-bob 3s ease-in-out infinite}
@keyframes wsp-bob{50%{transform:translateY(-4px) rotate(-3deg)}}
.wsp-chip i{transition:transform .3s cubic-bezier(.4,1.6,.5,1)}
.wsp-chip:hover i{transform:scale(1.4)}
.wsp-tile{transition:transform .35s cubic-bezier(.3,1.4,.5,1),box-shadow .3s}
.wsp-tile:hover{transform:translateY(-4px)}
.wsp-tile:hover:not(:focus-visible){box-shadow:0 0 0 1px #ECEAE6,0 18px 30px -18px rgba(0,0,0,.25)}
.wsp-phone{transition:transform .45s cubic-bezier(.3,1.5,.5,1)}
.wsp-tile:hover .wsp-phone{transform:translateY(-6px) rotate(-5deg)}
.wsp-go{transition:background .25s,color .25s,transform .25s}
.wsp-tile:hover .wsp-go{background:#141414;color:#fff;transform:rotate(-45deg)}
.wsp-pulse{animation:wsp-pulse 1.6s ease-in-out infinite}
@keyframes wsp-pulse{50%{transform:scale(1.6);opacity:.5}}
@media (prefers-reduced-motion:reduce){.wsp-wave,.wsp-bob,.wsp-pulse{animation:none}.wsp-tile,.wsp-phone,.wsp-pill,.wsp-go{transition:none}}
`;

export default CasesPickerPage;
