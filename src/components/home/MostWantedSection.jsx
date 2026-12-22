import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatINR } from '../../lib/currency';
import { prefersReducedMotion } from '../../lib/motion';
import { useMostWanted } from '../../lib/mostWanted';
import { LINEUP_SIZE, isSoldOut, standHeightCm } from '../../../shared/mostWanted.js';
import { OfferBadge } from '../offers/OfferUI';
import './MostWantedSection.css';

const STEP_MS = 2800;
// The walk-in and camera flash play once per visit, not every time the home page is reopened
let entrancePlayed = false;

/**
 * Hand-picked products standing in a police line-up. One steps forward at a
 * time: on a timer or under the pointer on desktop, by swiping on mobile.
 */
export function MostWantedLineup({ title, tagline, picks }) {
  const sectionRef = useRef(null);
  const rowRef = useRef(null);
  const lampRef = useRef(null);
  const lineup = picks.slice(0, LINEUP_SIZE);
  const count = lineup.length;

  const [active, setActive] = useState(0);
  // wait: off stage, dark: walking in, live: line-up running
  const [phase, setPhase] = useState(() => (entrancePlayed || prefersReducedMotion() ? 'live' : 'wait'));
  const [flash, setFlash] = useState(false);
  const [inView, setInView] = useState(false);
  const [held, setHeld] = useState(false);

  const current = Math.min(active, count - 1);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || !('IntersectionObserver' in window)) {
      setPhase('live');
      return undefined;
    }
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (phase === 'wait' && inView) setPhase('dark');
  }, [phase, inView]);

  useEffect(() => {
    if (phase !== 'dark') return undefined;
    const t = setTimeout(() => {
      entrancePlayed = true;
      setFlash(true);
      setPhase('live');
    }, 1300);
    return () => clearTimeout(t);
  }, [phase]);

  const canSwipe = () => {
    const row = rowRef.current;
    return Boolean(row && row.scrollWidth > row.clientWidth + 4);
  };

  // Lamp follows the active case
  const aim = useCallback(() => {
    const section = sectionRef.current;
    const card = rowRef.current?.children[current];
    if (!section || !card || !lampRef.current) return;
    const c = card.getBoundingClientRect();
    lampRef.current.style.setProperty('--x', `${c.left + c.width / 2 - section.getBoundingClientRect().left}px`);
  }, [current]);

  useEffect(() => {
    aim();
    window.addEventListener('resize', aim);
    return () => window.removeEventListener('resize', aim);
  }, [aim, phase, count]);

  useEffect(() => {
    if (phase !== 'live' || !inView || held || count < 2 || prefersReducedMotion()) return undefined;
    const t = setInterval(() => {
      if (!canSwipe()) setActive((i) => (Math.min(i, count - 1) + 1) % count);
    }, STEP_MS);
    return () => clearInterval(t);
  }, [phase, inView, held, count]);

  const handleScroll = () => {
    const row = rowRef.current;
    if (!canSwipe()) return;
    setActive(Math.round((row.scrollLeft / (row.scrollWidth - row.clientWidth)) * (count - 1)));
    aim();
  };

  const stepForward = (i) => {
    setHeld(true);
    setActive(i);
  };

  if (count === 0) return null;

  return (
    <section
      ref={sectionRef}
      aria-label={title}
      className={`mw mw-${phase} ${flash ? 'mw-flash' : ''} select-none`}
    >
      <div className={`mw-siren ${inView ? 'mw-siren-on' : ''}`} aria-hidden="true" />
      <div className="mw-in">
        <h2 className="type-display mw-title">{title}</h2>
        {tagline && <p className="mw-tagline">{tagline}</p>}

        <div className="mw-wall">
          <div className="mw-floor" />
          <div className="mw-lamp" ref={lampRef}><i /></div>
          <div aria-hidden="true">
            <span className="mw-tick mw-tick-l" />
            <span className="mw-tick mw-tick-r" />
            {[5, 10, 15].map((h) => (
              <div key={h} className="mw-rule" style={{ '--h': h }}>
                <b>{h}<em> cm</em></b>
                <b>{h}<em> cm</em></b>
              </div>
            ))}
          </div>

          <div className="mw-row" ref={rowRef} onScroll={handleScroll} onMouseLeave={() => setHeld(false)}>
            {lineup.map(({ product, cutoutUrl }, i) => {
              const mrp = product.mrp || 0;
              return (
                <Link
                  key={product.id}
                  to={`/product/${product.id}`}
                  className={`mw-c ${phase === 'live' && i === current ? 'mw-on' : ''}`}
                  style={{ '--i': i }}
                  title={product.name}
                  onPointerEnter={(e) => e.pointerType === 'mouse' && stepForward(i)}
                  onFocus={(e) => e.currentTarget.matches(':focus-visible') && stepForward(i)}
                  onBlur={() => setHeld(false)}
                >
                  <span className="mw-ph">
                    <span className="mw-no" aria-hidden="true">{i + 1}</span>
                    <img
                      src={cutoutUrl || product.image_url}
                      alt=""
                      loading="lazy"
                      draggable="false"
                      className={cutoutUrl ? 'mw-cut' : 'mw-framed'}
                      style={cutoutUrl ? { '--h': standHeightCm(product) } : undefined}
                    />
                  </span>
                  <span className="mw-tx block">
                    <span className="mw-plate">
                      <span className="mw-name">{product.name}</span>
                      <span className="mw-price">
                        {formatINR(product.selling_price)}
                        {mrp > product.selling_price && <s>{formatINR(mrp)}</s>}
                      </span>
                      <span className="mw-tag">
                        {isSoldOut(product) ? <span className="mw-sold">Sold out</span> : <OfferBadge product={product} />}
                      </span>
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        <Link to="/most-wanted" className="mw-all">View all</Link>
      </div>
    </section>
  );
}

/** Renders nothing until picks exist, so an empty or switched-off section leaves no gap. */
export function MostWantedSection() {
  const { title, tagline, picks } = useMostWanted();
  if (picks.length === 0) return null;
  return <MostWantedLineup title={title} tagline={tagline} picks={picks} />;
}

export default MostWantedSection;
