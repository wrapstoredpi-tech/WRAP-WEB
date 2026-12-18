import React from 'react';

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

export function CameraCutout({ layout }) {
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
