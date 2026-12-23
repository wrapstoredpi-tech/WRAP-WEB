import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Upload, Truck, ImagePlus, X, ZoomIn, Move, AlertTriangle, Loader2, Eye, RefreshCw, Trash2, Check } from 'lucide-react';
import { customCase, getCameraLayout, findModelBySlug, BRAND_LABELS } from '../config/customCase';
import { CameraCutout } from '../components/case/CameraCutout';
import { GlassCaseFrame, GlassCaseOverlay } from '../components/case/GlassCase';
import { store } from '../config/store';
import { SHIPPING_CHARGES } from '../config/policies';
import { formatINR } from '../lib/currency';
import { setPageMeta } from '../lib/seo';
import { supabase } from '../lib/supabase';
import { useProductsContext } from '../context/ProductsContext';
import { useCart } from '../context/CartContext';

const UPLOAD_BUCKET = 'custom-case-uploads';
const MAX_OUTPUT_PX = 4000;
// Printed face of the black-framed glass case, relative to the case width (see GlassCase.jsx)
const GLASS_FACE_STYLE = { inset: '2.29cqw 1.93cqw', borderRadius: '15cqw' };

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
   Live case preview with drag-to-move and zoom
   ───────────────────────────────────────────────────────────────────────────── */
export function CasePreview({
  model,
  photoUrl,
  zoom = 1,
  offset = { x: 0, y: 0 },
  onOffsetChange = () => {},
  onFrameSize,
  onEmptyClick,
  emptyLabel,
  size = 'w-[230px] sm:w-[260px]',
}) {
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
  const isGlass = layout === 'iphone-17';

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

  // Sizes scale with the phone's width (cqw), so small copies keep the same shape.
  const radius = { borderRadius: isSamsung ? '13.1cqw' : '17.7cqw' };
  const faceStyle = isGlass ? GLASS_FACE_STYLE : { inset: '3.46cqw', borderRadius: isSamsung ? '10cqw' : '14.6cqw' };
  const photoStyle = {
    transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})`,
  };

  return (
    <div className={`relative ${size} aspect-[71.5/146.7]`} style={{ containerType: 'inline-size' }}>
      {isGlass ? (
        <GlassCaseFrame />
      ) : (
        <>
          {/* Side buttons */}
          <span className="absolute -left-[3px] top-[18%] w-[4px] h-[5%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
          <span className="absolute -left-[3px] top-[26%] w-[4px] h-[9%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
          <span className="absolute -left-[3px] top-[37%] w-[4px] h-[9%] rounded-l-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />
          <span className="absolute -right-[3px] top-[28%] w-[4px] h-[13%] rounded-r-[3px] bg-gradient-to-b from-[#D9D9DC] via-[#A7A8AC] to-[#C9CACD]" aria-hidden="true" />

          {/* Metal frame of the case */}
          <div
            style={radius}
            className={`absolute inset-0 shadow-[0_30px_50px_-22px_rgba(20,20,20,0.45),0_6px_14px_-6px_rgba(20,20,20,0.25)] bg-[linear-gradient(100deg,#8E8F93_0%,#E9E9EB_6%,#B5B6BA_14%,#F2F2F4_45%,#C6C7CA_78%,#EDEDEF_92%,#86878B_100%)]`}
          >
            <div style={radius} className={`absolute inset-[2px] shadow-[inset_0_1px_1px_rgba(255,255,255,0.9),inset_0_-1px_2px_rgba(0,0,0,0.25)]`} />
          </div>
        </>
      )}

      {/* Back face */}
      <div
        ref={frameRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={faceStyle}
        className={`absolute overflow-hidden touch-none shadow-[inset_0_0_0_1px_rgba(0,0,0,0.18)] ${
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
          <div
            className={`absolute inset-0 ${
              isGlass
                ? 'bg-[radial-gradient(75%_52%_at_50%_50%,#FCFCFC_0%,#EFEFEF_50%,#D6D6D6_100%)]'
                : 'bg-gradient-to-br from-[#ECE9E3] to-[#DEDAD2]'
            }`}
          />
        )}

        {!isGlass && (
          <>
            {/* Gloss */}
            <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.28)_0%,rgba(255,255,255,0)_38%,rgba(255,255,255,0)_70%,rgba(255,255,255,0.10)_100%)]" />
            <CameraCutout layout={layout} />
          </>
        )}

        {!photoUrl && emptyLabel !== '' && (
          onEmptyClick ? (
            <button
              type="button"
              onClick={onEmptyClick}
              className={`absolute flex flex-col items-center justify-center gap-2 ${
                isGlass ? 'left-[15%] right-[15%] top-[44%] h-[12.5%] rounded-[8px]' : 'left-[14%] right-[14%] top-[42%] bottom-[30%] rounded-[12px]'
              } border-2 border-dashed border-[#141414]/45 bg-white/55 backdrop-blur-[1px] text-center px-3 hover:bg-white/75 hover:border-[#141414]/70 transition-colors cursor-pointer`}
            >
              {!isGlass && <ImagePlus className="w-6 h-6 text-[#141414]" aria-hidden="true" />}
              <span className="text-[14px] font-semibold text-[#141414] leading-tight">
                {emptyLabel || 'Tap here to upload your photo'}
              </span>
            </button>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center pointer-events-none">
              <span className="text-[22px] font-semibold text-white/80 tracking-[-0.01em] drop-shadow-[0_1px_1px_rgba(0,0,0,0.08)]">
                {emptyLabel || 'Your photo here'}
              </span>
            </div>
          )
        )}
      </div>

      {isGlass && <GlassCaseOverlay hasPhoto={Boolean(photoUrl)} />}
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

const BULLETS = [
  'Tough two-layer case: soft inner shell, hard printed outer shell',
  'Glossy HD print that wraps onto the sides',
  "Raised edges keep the screen and camera off the table",
  'Cut for your exact model, so buttons and port line up',
];

function PreviewModal({ model, photo, zoom, offset, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  // The preview is drawn bigger than the editor, so scale the drag offset to match.
  const [scale, setScale] = useState(1);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview of your ${model} case`}
      className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="relative bg-[#EFECE6] rounded-[16px] w-full max-w-[520px] max-h-[92vh] overflow-auto px-6 pt-12 pb-8 flex flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 w-10 h-10 flex items-center justify-center rounded-full text-[#141414] hover:bg-white/70 cursor-pointer"
          aria-label="Close preview"
        >
          <X className="w-5 h-5" />
        </button>
        <CasePreview
          model={model}
          photoUrl={photo.url}
          zoom={zoom}
          offset={{ x: offset.x * scale, y: offset.y * scale }}
          size="w-[250px] sm:w-[300px]"
          onFrameSize={(f) => setScale(f.width / Math.max(1, offset.frameWidth || f.width))}
        />
        <p className="mt-6 text-[14px] text-[#4A4A4A] text-center">
          This is how your {model} case will look. Colours print a little softer than on screen.
        </p>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────────────────────
   Page: /customise/<model>
   ───────────────────────────────────────────────────────────────────────────── */
export function CustomCasePage() {
  const { modelSlug: slug } = useParams();
  const match = findModelBySlug(slug);
  const brand = match?.brand;
  const model = match?.model;
  const [photo, setPhoto] = useState(null); // { url, name, width, height }
  const [uploadError, setUploadError] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const fileInputRef = useRef(null);
  const navigate = useNavigate();
  const { addItem } = useCart();
  const { customCaseProduct: product, isLoading: productsLoading } = useProductsContext();

  useEffect(() => {
    if (!model) return;
    setPageMeta({
      title: `Custom photo case for ${model} | WrapStore`,
      description: `Upload your photo and get it printed on a tough two-layer ${model} case. Printed in Dharmapuri.`,
    });
  }, [model]);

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
    setOrderError('');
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

  const openPicker = () => fileInputRef.current?.click();

  const removePhoto = () => {
    setPhoto(null);
    resetPlacement();
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  if (!match) return <Navigate to="/customise" replace />;

  const isLowRes = photo && Math.min(photo.width, photo.height) < customCase.minRecommendedPx;

  const price = Number(product?.selling_price) || 0;
  const mrp = Number(product?.raw_mrp || product?.mrp) || 0;
  const hasPrice = price > 0;
  const percentOff = mrp > price && price > 0 ? Math.round(((mrp - price) / mrp) * 100) : 0;
  const isSoldOut =
    Boolean(product) &&
    (product.stock_status === 'OUT_OF_STOCK' || (product.available_stock ?? product.current_stock ?? 1) <= 0);
  const canOrder = Boolean(photo && hasPrice && !isSoldOut && frameSize.width > 0 && !isSubmitting);

  const orderLabel = isSubmitting
    ? 'Uploading your photo…'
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
      const msg =
        err?.message && err.message !== 'render' ? err.message : "We couldn't prepare your photo. Please try another one.";
      setOrderError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const brandLabel = BRAND_LABELS[brand] || brand;
  const whatsappHelpUrl = store.whatsappNumber
    ? `https://wa.me/${store.whatsappNumber}?text=${encodeURIComponent('Hi WrapStore, I have a question about custom printed cases.')}`
    : '';
  const toolButton =
    'inline-flex items-center gap-2 h-11 px-4 rounded-[8px] text-[14px] font-medium transition-colors cursor-pointer';

  return (
    <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 pt-5 pb-16 lg:pt-6 lg:pb-24">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex text-[13px] text-[#6B6B6B] items-center gap-2 flex-wrap">
        <Link to="/" className="hover:text-[#141414] transition-colors">Home</Link>
        <span className="text-[#C9C7C2] select-none">/</span>
        <Link to="/customise" className="hover:text-[#141414] transition-colors">Customise</Link>
        <span className="text-[#C9C7C2] select-none">/</span>
        <span>{brandLabel}</span>
        <span className="text-[#C9C7C2] select-none">/</span>
        <span className="text-[#141414]">{model.replace(/^Samsung /, '')}</span>
      </nav>

      <input
        ref={fileInputRef}
        type="file"
        accept={customCase.acceptedTypes.join(',')}
        className="sr-only"
        id="custom-photo"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {/* ── Editor ──────────────────────────────────────────────────────────── */}
      <section className="mt-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-8 lg:gap-12">
        {/* Preview */}
        <div className="lg:sticky lg:top-[96px] self-start">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-[16px] min-h-[460px] sm:min-h-[580px] lg:min-h-[640px] flex items-center justify-center py-10 transition-colors ${
              isDragOver ? 'bg-[#E4E0D8] ring-2 ring-[#141414] ring-dashed' : 'bg-[#EFECE6]'
            }`}
          >
            <CasePreview
              model={model}
              photoUrl={photo?.url}
              zoom={zoom}
              offset={offset}
              onOffsetChange={setOffset}
              onFrameSize={setFrameSize}
              onEmptyClick={openPicker}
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

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            {photo ? (
              <>
                <button type="button" onClick={() => setShowPreview(true)} className={`${toolButton} bg-white border border-[#E5E5E3] text-[#141414] hover:border-[#141414]`}>
                  <Eye className="w-4 h-4" aria-hidden="true" /> Preview
                </button>
                <button type="button" onClick={openPicker} className={`${toolButton} bg-white border border-[#E5E5E3] text-[#141414] hover:border-[#141414]`}>
                  <RefreshCw className="w-4 h-4" aria-hidden="true" /> Change
                </button>
                <button type="button" onClick={removePhoto} className={`${toolButton} bg-[#FBEDEA] text-[#B3261E] hover:bg-[#F6DDD8]`}>
                  <Trash2 className="w-4 h-4" aria-hidden="true" /> Delete
                </button>
              </>
            ) : (
              <button type="button" onClick={openPicker} className={`${toolButton} bg-[#141414] text-white hover:bg-[#2A2A2A]`}>
                <Upload className="w-4 h-4" aria-hidden="true" /> Upload photo
              </button>
            )}
          </div>

          <p className="mt-3 text-[13px] text-[#6B6B6B]">
            {photo && zoom > 1 ? (
              <span className="inline-flex items-center gap-1.5">
                <Move className="w-3.5 h-3.5" aria-hidden="true" /> Drag the photo on the case to move it.
              </span>
            ) : photo ? (
              'Zoom in to move the photo. It also wraps onto the sides.'
            ) : (
              `JPG or PNG, up to ${customCase.maxUploadMb} MB. You can also drop a photo on the case.`
            )}
          </p>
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

        {/* Details */}
        <div>
          <h1 className="type-display type-page text-[28px] sm:text-[34px] font-semibold text-[#141414] tracking-[-0.025em] leading-tight">
            Custom photo case for {model}
          </h1>
          <p className="mt-2 text-[14px] text-[#4A4A4A]">
            Not your phone?{' '}
            <Link to="/customise" className="font-medium text-[#141414] underline underline-offset-2 hover:text-[#B0521F]">
              Change model
            </Link>
          </p>

          <div className="mt-5 flex items-baseline gap-2 flex-wrap">
            {hasPrice ? (
              <>
                <span className="text-[30px] font-semibold text-[#141414] tabular-nums">{formatINR(price)}</span>
                {mrp > price && (
                  <span className="text-[16px] text-[#9A9A9A] line-through tabular-nums">{formatINR(mrp)}</span>
                )}
                {percentOff > 0 && (
                  <span className="px-2 py-0.5 rounded-[4px] bg-[#FBEDEA] text-[#B3261E] text-[13px] font-semibold">
                    {percentOff}% OFF
                  </span>
                )}
                <span className="w-full text-[12px] text-[#6B6B6B]">Inclusive of all taxes</span>
              </>
            ) : productsLoading ? (
              <span className="h-8 w-28 rounded-[6px] bg-[#EFECE6] animate-pulse" aria-hidden="true" />
            ) : (
              <span className="text-[18px] font-semibold text-[#141414]">Price coming soon</span>
            )}
          </div>

          <ul className="mt-6 space-y-2.5">
            {BULLETS.map((b) => (
              <li key={b} className="flex items-start gap-2.5 text-[15px] leading-[22px] text-[#4A4A4A]">
                <Check className="w-4 h-4 mt-[3px] text-[#141414] shrink-0" aria-hidden="true" />
                {b}
              </li>
            ))}
            <li className="flex items-start gap-2.5 text-[15px] leading-[22px] text-[#4A4A4A]">
              <Truck className="w-4 h-4 mt-[3px] text-[#141414] shrink-0" aria-hidden="true" />
              Printed in {customCase.printDays}. Tamil Nadu 2 to 4 days, other states up to 1 week.
            </li>
          </ul>

          {/* Order */}
          <button
            type="button"
            onClick={handleOrder}
            disabled={!canOrder}
            className={`mt-8 w-full h-[54px] rounded-[10px] text-[15px] font-semibold transition-colors ${
              canOrder
                ? 'bg-[#141414] text-white hover:bg-[#2A2A2A] cursor-pointer'
                : 'bg-[#E7E4DD] text-[#6B6B6B] cursor-not-allowed'
            }`}
          >
            {isSubmitting && <Loader2 className="inline w-4 h-4 mr-2 animate-spin align-[-3px]" aria-hidden="true" />}
            {orderLabel}
          </button>
          {!photo && hasPrice && !isSoldOut && (
            <p className="mt-2 text-[13px] text-[#B3261E]">Please add your photo before adding this to your bag.</p>
          )}
          {orderError && (
            <p role="alert" className="mt-2 text-[13px] text-[#B0521F]">{orderError}</p>
          )}

          <p className="mt-5 text-[12px] leading-[18px] text-[#6B6B6B]">
            By ordering, you confirm the photo is yours to use. We don't print brand logos, film or cartoon
            characters or celebrity photos, and will refund if we can't print yours.
          </p>
        </div>
      </section>

      {showPreview && photo && (
        <PreviewModal
          model={model}
          photo={photo}
          zoom={zoom}
          offset={{ ...offset, frameWidth: frameSize.width }}
          onClose={() => setShowPreview(false)}
        />
      )}

      {/* ── About the case ──────────────────────────────────────────────────── */}
      <section className="mt-20 lg:mt-24" aria-labelledby="about-case">
        <h2 id="about-case" className="type-display type-section text-[26px] sm:text-[28px] font-semibold text-[#141414] tracking-[-0.02em]">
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
