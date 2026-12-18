// Storefront motion helpers: scroll reveal, header show event, fly to bag.
// Everything here is skipped when the visitor has reduced motion switched on.

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Scroll reveal. Section headings (.type-section) rise into place and any
 * element marked data-reveal fades up, staggered in reading order.
 * Content is only hidden once this has run (html.motion-ready), so the page
 * still shows everything if JS or IntersectionObserver is unavailable.
 */
export function initScrollReveal() {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window) || prefersReducedMotion()) return;
  if (document.documentElement.classList.contains('motion-ready')) return;
  document.documentElement.classList.add('motion-ready');

  const SELECTOR = '[data-reveal], .type-section';
  const seen = new WeakSet();
  // A heading is clipped to nothing until revealed, which IntersectionObserver
  // reads as not visible, so headings are watched through their parent.
  const proxyFor = new WeakMap();

  const io = new IntersectionObserver(
    (entries) => {
      let i = 0;
      entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)
        .forEach((e) => {
          io.unobserve(e.target);
          const el = proxyFor.get(e.target) || e.target;
          const delay = el.classList.contains('type-section') ? 0 : Math.min(i++, 6) * 70;
          if (delay) {
            el.style.setProperty('--reveal-delay', `${delay}ms`);
            // drop the delay afterwards so hover transitions are not held back
            setTimeout(() => el.style.removeProperty('--reveal-delay'), delay + 900);
          }
          el.setAttribute('data-revealed', '');
        });
    },
    { threshold: 0.12, rootMargin: '0px 0px -5% 0px' }
  );

  const scan = () => {
    document.querySelectorAll(SELECTOR).forEach((el) => {
      if (seen.has(el) || el.hasAttribute('data-revealed')) return;
      seen.add(el);
      if (el.classList.contains('type-section') && el.parentElement) {
        proxyFor.set(el.parentElement, el);
        io.observe(el.parentElement);
      } else {
        io.observe(el);
      }
    });
  };

  let queued = false;
  const queueScan = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      scan();
    });
  };

  scan();
  // lets iOS Safari show :active press states on tap
  document.addEventListener('touchstart', () => {}, { passive: true });
  new MutationObserver(queueScan).observe(document.body, { childList: true, subtree: true });
}

function visibleBagIcon() {
  const links = document.querySelectorAll('[data-site-header] a[href="/cart"]');
  for (const a of links) {
    const r = a.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return a;
  }
  return null;
}

function visibleImage(source) {
  if (source && source.getBoundingClientRect) return source;
  const imgs = document.querySelectorAll('[data-fly-source]');
  for (const img of imgs) {
    const r = img.getBoundingClientRect();
    if (r.width > 80 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight) return img;
  }
  return null;
}

/**
 * Shrinks a copy of the product photo along an arc into the header bag icon,
 * then bounces the bag. Resolves when the flight lands (or at once if motion
 * is off or nothing can be found), so callers can open the bag sheet after.
 */
export function flyToBag(source) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || prefersReducedMotion()) return resolve();
    const img = visibleImage(source);
    const header = document.querySelector('[data-site-header]');
    if (!img || !header) return resolve();

    // bring a tucked-away header back so the bag is on screen
    const wasTucked = header.hasAttribute('data-tucked');
    window.dispatchEvent(new Event('wrapstore:show-header'));

    const bag = visibleBagIcon();
    if (!bag || typeof img.animate !== 'function') return resolve();

    const a = img.getBoundingClientRect();
    const b = bag.getBoundingClientRect();
    const bagTop = wasTucked ? b.top + header.offsetHeight : b.top;
    const size = Math.min(a.width, a.height, 320);
    const startX = a.left + a.width / 2 - size / 2;
    const startY = a.top + a.height / 2 - size / 2;
    const dx = b.left + b.width / 2 - (startX + size / 2);
    const dy = bagTop + b.height / 2 - (startY + size / 2);

    const ghost = document.createElement('img');
    ghost.src = img.currentSrc || img.src;
    ghost.alt = '';
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, {
      position: 'fixed',
      left: `${startX}px`,
      top: `${startY}px`,
      width: `${size}px`,
      height: `${size}px`,
      objectFit: 'cover',
      borderRadius: '16px',
      zIndex: '9999',
      pointerEvents: 'none',
      boxShadow: '0 18px 40px -16px rgba(0,0,0,.45)',
      willChange: 'transform, opacity',
    });
    document.body.appendChild(ghost);

    const anim = ghost.animate(
      [
        { transform: 'translate(0,0) scale(1)', opacity: 1, borderRadius: '16px' },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.25 - 70}px) scale(.42)`, opacity: 1, borderRadius: '40%', offset: 0.45 },
        { transform: `translate(${dx}px, ${dy}px) scale(.05)`, opacity: 0.5, borderRadius: '50%' },
      ],
      { duration: 750, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' }
    );

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      ghost.remove();
      window.dispatchEvent(new Event('wrapstore:bag-bump'));
      resolve();
    };
    anim.onfinish = finish;
    anim.oncancel = finish;
    setTimeout(finish, 1200);
  });
}

