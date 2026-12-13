import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Upload, Truck, ImagePlus, X, ZoomIn, Move, AlertTriangle, Loader2 } from 'lucide-react';
import { customCase, getCameraLayout } from '../config/customCase';
import { store } from '../config/store';
import { SHIPPING_CHARGES } from '../config/policies';
import { formatINR } from '../lib/currency';
import { setPageMeta } from '../lib/seo';
import { supabase } from '../lib/supabase';
import { useProductsContext } from '../context/ProductsContext';
import { useCart } from '../context/CartContext';

const BRANDS = Object.keys(customCase.models);
const UPLOAD_BUCKET = 'custom-case-uploads';
const MAX_OUTPUT_PX = 4000;

/**
 * Renders exactly the part of the photo the customer framed on the case
 * (same maths as the CSS transform in CasePreview) at source resolution.
 */
async function renderFramedPhoto(photo, frame, zoom, offset) {
  const img = new Image();
  img.src = photo.url;
  await img.decode();
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const base = Math.max(frame.width / iw, frame.height / ih); // object-fit: cover
  const k = base * zoom; // screen px per source px
  let sw = frame.width / k;
  let sh = frame.height / k;
  const sx = Math.max(0, Math.min(iw - sw, iw / 2 - offset.x / k - sw / 2));
  const sy = Math.max(0, Math.min(ih - sh, ih / 2 - offset.y / k - sh / 2));
  const scale = Math.min(1, MAX_OUTPUT_PX / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));

  const thumb = document.createElement('canvas');
  thumb.height = 240;
  thumb.width = Math.round((240 * canvas.width) / canvas.height);
  thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return { blob, thumb: thumb.toDataURL('image/jpeg', 0.7) };
}

/* ─────────────────────────────────────────────────────────────────────────────
   Camera cut-out, drawn as SVG so lenses, rings and glass read as real hardware
   ───────────────────────────────────────────────────────────────────────────── */
function LensDefs({ id }) {
  return (
    <defs>
      <linearGradient id={`${id}-ring`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#F4F4F5" />
        <stop offset="0.35" stopColor="#B9BABD" />
        <stop offset="0.6" stopColor="#E6E6E8" />
        <stop offset="1" stopColor="#8D8E92" />
      </linearGradient>
      <radialGradient id={`${id}-glass`} cx="0.42" cy="0.38" r="0.7">
        <stop offset="0" stopColor="#3B4566" />
        <stop offset="0.45" stopColor="#151A2B" />
        <stop offset="1" stopColor="#05060A" />
      </radialGradient>
      <radialGradient id={`${id}-core`} cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#1B2440" />
        <stop offset="0.7" stopColor="#0A0D18" />
        <stop offset="1" stopColor="#26304F" />
      </radialGradient>
      <radialGradient id={`${id}-flash`} cx="0.4" cy="0.35" r="0.7">
        <stop offset="0" stopColor="#FFFDF2" />
        <stop offset="0.6" stopColor="#E9E3CC" />
        <stop offset="1" stopColor="#B9B39E" />
      </radialGradient>
      <linearGradient id={`${id}-island`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#E3E3E5" />
        <stop offset="0.5" stopColor="#C9C9CC" />
        <stop offset="1" stopColor="#ADADB1" />
      </linearGradient>
      <linearGradient id={`${id}-lip`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="0.5" stopColor="#C2C3C6" />
        <stop offset="1" stopColor="#7E7F84" />
      </linearGradient>
    </defs>
  );
}

function SvgLens({ id, cx, cy, r }) {
  return (
    <g>
      <circle cx={cx} cy={cy + 0.8} r={r + 0.6} fill="rgba(0,0,0,0.28)" />
      <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-ring)`} />
      <circle cx={cx} cy={cy} r={r * 0.86} fill="#141416" />
      <circle cx={cx} cy={cy} r={r * 0.72} fill={`url(#${id}-glass)`} />
      <circle cx={cx} cy={cy} r={r * 0.34} fill={`url(#${id}-core)`} />
      <circle cx={cx} cy={cy} r={r * 0.5} fill="none" stroke="rgba(120,140,200,0.18)" strokeWidth="0.6" />
      <ellipse cx={cx - r * 0.25} cy={cy - r * 0.3} rx={r * 0.22} ry={r * 0.13} fill="rgba(255,255,255,0.55)" transform={`rotate(-35 ${cx - r * 0.25} ${cy - r * 0.3})`} />
      <circle cx={cx + r * 0.28} cy={cy + r * 0.25} r={r * 0.06} fill="rgba(170,120,255,0.55)" />
    </g>
  );
}

function Flash({ id, cx, cy, r }) {
  return <circle cx={cx} cy={cy} r={r} fill={`url(#${id}-flash)`} stroke="#9C9A92" strokeWidth="0.6" />;
}

function Sensor({ cx, cy, r }) {
  return <circle cx={cx} cy={cy} r={r} fill="#1A1B1F" stroke="#8E8F93" strokeWidth="0.7" />;
}

function CameraCutout({ layout }) {
  const id = `cam-${layout}`;

  // iPhone 17 Pro / Pro Max: camera plateau across the full width of the back
  if (layout === 'iphone-17-pro') {
    return (
      <svg
        viewBox="0 0 100 58"
        preserveAspectRatio="xMidYMin meet"
        className="absolute top-0 left-0 w-full pointer-events-none drop-shadow-[0_3px_4px_rgba(0,0,0,0.28)]"
        aria-hidden="true"
      >
        <LensDefs id={id} />
        <path d="M0 0 H100 V48 Q100 56 92 56 H8 Q0 56 0 48 Z" fill={`url(#${id}-lip)`} />
        <path d="M0 0 H100 V45.5 Q100 53.5 92 53.5 H8 Q0 53.5 0 45.5 Z" fill={`url(#${id}-island)`} />
        <path d="M2 53.3 H98" stroke="rgba(255,255,255,0.7)" strokeWidth="0.5" />
        <SvgLens id={id} cx={18} cy={15} r={11} />
        <SvgLens id={id} cx={18} cy={38.5} r={11} />
        <SvgLens id={id} cx={38.5} cy={27} r={11} />
        <Flash id={id} cx={84} cy={14} r={4.5} />
        <Sensor cx={84} cy={37} r={3.8} />
        <circle cx={72} cy={26} r={1} fill="#55565B" />
      </svg>
    );
  }

  if (layout === 'samsung-ultra') {
    return (
      <svg viewBox="0 0 60 100" className="absolute top-[3.5%] left-[6%] w-[30%] pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.25)]" aria-hidden="true">
        <LensDefs id={id} />
        {[15, 42, 69].map((cy) => <SvgLens key={cy} id={id} cx={16} cy={cy} r={12.5} />)}
        <SvgLens id={id} cx={42} cy={15} r={8.5} />
        <Flash id={id} cx={42} cy={34} r={3.6} />
        <Sensor cx={42} cy={45} r={2.6} />
      </svg>
    );
  }

  if (layout === 'samsung') {
    return (
      <svg viewBox="0 0 44 100" className="absolute top-[3.5%] left-[6%] w-[24%] pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.25)]" aria-hidden="true">
        <LensDefs id={id} />
        {[16, 44, 72].map((cy) => <SvgLens key={cy} id={id} cx={17} cy={cy} r={12} />)}
        <Flash id={id} cx={37} cy={16} r={3.4} />
      </svg>
    );
  }

  const isPro = layout === 'iphone-pro';
  const isPill = layout === 'iphone-pill';
  return (
    <svg
      viewBox="0 0 100 100"
      className={`absolute top-[3.2%] left-[5.5%] ${isPro ? 'w-[50%]' : 'w-[42%]'} pointer-events-none drop-shadow-[0_2px_3px_rgba(0,0,0,0.25)]`}
      aria-hidden="true"
    >
      <LensDefs id={id} />
      {/* Raised case lip around the cut-out */}
      <rect x="1" y="1" width="98" height="98" rx="25" fill={`url(#${id}-lip)`} />
      {/* Phone's own camera plateau showing through */}
      <rect x="3.5" y="3.5" width="93" height="93" rx="22.5" fill={`url(#${id}-island)`} />
      <rect x="3.5" y="3.5" width="93" height="93" rx="22.5" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="0.8" />
      {isPro && (
        <>
          <SvgLens id={id} cx={29} cy={29} r={20} />
          <SvgLens id={id} cx={29} cy={71} r={20} />
          <SvgLens id={id} cx={71} cy={50} r={20} />
          <Flash id={id} cx={72} cy={19} r={6.2} />
          <Sensor cx={72} cy={81} r={5.2} />
          <circle cx={88} cy={50} r={1.6} fill="#55565B" />
        </>
      )}
      {isPill && (
        <>
          {/* Vertical glass pill holding both lenses */}
          <rect x="13" y="8" width="44" height="84" rx="22" fill="#2A2B30" stroke={`url(#${id}-ring)`} strokeWidth="1.6" />
          <SvgLens id={id} cx={35} cy={30} r={18} />
          <SvgLens id={id} cx={35} cy={70} r={18} />
          <Flash id={id} cx={77} cy={22} r={7} />
          <circle cx={77} cy={50} r={1.6} fill="#55565B" />
        </>
      )}
      {!isPro && !isPill && (
        <>
          <SvgLens id={id} cx={30} cy={30} r={21} />
          <SvgLens id={id} cx={70} cy={70} r={21} />
          <Flash id={id} cx={73} cy={26} r={6.5} />
          <circle cx={27} cy={77} r={1.8} fill="#55565B" />
        </>
      )}
    </svg>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Live case preview with drag-to-move and zoom
   ───────────────────────────────────────────────────────────────────────────── */
function CasePreview({ model, photoUrl, zoom, offset, onOffsetChange, onFrameSize }) {
  const frameRef = useRef(null);

  useEffect(() => {
    const el = frameRef.current;
    if (!el || !onFrameSize) return undefined;
    const report = () => onFrameSize({ width: el.clientWidth, height: el.clientHeight });
    report();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onFrameSize]);
  const dragRef = useRef(null);
  const layout = getCameraLayout(model || '');
  const isSamsung = layout.startsWith('samsung');

  const clamp = useCallback(
    (x, y) => {
      const el = frameRef.current;
      if (!el) return { x, y };
      const maxX = ((zoom - 1) * el.clientWidth) / 2;
      const maxY = ((zoom - 1) * el.clientHeight) / 2;
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    },
    [zoom]
  );

  // Keep the photo covering the case when zoom goes down
  useEffect(() => {
    const next = clamp(offset.x, offset.y);
    if (next.x !== offset.x || next.y !== offset.y) onOffsetChange(next);
  }, [zoom, clamp, offset.x, offset.y, onOffsetChange]);

  const onPointerDown = (e) => {
    if (!photoUrl || zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, origin: offset };
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    onOffsetChange(clamp(d.origin.x + e.clientX - d.startX, d.origin.y + e.clientY - d.startY));
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  const radius = isSamsung ? 'rounded-[34px]' : 'rounded-[46px]';
  const photoStyle = {
    transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
  };

  return (
    <div className="relative w-[230px] sm:w-[260px] aspect-[71.5/146.7]">
      {/* Side buttons */}
      <span className="absolute -left-[3px] top-[18%] w-[4px] h-[5%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
      <span className="absolute -left-[3px] top-[26%] w-[4px] h-[9%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
      <span className="absolute -left-[3px] top-[37%] w-[4px] h-[9%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
      <span className="absolute -right-[3px] top-[28%] w-[4px] h-[13%] rounded-r-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />

      {/* Metal frame of the case */}
      <div
        className={`absolute inset-0 ${radius} shadow-[0_30px_50px_-22px_rgba(20,20,20,0.45),0_6px_14px_-6px_rgba(20,20,20,0.25)] bg-[linear-gradient(100deg,#8E8F93_0%,#E9E9EB_6%,#B5B6BA_14%,#F2F2F4_45%,#C6C7CA_78%,#EDEDEF_92%,#86878B_100%)]`}
      >
        <div className={`absolute inset-[2px] ${radius} shadow-[inset_0_1px_1px_rgba(255,255,255,0.9),inset_0_-1px_2px_rgba(0,0,0,0.25)]`} />
      </div>

      {/* Back face */}
      <div
        ref={frameRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`absolute inset-[9px] ${isSamsung ? 'rounded-[26px]' : 'rounded-[38px]'} overflow-hidden touch-none shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)] ${
          photoUrl ? (zoom > 1 ? 'cursor-grab active:cursor-grabbing' : '') : 'bg-[#E7E4DD]'
        }`}
      >
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={`Your photo on a ${model} case`}
            className="absolute inset-0 w-full h-full object-cover select-none"
            style={photoStyle}
            draggable={false}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#ECE9E3] to-[#DEDAD2]" />
        )}

        {/* Gloss */}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.28)_0%,rgba(255,255,255,0)_38%,rgba(255,255,255,0)_70%,rgba(255,255,255,0.10)_100%)]" />

        <CameraCutout layout={layout} />

        {!photoUrl && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center pointer-events-none">
            {!model ? (
              <span className="px-4 py-2 rounded-full bg-[#141414] text-white text-[13px] font-medium shadow-sm">
                Select your phone to start
              </span>
            ) : (
              <span className="px-4 py-2 rounded-full bg-white/90 text-[#141414] text-[13px] font-medium shadow-sm border border-[#E5E5E3]">
                {model}
              </span>
            )}
            <span className="text-[22px] font-semibold text-white/80 tracking-[-0.01em] drop-shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
              Your photo here
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   "About the case" illustration: phone, soft inner shell, printed outer shell
   ───────────────────────────────────────────────────────────────────────────── */
function LayersIllustration() {
  return (
    <div className="bg-[#EFECE6] rounded-[16px] px-6 pt-10 pb-6 sm:px-10">
      <div className="flex items-end justify-center gap-3 sm:gap-5 h-[220px] sm:h-[280px]">
        <div className="relative w-[26%] max-w-[130px] aspect-[0.56] -rotate-[8deg] translate-y-3 rounded-[26px] bg-[#C9C5BE] shadow-sm">
          <span className="absolute top-[7%] left-[10%] w-[34%] aspect-square rounded-[24%] bg-[#A8A49D]" />
        </div>
        <div className="relative w-[28%] max-w-[140px] aspect-[0.56] -rotate-[3deg] rounded-[28px] bg-[#1C1C1C] p-[8px] shadow-md">
          <span className="block w-full h-full rounded-[22px] bg-[#2E2E2E]" />
        </div>
        <div className="relative w-[28%] max-w-[140px] aspect-[0.56] rotate-[3deg] -translate-y-2 rounded-[28px] shadow-lg overflow-hidden bg-[linear-gradient(160deg,#EBC39C_0%,#C8693A_45%,#A9582F_70%,#3F4A78_100%)]">
          <span className="absolute top-[7%] left-[10%] w-[34%] aspect-square rounded-[24%] bg-[#F3EDE6]" />
        </div>
      </div>
      <div className="mt-6 grid grid-cols-3 text-center text-[13px] sm:text-[14px] text-[#4A4A4A]">
        <span>Your phone</span>
        <span>Soft inner shell</span>
        <span>Printed outer shell</span>
      </div>
    </div>
  );
}

const FEATURES = [
  { title: 'Soft inner shell', text: 'Thick black layer that grips your phone and absorbs knocks.' },
  { title: 'Hard outer shell', text: 'Your photo is printed on this layer, in full colour with a glossy finish.' },
  { title: 'Edge to edge print', text: 'The print wraps around the sides, not just the back.' },
  { title: 'Raised edges', text: "The edge sits above the screen and camera, so they don't touch the table." },
  { title: 'Exact fit', text: 'Cut for your model, so the camera, buttons and port line up.' },
  { title: 'Made in Dharmapuri', text: 'Printed and checked at our store before it ships.' },
];

function StepHeading({ number, active, children }) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={`w-7 h-7 rounded-full border flex items-center justify-center text-[13px] font-medium ${
          active ? 'border-[#141414] text-[#141414]' : 'border-[#C9C7C2] text-[#9A9A9A]'
        }`}
      >
        {number}
      </span>
      <h2 className={`text-[16px] font-semibold ${active ? 'text-[#141414]' : 'text-[#9A9A9A]'}`}>{children}</h2>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Page
   ───────────────────────────────────────────────────────────────────────────── */
export function CustomCasePage() {
  const [brand, setBrand] = useState(BRANDS[0]);
  const [model, setModel] = useState(null);
  const [photo, setPhoto] = useState(null); // { url, name, width, height }
  const [uploadError, setUploadError] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderError, setOrderError] = useState('');
  const fileInputRef = useRef(null);
  const navigate = useNavigate();
  const { addItem } = useCart();
  const { customCaseProduct: product, isLoading: productsLoading } = useProductsContext();

  useEffect(() => {
    setPageMeta({
      title: 'Build your own case | WrapStore',
      description: 'Upload your photo and get it printed on a tough two-layer case made for your phone. Printed in Dharmapuri.',
    });
  }, []);

  // Free the object URL when the photo changes or the page closes
  useEffect(() => {
    return () => {
      if (photo?.url) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  const resetPlacement = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleFile = (file) => {
    setUploadError('');
    if (!file) return;
    if (!customCase.acceptedTypes.includes(file.type)) {
      setUploadError('Please choose a JPG or PNG photo.');
      return;
    }
    if (file.size > customCase.maxUploadMb * 1024 * 1024) {
      setUploadError(`That photo is over ${customCase.maxUploadMb} MB. Please choose a smaller one.`);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setPhoto({ url, name: file.name, width: img.naturalWidth, height: img.naturalHeight, file });
      resetPlacement();
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setUploadError("We couldn't read that photo. Please try another one.");
    };
    img.src = url;
  };

  const removePhoto = () => {
    setPhoto(null);
    resetPlacement();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const isLowRes =
    photo && Math.min(photo.width, photo.height) < customCase.minRecommendedPx;

  const price = Number(product?.selling_price) || 0;
  const mrp = Number(product?.raw_mrp || product?.mrp) || 0;
  const hasPrice = price > 0;
  const isSoldOut = Boolean(product) && (product.stock_status === 'OUT_OF_STOCK' || (product.available_stock ?? product.current_stock ?? 1) <= 0);
  const canOrder = Boolean(model && photo && hasPrice && !isSoldOut && frameSize.width > 0 && !isSubmitting);

  const orderLabel = isSubmitting
    ? 'Uploading your photo…'
    : !model
      ? 'Select your phone to order'
      : !photo
        ? 'Upload your photo to order'
        : !hasPrice
          ? 'Ordering opens soon'
          : isSoldOut
            ? 'Not taking orders right now'
            : `Add to bag · ${formatINR(price)}`;

  const handleOrder = async () => {
    if (!canOrder || !supabase) return;
    setOrderError('');
    setIsSubmitting(true);
    try {
      const { blob, thumb } = await renderFramedPhoto(photo, frameSize, zoom, offset);
      if (!blob) throw new Error('render');

      const res = await fetch('/api/custom-case/upload-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentType: 'image/jpeg', size: blob.size }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.path || !data.token) {
        throw new Error(data.error || "We couldn't upload your photo. Please try again.");
      }

      const { error: upErr } = await supabase.storage
        .from(UPLOAD_BUCKET)
        .uploadToSignedUrl(data.path, data.token, blob, { contentType: 'image/jpeg' });
      if (upErr) throw new Error("We couldn't upload your photo. Please try again.");

      const added = addItem(
        { ...product, is_custom_case: true, custom_image_path: data.path, custom_thumb: thumb },
        1,
        model
      );
      if (!added) throw new Error('Could not add the case to your bag.');
      navigate('/cart');
    } catch (err) {
      const msg = err?.message && err.message !== 'render' ? err.message : "We couldn't prepare your photo. Please try another one.";
      setOrderError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const whatsappHelpUrl = useMemo(() => {
    if (!store.whatsappNumber) return '';
    const text = 'Hi WrapStore, I have a question about custom printed cases.';
    return `https://wa.me/${store.whatsappNumber}?text=${encodeURIComponent(text)}`;
  }, []);

  return (
    <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-16 lg:pt-6 lg:pb-24">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex text-[13px] text-[#6B6B6B] items-center gap-2">
        <Link to="/" className="hover:text-[#141414] transition-colors">
          Home
        </Link>
        <span className="text-[#C9C7C2] select-none">/</span>
        <span className="text-[#141414]">Build your own case</span>
      </nav>

      {/* ── Builder ─────────────────────────────────────────────────────────── */}
      <section className="mt-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-8 lg:gap-12">
        {/* Preview */}
        <div className="lg:sticky lg:top-[96px] self-start">
          <div className="bg-[#EFECE6] rounded-[16px] min-h-[440px] sm:min-h-[560px] lg:min-h-[640px] flex items-center justify-center py-10">
            <CasePreview
              model={model}
              photoUrl={photo?.url}
              zoom={zoom}
              offset={offset}
              onOffsetChange={setOffset}
              onFrameSize={setFrameSize}
            />
          </div>

          {photo && (
            <div className="mt-4 flex items-center gap-3 px-1">
              <ZoomIn className="w-4 h-4 text-[#6B6B6B] shrink-0" aria-hidden="true" />
              <label htmlFor="custom-zoom" className="sr-only">Zoom photo</label>
              <input
                id="custom-zoom"
                type="range"
                min="1"
                max="3"
                step="0.01"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="flex-1 accent-[#141414]"
              />
              <button
                type="button"
                onClick={resetPlacement}
                className="text-[13px] font-medium text-[#141414] underline underline-offset-2 hover:text-[#B0521F] cursor-pointer"
              >
                Reset
              </button>
            </div>
          )}
          <p className="mt-3 text-center text-[13px] text-[#6B6B6B]">
            {photo && zoom > 1 ? (
              <span className="inline-flex items-center gap-1.5">
                <Move className="w-3.5 h-3.5" aria-hidden="true" /> Drag the photo to move it.
              </span>
            ) : (
              'This is how your case will look. Your photo also wraps onto the sides.'
            )}
          </p>
        </div>

        {/* Options */}
        <div>
          <h1 className="text-[30px] sm:text-[34px] font-semibold text-[#141414] tracking-[-0.025em] leading-tight">
            Build your own case
          </h1>
          <p className="mt-2 text-[15px] text-[#4A4A4A]">
            Your photo, printed on a tough two-layer case made for your phone.
          </p>

          <div className="mt-5 flex items-baseline gap-2 flex-wrap">
            {hasPrice ? (
              <>
                <span className="text-[28px] font-semibold text-[#141414] tabular-nums">{formatINR(price)}</span>
                {mrp > price && (
                  <span className="text-[15px] text-[#9A9A9A] line-through tabular-nums">{formatINR(mrp)}</span>
                )}
                <span className="text-[12px] text-[#6B6B6B]">Inclusive of all taxes</span>
              </>
            ) : productsLoading ? (
              <span className="h-8 w-28 rounded-[6px] bg-[#EFECE6] animate-pulse" aria-hidden="true" />
            ) : (
              <span className="text-[18px] font-semibold text-[#141414]">Price coming soon</span>
            )}
          </div>

          {/* Step 1 */}
          <div className="mt-8">
            <StepHeading number={1} active>Select your phone</StepHeading>

            <div role="tablist" aria-label="Phone brand" className="mt-4 inline-flex p-1 rounded-full bg-[#EFECE6]">
              {BRANDS.map((b) => (
                <button
                  key={b}
                  type="button"
                  role="tab"
                  aria-selected={brand === b}
                  onClick={() => setBrand(b)}
                  className={`px-4 h-9 rounded-full text-[14px] font-medium transition-colors cursor-pointer ${
                    brand === b ? 'bg-[#141414] text-white' : 'text-[#141414] hover:bg-white/60'
                  }`}
                >
                  {b}
                </button>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5" role="radiogroup" aria-label={`${brand} models`}>
              {customCase.models[brand].map((m) => {
                const selected = model === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setModel(m)}
                    className={`h-12 px-4 rounded-[8px] border text-left text-[14px] transition-colors cursor-pointer truncate ${
                      selected
                        ? 'border-[#141414] bg-white font-semibold text-[#141414] ring-1 ring-[#141414]'
                        : 'border-[#E5E5E3] bg-white text-[#141414] hover:border-[#A3A3A3]'
                    }`}
                  >
                    {m.replace(/^Samsung Galaxy /, 'Galaxy ')}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2 */}
          <div className="mt-8">
            <StepHeading number={2} active={Boolean(model)}>Upload your photo</StepHeading>

            <input
              ref={fileInputRef}
              type="file"
              accept={customCase.acceptedTypes.join(',')}
              className="sr-only"
              id="custom-photo"
              disabled={!model}
              onChange={(e) => handleFile(e.target.files?.[0])}
            />

            {photo ? (
              <div className="mt-4 flex items-center gap-3 p-3 rounded-[8px] border border-[#E5E5E3] bg-white">
                <img src={photo.url} alt="" className="w-12 h-12 rounded-[6px] object-cover shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium text-[#141414] truncate">{photo.name}</p>
                  <p className="text-[12px] text-[#6B6B6B]">{photo.width} × {photo.height} px</p>
                </div>
                <label
                  htmlFor="custom-photo"
                  className="text-[13px] font-medium text-[#141414] underline underline-offset-2 hover:text-[#B0521F] cursor-pointer"
                >
                  Change
                </label>
                <button
                  type="button"
                  onClick={removePhoto}
                  className="w-9 h-9 flex items-center justify-center rounded-[6px] text-[#6B6B6B] hover:bg-[#F4F3F0] hover:text-[#141414] cursor-pointer"
                  aria-label="Remove photo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <label
                htmlFor="custom-photo"
                onDragOver={(e) => {
                  if (!model) return;
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  if (model) handleFile(e.dataTransfer.files?.[0]);
                }}
                className={`mt-4 flex flex-col items-center justify-center gap-1.5 h-[110px] rounded-[10px] border border-dashed text-center transition-colors ${
                  !model
                    ? 'border-[#E5E5E3] bg-white/60 cursor-not-allowed'
                    : isDragOver
                      ? 'border-[#141414] bg-white cursor-pointer'
                      : 'border-[#C9C7C2] bg-white hover:border-[#141414] cursor-pointer'
                }`}
              >
                {model ? (
                  <ImagePlus className="w-5 h-5 text-[#141414]" aria-hidden="true" />
                ) : (
                  <Upload className="w-5 h-5 text-[#A3A3A3]" aria-hidden="true" />
                )}
                <span className={`text-[14px] font-medium ${model ? 'text-[#141414]' : 'text-[#9A9A9A]'}`}>
                  {model ? 'Choose a photo or drop it here' : 'Select your phone first'}
                </span>
                <span className="text-[12px] text-[#A3A3A3]">JPG or PNG, up to {customCase.maxUploadMb} MB</span>
              </label>
            )}

            {uploadError && (
              <p role="alert" className="mt-2 text-[13px] text-[#B0521F]">{uploadError}</p>
            )}
            {isLowRes && (
              <p className="mt-2 flex items-start gap-1.5 text-[13px] text-[#8A5A00]">
                <AlertTriangle className="w-4 h-4 mt-[1px] shrink-0" aria-hidden="true" />
                This photo is small, so the print may look soft. Use the original photo if you have it.
              </p>
            )}
          </div>

          {/* Order */}
          <button
            type="button"
            onClick={handleOrder}
            disabled={!canOrder}
            className={`mt-8 w-full h-[52px] rounded-[10px] text-[15px] font-semibold transition-colors ${
              canOrder
                ? 'bg-[#141414] text-white hover:bg-[#2A2A2A] cursor-pointer'
                : 'bg-[#E7E4DD] text-[#6B6B6B] cursor-not-allowed'
            }`}
          >
            {isSubmitting && <Loader2 className="inline w-4 h-4 mr-2 animate-spin align-[-3px]" aria-hidden="true" />}
            {orderLabel}
          </button>
          {orderError && (
            <p role="alert" className="mt-2 text-[13px] text-[#B0521F]">{orderError}</p>
          )}

          <p className="mt-4 flex items-center gap-2 text-[13px] text-[#4A4A4A] flex-wrap">
            <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Printed in {customCase.printDays} · Tamil Nadu 2 to 4 days · Other states up to 1 week
            </span>
          </p>
          <p className="mt-3 text-[12px] leading-[18px] text-[#6B6B6B]">
            By ordering, you confirm the photo is yours to use. We don't print brand logos, film or cartoon
            characters or celebrity photos, and will refund if we can't print yours.
          </p>
        </div>
      </section>

      {/* ── About the case ──────────────────────────────────────────────────── */}
      <section className="mt-20 lg:mt-24" aria-labelledby="about-case">
        <h2 id="about-case" className="text-[26px] sm:text-[28px] font-semibold text-[#141414] tracking-[-0.02em]">
          About the case
        </h2>
        <p className="mt-1.5 text-[15px] text-[#4A4A4A]">
          Two layers that clip together, so your phone is protected and your photo stays on show.
        </p>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-8 lg:gap-12 items-center">
          <LayersIllustration />
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-6">
            {FEATURES.map((f) => (
              <div key={f.title}>
                <dt className="text-[15px] font-semibold text-[#141414]">{f.title}</dt>
                <dd className="mt-1 text-[14px] leading-[21px] text-[#4A4A4A]">{f.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* ── Info cards ──────────────────────────────────────────────────────── */}
      <section className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E5E5E3] rounded-[12px] p-5">
          <h3 className="text-[15px] font-semibold text-[#141414]">Photo tips</h3>
          <p className="mt-2 text-[14px] leading-[21px] text-[#4A4A4A]">
            Use a clear, bright photo taken upright. Keep faces away from the camera cut-out. Photos sent through
            WhatsApp lose quality, so upload the original.
          </p>
        </div>
        <div className="bg-white border border-[#E5E5E3] rounded-[12px] p-5">
          <h3 className="text-[15px] font-semibold text-[#141414]">Delivery</h3>
          <p className="mt-2 text-[14px] leading-[21px] text-[#4A4A4A]">
            Printed in {customCase.printDays}. Shipping {formatINR(SHIPPING_CHARGES.TN)} in Tamil Nadu and Puducherry,{' '}
            {formatINR(SHIPPING_CHARGES.KL)} in South India, {formatINR(SHIPPING_CHARGES.REST)} for the rest of India.
          </p>
        </div>
        <div className="bg-white border border-[#E5E5E3] rounded-[12px] p-5">
          <h3 className="text-[15px] font-semibold text-[#141414]">Replacements</h3>
          <p className="mt-2 text-[14px] leading-[21px] text-[#4A4A4A]">
            Each case is made for you, so it is replaced only if it arrives damaged. Please record an unboxing video.{' '}
            {whatsappHelpUrl && (
              <a
                href={whatsappHelpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#141414] font-medium underline underline-offset-2 hover:text-[#B0521F]"
              >
                Questions? WhatsApp us
              </a>
            )}
          </p>
        </div>
      </section>
    </main>
  );
}

export default CustomCasePage;
