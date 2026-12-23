import React from 'react';

/* ─────────────────────────────────────────────────────────────────────────────
   Glass-back case with a black bumper frame (iPhone 17), drawn as SVG.
   Both layers share one coordinate system: the whole case is 830 x 1705.
   GlassCaseFrame sits behind the printed face, GlassCaseOverlay on top of it.
   ───────────────────────────────────────────────────────────────────────────── */
const VIEW_BOX = '0 0 830 1705';

/** Printed face inside the frame. Same box as GLASS_FACE_STYLE in CustomCasePage. */
const FACE = { x: 16, y: 19, width: 798, height: 1667, rx: 124.5 };

export function GlassCaseFrame() {
  return (
    <svg viewBox={VIEW_BOX} className="absolute inset-0 w-full h-full overflow-visible pointer-events-none" aria-hidden="true">
      <defs>
        <linearGradient id="glass-frame-edge" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8A8A8A" />
          <stop offset="0.12" stopColor="#6A6A6A" />
          <stop offset="0.85" stopColor="#5C5C5C" />
          <stop offset="1" stopColor="#1A1A1A" />
        </linearGradient>
        <filter id="glass-frame-shadow" x="-30%" y="-200%" width="160%" height="500%">
          <feGaussianBlur stdDeviation="20 13" />
        </filter>
      </defs>

      {/* Contact shadow, as if standing on a table */}
      <ellipse cx="415" cy="1690" rx="425" ry="26" fill="#000" opacity="0.36" filter="url(#glass-frame-shadow)" />

      {/* Seen from the back: volume keys on the right, side button on the left */}
      <g fill="#2B2B2B" stroke="#6A6A6A" strokeWidth="2">
        <rect x="-9" y="541" width="24" height="135" rx="8" />
        <rect x="815" y="251" width="24" height="139" rx="8" />
        <rect x="815" y="443" width="24" height="213" rx="8" />
      </g>
      {/* Ribbed grip along the lower sides */}
      <g stroke="#3A3A3A" strokeWidth="6" strokeDasharray="4 3">
        <path d="M0.5 703V1483" />
        <path d="M829.5 703V1483" />
      </g>

      <rect width="830" height="1705" rx="140" fill="#0B0B0B" />
      <rect x="2.5" y="2.5" width="825" height="1700" rx="137.5" fill="none" stroke="url(#glass-frame-edge)" strokeWidth="5" />
      <rect x="6.5" y="6.5" width="817" height="1692" rx="133.5" fill="none" stroke="#3D3D3D" strokeWidth="4" />
      {/* Charging port opening */}
      <path d="M352 1705l8-10h110l8 10z" fill="#5A5A5A" />
    </svg>
  );
}

/** Slanted window-light streaks: [x1, y1, x2, y2, thickness] */
const STREAKS = [
  [467, 355, 602, 295, 18],
  [458, 398, 582, 341, 18],
  [650, 268, 782, 207, 17],
  [650, 306, 782, 249, 17],
  [190, 488, 335, 421, 18],
  [192, 523, 323, 461, 18],
  [16, 564, 153, 505, 16],
  [16, 604, 148, 543, 16],
  [305, 560, 595, 435, 16],
  [305, 598, 590, 475, 9],
  [310, 628, 580, 508, 10],
  [185, 621, 288, 573, 14],
  [190, 645, 288, 603, 14],
  [200, 673, 288, 635, 12],
];

function Lens({ cx, cy }) {
  return (
    <g>
      <circle cx={cx + 6} cy={cy + 10} r="90" fill="#000" opacity="0.35" />
      <circle cx={cx} cy={cy} r="87" fill="url(#glass-lens-ring)" />
      <circle cx={cx} cy={cy} r="77" fill="#1D1D1D" stroke="#050505" strokeWidth="4" />
      <circle cx={cx} cy={cy} r="42" fill="url(#glass-lens-core)" />
      <circle cx={cx - 5} cy={cy - 4} r="18" fill="#141414" />
      <ellipse cx={cx - 8} cy={cy - 6} rx="10" ry="6" fill="#fff" opacity="0.5" transform={`rotate(-35 ${cx - 8} ${cy - 6})`} />
      <circle cx={cx + 9} cy={cy + 9} r="4.5" fill="#fff" opacity="0.45" />
    </g>
  );
}

export function GlassCaseOverlay({ hasPhoto = false }) {
  return (
    <svg viewBox={VIEW_BOX} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
      <defs>
        <clipPath id="glass-face-clip">
          <rect {...FACE} />
        </clipPath>
        <linearGradient id="glass-pill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3A3A3A" />
          <stop offset="0.45" stopColor="#272727" />
          <stop offset="1" stopColor="#0C0C0C" />
        </linearGradient>
        <linearGradient id="glass-lens-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3C3C3C" />
          <stop offset="0.5" stopColor="#1F1F1F" />
          <stop offset="1" stopColor="#343434" />
        </linearGradient>
        <radialGradient id="glass-lens-core" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#161616" />
          <stop offset="0.55" stopColor="#242424" />
          <stop offset="1" stopColor="#4A4A4A" />
        </radialGradient>
        <radialGradient id="glass-flash" cx="0.5" cy="0.55" r="0.55">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.25" stopColor="#E2E2E2" />
          <stop offset="0.7" stopColor="#D2D2D2" />
          <stop offset="1" stopColor="#EDEDED" />
        </radialGradient>
      </defs>

      {/* Reflections: softer over a photo so the colours stay true */}
      <g clipPath="url(#glass-face-clip)" fill="#fff" opacity={hasPhoto ? 0.3 : 1}>
        <path d="M16 19H375L383 303L16 483Z" opacity="0.6" />
        <path d="M440 19H690L743 128L440 278Z" opacity="0.6" />
        <path d="M675 373L814 288V643L690 723Z" opacity="0.3" />
        <path d="M16 718L140 668V853L16 913Z" opacity="0.25" />
        <path d="M140 868L625 663V823L140 1000Z" opacity="0.16" />
        {STREAKS.map(([x1, y1, x2, y2, t]) => (
          <path key={`${x1}-${y1}`} d={`M${x1} ${y1}L${x2} ${y2}V${y2 + t}L${x1} ${y1 + t}Z`} opacity="0.5" />
        ))}
      </g>

      {/* Camera pill */}
      <rect x="50" y="45" width="237" height="457" rx="118.5" fill="#fff" stroke="#BDBDBD" strokeWidth="2" opacity={hasPhoto ? 0.55 : 1} />
      <rect x="55" y="50" width="227" height="446" rx="113.5" fill="url(#glass-pill)" />
      <rect x="57" y="52" width="223" height="442" rx="111.5" fill="none" stroke="#6A6A6A" strokeWidth="2" opacity="0.6" />
      <Lens cx={171} cy={167} />
      <Lens cx={171} cy={370} />
      <circle cx="250" cy="273" r="10" fill="#050505" />

      {/* Flash */}
      <circle cx="356" cy="266" r="39" fill="#8C8C8C" />
      <circle cx="357.5" cy="268" r="37.5" fill="url(#glass-flash)" />
      <circle cx="356" cy="268" r="17" fill="none" stroke="#fff" strokeWidth="3" opacity="0.55" />
    </svg>
  );
}
