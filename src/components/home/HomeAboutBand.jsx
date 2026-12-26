import React, { useEffect, useRef, useState } from 'react';
import { store } from '../../config/store';
import './HomeAboutBand.css';

/** Hour of the day in India (UTC+5:30) as a decimal, whatever the visitor's time zone. */
function indiaHour(now = new Date()) {
  return (now.getUTCHours() + now.getUTCMinutes() / 60 + 5.5) % 24;
}

/** 21 -> "9 PM" */
function clockLabel(hour) {
  return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

/**
 * About WrapStore band. In shop hours the lights in the photo are on and
 * "Get directions" leads; after hours only the sign is lit and WhatsApp leads.
 * The room starts dark and lights up once the band scrolls into view.
 */
export function HomeAboutBand() {
  const { openHour, closeHour } = store;
  const [hour, setHour] = useState(indiaHour);
  const [inView, setInView] = useState(() => typeof window === 'undefined' || !('IntersectionObserver' in window));
  const photoRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(() => setHour(indiaHour()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (inView || !photoRef.current) return undefined;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && setInView(true), { threshold: 0.4 });
    io.observe(photoRef.current);
    return () => io.disconnect();
  }, [inView]);

  const isOpen = hour >= openHour && hour < closeHour;
  const status = isOpen
    ? `Open now, until ${clockLabel(closeHour)}`
    : `Closed now, opens ${clockLabel(openHour)}${hour >= closeHour ? ' tomorrow' : ''}`;

  const directions = { href: store.mapsUrl, text: 'Get directions' };
  const whatsapp = { href: store.whatsappUrl, text: 'WhatsApp us' };
  const actions = isOpen ? [directions, whatsapp] : [whatsapp, directions];

  return (
    <section
      aria-label="About WrapStore"
      className={`about-band select-none ${isOpen ? 'open' : ''} ${isOpen && inView ? 'lit' : ''}`}
    >
      <div className="about-pic" ref={photoRef}>
        <img src="/about/store-lights-off.webp" alt="Inside WrapStore on Railway Station Road, Dharmapuri" loading="lazy" />
        {isOpen && (
          <>
            <img className="about-l1" src="/about/store-lights-on.webp" alt="" loading="lazy" />
            <img className="about-l2" src="/about/store-lights-on.webp" alt="" loading="lazy" />
          </>
        )}
      </div>

      <div className="about-txt">
        <div className="about-now">
          <i />
          <span>{status}</span>
        </div>
        <h2>Your iPhone deserves more than just a case.</h2>
        <p>
          WrapStore is a mobile accessories store on Railway Station Road, Dharmapuri, with durable cases and
          certified charging gear to fit your exact phone.
        </p>
        <div className="about-btns">
          {actions.map(({ href, text }) => (
            <a key={text} href={href} target="_blank" rel="noopener noreferrer">
              {text}
            </a>
          ))}
        </div>
        <a className="about-call" href={`tel:${store.phoneTel}`}>
          <span>Call us</span>
          <span>{store.phoneDisplay}</span>
        </a>
      </div>
    </section>
  );
}

export default HomeAboutBand;
