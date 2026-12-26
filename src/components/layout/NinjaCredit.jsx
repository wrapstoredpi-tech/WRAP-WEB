import React, { useEffect, useRef } from 'react';
import { mountNinjaCredit } from '../../lib/ninjaCredit';
import './NinjaCredit.css';

const URL = 'https://www.pixelint.in';

// Three copies of one line: "real" holds the link and sets the size,
// the two "v" copies are drawn as its top and bottom halves so the ninja can cut it.
function Line({ real }) {
  return (
    <p className={`nc-tx ${real ? 'nc-real' : 'nc-v'}`} aria-hidden={real ? undefined : 'true'}>
      Built with precision from{' '}
      <a href={URL} target="_blank" rel="noopener noreferrer" tabIndex={real ? undefined : -1}>
        pixelint
      </a>
    </p>
  );
}

export function NinjaCredit() {
  const box = useRef(null);
  useEffect(() => mountNinjaCredit(box.current), []);
  return (
    <div className="nc-row">
      <div className="nc" ref={box}>
        <Line real />
        <Line />
        <Line />
        <svg className="nc-play" />
      </div>
    </div>
  );
}

export default NinjaCredit;
