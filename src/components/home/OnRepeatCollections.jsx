import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { prefersReducedMotion } from '../../lib/motion';
import { houseColours, readSleeve } from '../../lib/sleeveColours';
import './OnRepeatCollections.css';

const FALLBACK_PHOTO = '/subcategories/iphone.jpg';
const FONT = '"Bebas Neue"';

/** Largest title size (in % of the sleeve width) that keeps the name on one line. */
function titleSize(name) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `100px ${FONT}, sans-serif`;
  return Math.min(16.5, (88.5 / ctx.measureText(name.toUpperCase()).width) * 100);
}

/** The uploaded photo, untouched. onRead gets its colours and backdrop once it has loaded. */
function SleevePhoto({ src, backdrop, onRead }) {
  // Colours can only be read from a photo loaded with CORS; showing it matters more, so step down on error
  const [attempt, setAttempt] = useState(0);
  const failed = attempt === 2;

  return (
    <span className={`rec-pic${backdrop ? '' : ' rec-cover'}${backdrop?.flushRight ? ' rec-flush' : ''}`}>
      <i style={{ background: backdrop?.left }} />
      <img
        key={attempt}
        className="rec-art"
        crossOrigin={attempt === 0 ? 'anonymous' : undefined}
        loading="lazy"
        decoding="async"
        src={failed ? FALLBACK_PHOTO : src}
        alt=""
        onLoad={(e) => {
          try {
            onRead(readSleeve(e.currentTarget));
          } catch {
            // Not readable: the photo covers the space and the sleeve keeps its house colour
          }
        }}
        onError={() => setAttempt((n) => Math.min(n + 1, 2))}
      />
      <i style={{ background: backdrop?.right }} />
    </span>
  );
}

function RecordSleeve({ collection, index, isOn, fontsReady, onSelect, onHover, onLeave }) {
  const { name, slug, image, minPrice } = collection;
  const [read, setRead] = useState(null);
  const [sleeve, ink, vinyl] = read?.colours || houseColours(index);
  const size = React.useMemo(() => titleSize(name), [name, fontsReady]);

  return (
    <Link
      to={`/collection/${slug}`}
      className={`rec-item${isOn ? ' rec-on' : ''}`}
      style={{ '--sleeve': sleeve, '--ink': ink, '--vinyl': vinyl }}
      aria-label={`${name} collection, from ${formatINR(minPrice)}`}
      draggable={false}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        onSelect(collection);
      }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && onHover(index)}
      onFocus={(e) => e.currentTarget.matches(':focus-visible') && onHover(index)}
      onBlur={onLeave}
    >
      <span className="rec-sleeve">
        <span className="rec-disc">
          <img src="/records/groove.webp" alt="" loading="lazy" />
          <span className="rec-label">
            <img src="/records/logo.svg" alt="" loading="lazy" />
          </span>
        </span>
        <span className="rec-front">
          <span className="rec-finish" />
          <span className="rec-title" style={{ fontSize: `${size}cqw` }}>{name}</span>
          <SleevePhoto key={image} src={image} backdrop={read?.backdrop} onRead={setRead} />
        </span>
      </span>
      <span className="rec-caption">
        <span>From {formatINR(minPrice)}</span>
        <span className="rec-cta" aria-hidden="true">Shop now</span>
      </span>
    </Link>
  );
}

/**
 * Trending collections as albums on a shelf. The record of the one you are on
 * (scrolled to, hovered or focused) rises out of its sleeve and plays.
 */
export function OnRepeatCollections({ collections, onSelect }) {
  const sectionRef = useRef(null);
  const rowRef = useRef(null);
  const [started, setStarted] = useState(false);
  const [nearest, setNearest] = useState(0);
  const [hovered, setHovered] = useState(-1);
  const [edges, setEdges] = useState({ start: true, end: false });
  const [fontsReady, setFontsReady] = useState(false);
  const count = collections.length;
  const active = hovered >= 0 && hovered < count ? hovered : nearest;

  useEffect(() => {
    let live = true;
    document.fonts?.load(`100px ${FONT}`).then(() => live && setFontsReady(true), () => {});
    return () => {
      live = false;
    };
  }, []);

  // The first record waits until the shelf is on screen
  useEffect(() => {
    if (!('IntersectionObserver' in window)) {
      setStarted(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setStarted(true);
        io.disconnect();
      },
      { threshold: 0.3 }
    );
    io.observe(sectionRef.current);
    return () => io.disconnect();
  }, []);

  const measure = useCallback(() => {
    const row = rowRef.current;
    const items = row ? [...row.children] : [];
    if (!items.length) return;
    const max = row.scrollWidth - row.clientWidth;
    const width = items[0].offsetWidth;
    const pad = items[0].offsetLeft;
    // The focus point slides from the first sleeve to the last, so every record gets its turn
    const progress = max > 0 ? row.scrollLeft / max : 0;
    const focus = row.scrollLeft + pad + width / 2 + progress * (row.clientWidth - 2 * pad - width);
    const distance = (el) => Math.abs(el.offsetLeft + width / 2 - focus);
    setNearest(items.reduce((best, el, i) => (distance(el) < distance(items[best]) ? i : best), 0));
    const start = row.scrollLeft < 8;
    const end = row.scrollLeft > max - 8;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, count]);

  const clearHover = useCallback(() => setHovered(-1), []);

  const step = (direction) => {
    const row = rowRef.current;
    if (!row || count < 2) return;
    clearHover();
    const [a, b] = row.children;
    row.scrollBy({
      left: direction * (b.offsetLeft - a.offsetLeft) * 2,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <div ref={sectionRef} role="region" aria-label="Trending collections" className="rec">
      <div className="rec-head">
        <div>
          <h2>On repeat</h2>
          <p>Trending collections</p>
        </div>
        {!(edges.start && edges.end) && (
          <div className="rec-arrows">
            <button type="button" onClick={() => step(-1)} disabled={edges.start} aria-label="Previous collections">
              <ArrowLeft strokeWidth={1.75} />
            </button>
            <button type="button" onClick={() => step(1)} disabled={edges.end} aria-label="Next collections">
              <ArrowRight strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
      <div ref={rowRef} className="rec-row" onScroll={measure} onPointerLeave={clearHover}>
        {collections.map((col, i) => (
          <RecordSleeve
            key={col.slug}
            collection={col}
            index={i}
            isOn={started && i === active}
            fontsReady={fontsReady}
            onSelect={onSelect}
            onHover={setHovered}
            onLeave={clearHover}
          />
        ))}
      </div>
    </div>
  );
}

export default OnRepeatCollections;
