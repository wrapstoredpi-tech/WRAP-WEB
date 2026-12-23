import React, { useId } from 'react';
import { CASE_WIDTH } from '../../config/caseShapes';
import { GlassCaseCamera } from './GlassCaseCamera';

/* ─────────────────────────────────────────────────────────────────────────────
   Glass-back case with a black bumper frame, drawn as SVG from a caseShapes entry.
   GlassCaseFrame sits behind the printed face, GlassCaseOverlay on top of it.
   ───────────────────────────────────────────────────────────────────────────── */

// Several cases can be on one page, so each needs its own SVG ids.
const useSvgId = () => `case-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

export function GlassCaseFrame({ shape }) {
  const uid = useSvgId();
  const { height: h, radius, left, right, grip } = shape;
  const key = ([top, bottom], x) => <rect key={`${x}-${top}`} x={x} y={top} width="24" height={bottom - top} rx="8" />;
  return (
    <svg viewBox={`0 0 ${CASE_WIDTH} ${h}`} className="absolute inset-0 w-full h-full overflow-visible pointer-events-none" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}-edge`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8A8A8A" />
          <stop offset="0.12" stopColor="#6A6A6A" />
          <stop offset="0.85" stopColor="#5C5C5C" />
          <stop offset="1" stopColor="#1A1A1A" />
        </linearGradient>
        <filter id={`${uid}-shadow`} x="-30%" y="-200%" width="160%" height="500%">
          <feGaussianBlur stdDeviation="20 13" />
        </filter>
      </defs>

      {/* Contact shadow, as if standing on a table */}
      <ellipse cx="415" cy={h - 15} rx="425" ry="26" fill="#000" opacity="0.36" filter={`url(#${uid}-shadow)`} />

      {/* Side keys */}
      <g fill={grip ? '#2B2B2B' : '#0B0B0B'} stroke={grip ? '#6A6A6A' : '#0B0B0B'} strokeWidth="2">
        {left.map((k) => key(k, -9))}
        {right.map((k) => key(k, CASE_WIDTH - 15))}
      </g>
      {/* Ribbed grip along the lower sides */}
      {grip && (
        <g stroke="#3A3A3A" strokeWidth="6" strokeDasharray="4 3">
          <path d={`M0.5 703V${h - 222}`} />
          <path d={`M829.5 703V${h - 222}`} />
        </g>
      )}

      <rect width={CASE_WIDTH} height={h} rx={radius} fill="#0B0B0B" />
      {grip && (
        <>
          <rect x="2.5" y="2.5" width="825" height={h - 5} rx={radius - 2.5} fill="none" stroke={`url(#${uid}-edge)`} strokeWidth="5" />
          <rect x="6.5" y="6.5" width="817" height={h - 13} rx={radius - 6.5} fill="none" stroke="#3D3D3D" strokeWidth="4" />
          {/* Charging port opening */}
          <path d={`M352 ${h}l8-10h110l8 10z`} fill="#5A5A5A" />
        </>
      )}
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

export function GlassCaseOverlay({ shape, hasPhoto = false }) {
  const uid = useSvgId();
  const { height: h, radius, edge: [side, top, bottom], glare } = shape;
  return (
    <svg viewBox={`0 0 ${CASE_WIDTH} ${h}`} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
      <defs>
        <clipPath id={`${uid}-face`}>
          <rect x={side} y={top} width={CASE_WIDTH - side * 2} height={h - top - bottom} rx={radius - side} />
        </clipPath>
      </defs>

      {/* Reflections: softer over a photo so the colours stay true */}
      <g clipPath={`url(#${uid}-face)`}>
        <g transform={`translate(${glare[0]} ${glare[1]})`} fill="#fff" opacity={hasPhoto ? 0.3 : 1}>
          <path d="M-20 -20H374L383 303L-20 500Z" opacity="0.6" />
          <path d="M440 -20H670L743 128L440 278Z" opacity="0.6" />
          <path d="M675 373L850 266V622L690 723Z" opacity="0.3" />
          <path d="M-20 733L140 668V853L-20 930Z" opacity="0.25" />
          <path d="M140 868L625 663V823L140 1000Z" opacity="0.16" />
          {STREAKS.map(([x1, y1, x2, y2, t]) => (
            <path key={`${x1}-${y1}`} d={`M${x1} ${y1}L${x2} ${y2}V${y2 + t}L${x1} ${y1 + t}Z`} opacity="0.5" />
          ))}
        </g>
      </g>

      <GlassCaseCamera type={shape.camera} uid={uid} hasPhoto={hasPhoto} />
    </svg>
  );
}
