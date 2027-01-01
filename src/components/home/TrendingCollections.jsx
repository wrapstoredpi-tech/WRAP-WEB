import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { formatINR } from '../../lib/currency';
import { prefersReducedMotion } from '../../lib/motion';
import { readBackdrop } from '../../lib/photoBackdrop';
import './TrendingCollections.css';

const FALLBACK_PHOTO = '/subcategories/iphone.jpg';

/**
 * The uploaded photo, untouched. A studio photo stays whole at the top and its plain
 * backdrop carries on under the label; any other photo fills the card.
 */
function CollectionPhoto({ src }) {
  // The backdrop can only be read from a photo loaded with CORS; showing it matters more, so step down on error
  const [attempt, setAttempt] = useState(0);
  const [backdrop, setBackdrop] = useState(null);

  return (
    <span className={`trend-photo${backdrop ? ' trend-whole' : ''}`} style={{ background: backdrop || undefined }}>
      <img
        key={attempt}
        crossOrigin={attempt === 0 ? 'anonymous' : undefined}
        loading="lazy"
        decoding="async"
        src={attempt === 2 ? FALLBACK_PHOTO : src}
        alt=""
        draggable={false}
        onLoad={(e) => {
          try {
            setBackdrop(readBackdrop(e.currentTarget));
          } catch {
            // Not readable: the photo fills the card
          }
        }}
        onError={() => setAttempt((n) => Math.min(n + 1, 2))}
      />
    </span>
  );
}

/** Trending collections as a row of tall photo cards with a floating label. */
export function TrendingCollections({ collections, onSelect }) {
  const rowRef = useRef(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const start = row.scrollLeft < 8;
    const end = row.scrollLeft > row.scrollWidth - row.clientWidth - 8;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, collections.length]);

  const step = (direction) => {
    const row = rowRef.current;
    row?.scrollBy({
      left: direction * row.clientWidth * 0.7,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return (
    <div role="region" aria-label="Trending collections" className="trend">
      <div className="trend-head">
        <h2 className="type-display type-section">Trending collections</h2>
        {!(edges.start && edges.end) && (
          <div className="trend-arrows">
            <button type="button" onClick={() => step(-1)} disabled={edges.start} aria-label="Previous collections">
              <ArrowLeft size={18} />
            </button>
            <button type="button" onClick={() => step(1)} disabled={edges.end} aria-label="Next collections">
              <ArrowRight size={18} />
            </button>
          </div>
        )}
      </div>
      <div ref={rowRef} className="trend-row" onScroll={measure}>
        {collections.map((collection) => (
          <Link
            key={collection.slug}
            to={`/collection/${collection.slug}`}
            className="trend-card"
            aria-label={`${collection.name} collection, from ${formatINR(collection.minPrice)}`}
            draggable={false}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onSelect(collection);
            }}
          >
            <CollectionPhoto key={collection.image} src={collection.image} />
            <span className="trend-label">
              <span>
                <span className="trend-name">{collection.name}</span>
                <span className="trend-price">From {formatINR(collection.minPrice)}</span>
              </span>
              <span className="trend-go" aria-hidden="true">
                <ArrowRight size={18} />
              </span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export default TrendingCollections;
