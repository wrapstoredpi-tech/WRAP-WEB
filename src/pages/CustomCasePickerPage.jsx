import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, Search, Smartphone, ImagePlus, Truck } from 'lucide-react';
import { customCase, BRAND_LABELS, modelSlug } from '../config/customCase';
import { formatINR } from '../lib/currency';
import { setPageMeta } from '../lib/seo';
import { useProductsContext } from '../context/ProductsContext';
import { CasePreview } from './CustomCasePage';

const BRANDS = Object.keys(customCase.models);

const STEPS = [
  {
    icon: Smartphone,
    title: 'Choose your phone',
    text: 'Pick your brand and exact model, so the camera, buttons and port line up.',
  },
  {
    icon: ImagePlus,
    title: 'Upload and place your photo',
    text: 'Add any photo, then drag and zoom it until it looks right on the live preview.',
  },
  {
    icon: Truck,
    title: 'We print and deliver',
    text: `Add it to your bag and check out. We print it in ${customCase.printDays} and ship it to you.`,
  },
];

const displayName = (model) => model.replace(/^Samsung Galaxy /, 'Galaxy ');

/**
 * /customise: step 1 of the custom case flow. The customer finds their phone
 * (search or brand list) and lands on /customise/<model> to design the case.
 */
export function CustomCasePickerPage() {
  const [query, setQuery] = useState('');
  const [openBrand, setOpenBrand] = useState(BRANDS[0]);
  const { customCaseProduct: product } = useProductsContext();

  useEffect(() => {
    setPageMeta({
      title: 'Custom photo phone cases | WrapStore',
      description:
        'Upload your favourite photo and get it printed on a tough case made for your phone. Choose your model to start.',
    });
  }, []);

  const price = Number(product?.selling_price) || 0;
  const mrp = Number(product?.raw_mrp || product?.mrp) || 0;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const words = q.split(/\s+/);
    return BRANDS.flatMap((brand) =>
      customCase.models[brand]
        .filter((m) => {
          const hay = `${BRAND_LABELS[brand] || brand} ${m}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
        .map((m) => ({ brand, model: m }))
    );
  }, [query]);

  return (
    <main className="flex-1 w-full">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="bg-[#EFECE6]">
        <div className="max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-32 lg:pb-40">
          <nav aria-label="Breadcrumb" className="flex text-[13px] text-[#6B6B6B] items-center gap-2">
            <Link to="/" className="hover:text-[#141414] transition-colors">Home</Link>
            <span className="text-[#C9C7C2] select-none">/</span>
            <span className="text-[#141414]">Customise</span>
          </nav>

          <div className="mt-6 lg:mt-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-8 items-center">
            <div>
              <h1 className="type-display type-page text-[32px] sm:text-[44px] font-semibold text-[#141414] tracking-[-0.03em] leading-[1.08]">
                Your photo on your phone case
              </h1>
              <p className="mt-4 max-w-[520px] text-[16px] sm:text-[17px] leading-[26px] text-[#4A4A4A]">
                Upload a favourite photo, name, quote or design and we'll print it on a tough two-layer case made
                for your phone.
              </p>
              {price > 0 && (
                <p className="mt-5 flex items-baseline gap-2">
                  <span className="text-[14px] text-[#4A4A4A]">From</span>
                  <span className="text-[24px] font-semibold text-[#141414] tabular-nums">{formatINR(price)}</span>
                  {mrp > price && (
                    <span className="text-[15px] text-[#9A9A9A] line-through tabular-nums">{formatINR(mrp)}</span>
                  )}
                </p>
              )}
            </div>

            <div className="hidden lg:flex justify-center items-center gap-5 h-[360px]" aria-hidden="true">
              <div className="-rotate-[9deg] translate-y-6">
                <CasePreview model="Samsung Galaxy S25 Ultra" photoUrl="/customise/print-dog.webp" size="w-[140px]" />
              </div>
              <div className="-translate-y-2">
                <CasePreview model="iPhone 17 Pro" photoUrl="/customise/print-beach.webp" size="w-[168px]" />
              </div>
              <div className="rotate-[9deg] translate-y-6">
                <CasePreview model="iPhone 16" photoUrl="/customise/print-dog.webp" size="w-[140px]" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Model picker ─────────────────────────────────────────────────── */}
      <section className="max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 -mt-24 lg:-mt-28 relative">
        <div className="max-w-[680px] mx-auto bg-white rounded-[16px] border border-[#E5E5E3] shadow-[0_20px_40px_-24px_rgba(20,20,20,0.25)] p-5 sm:p-7">
          <h2 className="text-[20px] font-semibold text-[#141414] tracking-[-0.01em] text-center">
            Select your phone model
          </h2>

          <label className="mt-5 relative block">
            <span className="sr-only">Search phone model</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search model, e.g. iPhone 17"
              className="w-full h-12 pl-4 pr-11 rounded-[10px] border border-[#E5E5E3] bg-[#FAFAF8] text-[15px] text-[#141414] placeholder:text-[#9A9A9A] focus:outline-none focus:border-[#141414] focus:bg-white"
            />
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-[#6B6B6B]" aria-hidden="true" />
          </label>

          {results ? (
            <ul className="mt-3 divide-y divide-[#EFEDE8]">
              {results.length === 0 && (
                <li className="py-6 text-center text-[14px] text-[#6B6B6B]">
                  We don't print for that model yet. Message us on WhatsApp and we'll check.
                </li>
              )}
              {results.map(({ brand, model }) => (
                <li key={model}>
                  <Link
                    to={`/customise/${modelSlug(model)}`}
                    className="flex items-center justify-between gap-3 py-3.5 px-2 text-[15px] text-[#141414] hover:bg-[#FAFAF8] rounded-[8px]"
                  >
                    <span>
                      {displayName(model)}
                      <span className="ml-2 text-[13px] text-[#9A9A9A]">{BRAND_LABELS[brand] || brand}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#9A9A9A]" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3 divide-y divide-[#EFEDE8]">
              {BRANDS.map((brand) => {
                const open = openBrand === brand;
                const panelId = `brand-panel-${brand}`;
                return (
                  <div key={brand}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={panelId}
                      onClick={() => setOpenBrand(open ? null : brand)}
                      className="w-full flex items-center justify-between py-4 px-2 text-[17px] font-medium text-[#141414] cursor-pointer"
                    >
                      {BRAND_LABELS[brand] || brand}
                      <ChevronDown
                        className={`w-5 h-5 text-[#6B6B6B] transition-transform ${open ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {open && (
                      <div id={panelId} className="pb-4 px-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {customCase.models[brand].map((model) => (
                          <Link
                            key={model}
                            to={`/customise/${modelSlug(model)}`}
                            className="h-11 px-3 flex items-center rounded-[8px] border border-[#E5E5E3] text-[14px] text-[#141414] hover:border-[#141414] transition-colors truncate"
                          >
                            {displayName(model)}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ── How it works ─────────────────────────────────────────────────── */}
      <section className="max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 mt-16 lg:mt-20 pb-16 lg:pb-24" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="type-display type-section text-[24px] sm:text-[28px] font-semibold text-[#141414] tracking-[-0.02em] text-center">
          How it works
        </h2>
        <ol className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="bg-white border border-[#E5E5E3] rounded-[12px] p-6">
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-full bg-[#141414] text-white flex items-center justify-center">
                  <s.icon className="w-[18px] h-[18px]" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-medium text-[#9A9A9A]">Step {i + 1}</span>
              </div>
              <h3 className="mt-4 text-[16px] font-semibold text-[#141414]">{s.title}</h3>
              <p className="mt-1.5 text-[14px] leading-[21px] text-[#4A4A4A]">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

export default CustomCasePickerPage;
