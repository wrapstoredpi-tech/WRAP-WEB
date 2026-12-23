import React from 'react';

/* ─────────────────────────────────────────────────────────────────────────────
   Cameras for the glass case. Coordinates are in case units (see caseShapes.js).
   ───────────────────────────────────────────────────────────────────────────── */

/** Round lens: bezel ring, glass, tinted iris and two small highlights. */
function Lens({
  uid,
  cx,
  cy,
  r, // glass radius
  ring = 0, // bezel width around the glass
  ringFill = `url(#${uid}-ring)`,
  rim, // thin line around the bezel
  glass = '#0A0A0C',
  iris = `url(#${uid}-iris)`,
  irisR = r * 0.52,
  coreR = r * 0.24,
  shadow = 0,
}) {
  return (
    <g>
      {shadow > 0 && <circle cx={cx + shadow} cy={cy + shadow * 1.2} r={r + ring} fill="#000" opacity="0.55" filter={`url(#${uid}-soft)`} />}
      {ring > 0 && <circle cx={cx} cy={cy} r={r + ring} fill={ringFill} stroke={rim} strokeWidth={rim ? 2.5 : 0} />}
      <circle cx={cx} cy={cy} r={r} fill={glass} stroke="#030303" strokeWidth="3" />
      <circle cx={cx} cy={cy} r={irisR} fill={iris} />
      <circle cx={cx} cy={cy} r={coreR} fill="#101014" opacity="0.8" />
      <ellipse cx={cx - coreR * 0.45} cy={cy - coreR * 0.45} rx={coreR * 0.5} ry={coreR * 0.32} fill="#fff" opacity="0.6" transform={`rotate(-35 ${cx - coreR * 0.45} ${cy - coreR * 0.45})`} />
      <circle cx={cx + coreR * 0.5} cy={cy + coreR * 0.55} r={coreR * 0.24} fill="#fff" opacity="0.5" />
    </g>
  );
}

function Flash({ uid, cx, cy, r, warm = false, rim = '#8C8C8C' }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r + 2} fill={rim} />
      <circle cx={cx + 0.8} cy={cy + 1} r={r} fill={`url(#${uid}-${warm ? 'flash-warm' : 'flash'})`} />
    </g>
  );
}

/** White lip of the cut-out, showing around a dark camera plate. */
function Lip({ x, y, width, height, rx, hasPhoto }) {
  return (
    <rect
      x={x - 5} y={y - 4} width={width + 10} height={height + 11} rx={rx + 5}
      fill="#fff" stroke="#BDBDBD" strokeWidth="2" opacity={hasPhoto ? 0.55 : 1}
    />
  );
}

function PillCamera({ uid, hasPhoto }) {
  const plate = { x: 55, y: 50, width: 227, height: 446, rx: 113.5 };
  return (
    <>
      <Lip {...plate} hasPhoto={hasPhoto} />
      <rect {...plate} fill={`url(#${uid}-plate)`} />
      <rect x="57" y="52" width="223" height="442" rx="111.5" fill="none" stroke="#6A6A6A" strokeWidth="2" opacity="0.6" />
      <Lens uid={uid} cx={171} cy={165} r={76} ring={10} glass="#1D1D1D" shadow={6} />
      <Lens uid={uid} cx={171} cy={368} r={76} ring={10} glass="#1D1D1D" shadow={6} />
      <circle cx="250" cy="271" r="10" fill="#050505" />
      <Flash uid={uid} cx={357} cy={265} r={37} />
    </>
  );
}

function Plateau17Camera({ uid, hasPhoto }) {
  const plate = { x: 50, y: 50, width: 723, height: 442, rx: 126 };
  const lens = { uid, r: 82, ring: 5, ringFill: '#3A3B40', rim: '#A9ABB0', glass: '#040408', iris: `url(#${uid}-iris-navy)`, irisR: 46, coreR: 20, shadow: 14 };
  return (
    <>
      <Lip {...plate} hasPhoto={hasPhoto} />
      <rect {...plate} fill={`url(#${uid}-plate-blue)`} />
      <rect x="52" y="53" width="719" height="437" rx="123" fill="none" stroke={`url(#${uid}-plate-edge)`} strokeWidth="3" />
      <Lens {...lens} cx={162} cy={161} />
      <Lens {...lens} cx={162} cy={382} />
      <Lens {...lens} cx={365} cy={273} />
      <Flash uid={uid} cx={673} cy={147} r={34} rim="#1A1B1E" />
      <circle cx="673" cy="271" r="6.5" fill="#050506" />
      <circle cx="675" cy="398" r="38" fill="#7D7F84" opacity="0.7" />
      <circle cx="673.5" cy="396.5" r="38" fill="#040406" />
    </>
  );
}

function Plateau18Camera({ uid }) {
  const lens = { uid, r: 82, ring: 13, ringFill: '#1B1516', rim: '#090808', glass: '#07080A', iris: `url(#${uid}-iris-teal)` };
  return (
    <>
      <rect x="25" y="23" width="774" height="501" rx="142" fill="#060606" />
      <rect x="31" y="31" width="762" height="477" rx="136" fill="#262626" stroke="#1A1A1A" strokeWidth="5" />
      <path d="M165 27H660" stroke="#3E3E3E" strokeWidth="2.5" fill="none" />
      <Lens {...lens} cx={162} cy={159} irisR={34} coreR={22} />
      <Lens {...lens} cx={162} cy={381} irisR={50} coreR={25} />
      <Lens {...lens} cx={371} cy={269} irisR={63} coreR={28} />
      <Flash uid={uid} cx={671} cy={145} r={41} warm rim="#0C0C0C" />
      <circle cx="670" cy="260" r="8.5" fill="#050505" />
      <circle cx="671" cy="384" r="44" fill="#101010" stroke="#0A0A0A" strokeWidth="2" />
    </>
  );
}

function TrioCamera({ uid }) {
  const lens = { uid, r: 53, glass: '#08080A', iris: `url(#${uid}-iris-blue)`, irisR: 30, coreR: 13 };
  return (
    <>
      <rect x="47" y="46" width="323" height="347" rx="97" fill={`url(#${uid}-steel-edge)`} />
      <rect x="67" y="65" width="295" height="318" rx="78" fill={`url(#${uid}-steel)`} stroke="#A5A39C" strokeWidth="2.5" />
      {/* Darker half of the glass, split by a diagonal reflection */}
      <path d="M145 66L262 382H145A77 77 0 0 1 68 305V143A77 77 0 0 1 145 66Z" fill="#35332F" opacity="0.88" />
      <Lens {...lens} cx={146} cy={144} ring={12} ringFill="#1F1E1C" rim="#8B8983" />
      <Lens {...lens} cx={146} cy={305} ring={12} ringFill="#1F1E1C" rim="#77756F" />
      <Lens {...lens} cx={285} cy={223} ring={11} ringFill={`url(#${uid}-chrome)`} rim="#2B2A28" glass="#262624" />
      <Flash uid={uid} cx={284} cy={114} r={30} warm rim="#A19C92" />
      <circle cx="284" cy="336" r="31" fill="#232121" />
      <circle cx="334" cy="301" r="7" fill="#0B0B0B" stroke="#C9C7C1" strokeWidth="2" />
    </>
  );
}

function DualCamera({ uid }) {
  const lens = { uid, r: 74, ring: 14, ringFill: '#D6D2CA', rim: '#BDB9B1', glass: '#131313', iris: `url(#${uid}-iris-blue)`, irisR: 36, coreR: 17 };
  return (
    <>
      <rect x="44" y="46" width="381" height="382" rx="122" fill={`url(#${uid}-silver-edge)`} />
      <rect x="54" y="56" width="367" height="367" rx="114" fill="#F7F3EF" stroke="#fff" strokeWidth="3" />
      <Lens {...lens} cx={157} cy={160} />
      <path d="M138 90A72 72 0 0 1 187 226Z" fill="#fff" opacity="0.2" />
      <Lens {...lens} cx={311} cy={315} />
      <Flash uid={uid} cx={334} cy={137} r={33} warm rim="#DAD5CD" />
      <circle cx="138" cy="334" r="13" fill="#A39F9B" />
    </>
  );
}

function GalaxyUltraCamera({ uid, hasPhoto }) {
  const lip = hasPhoto ? 'rgba(255,255,255,0.6)' : '#FFFFFF';
  const lens = { uid, r: 69, ring: 4, ringFill: lip, rim: '#ADADAD', glass: `url(#${uid}-galaxy-glass)`, iris: `url(#${uid}-iris-blue)`, irisR: 24, coreR: 13 };
  return (
    <>
      <Lens {...lens} cx={148} cy={128} />
      <Lens {...lens} cx={148} cy={295} />
      <Lens {...lens} cx={148} cy={462} />
      <Lens {...lens} cx={301} cy={123} r={48} irisR={0} coreR={0} />
      <circle cx="300" cy="104" r="9" fill="#7A2430" />
      <Lens {...lens} cx={301} cy={297} r={48} irisR={18} coreR={9} />
      <circle cx="304" cy="208" r="25" fill={lip} />
      <Flash uid={uid} cx={302} cy={206} r={20} warm rim="#8A8D86" />
    </>
  );
}

function GalaxyCamera({ uid, hasPhoto }) {
  const plate = { x: 66, y: 66, width: 282, height: 460, rx: 80 };
  const lens = { uid, r: 51, ring: 10, ringFill: '#070707', glass: '#1D1D1D', iris: '#3F3F40', irisR: 30, coreR: 14 };
  return (
    <>
      <Lip {...plate} hasPhoto={hasPhoto} />
      <rect {...plate} fill="#343335" />
      {[153, 297, 441].map((cy) => (
        <g key={cy}>
          <Lens {...lens} cx={152} cy={cy} irisR={cy === 441 ? 22 : 30} coreR={cy === 441 ? 7 : 14} />
          {/* Light catching the lower right of the bezel */}
          <path d={`M${206} ${cy + 15}A56 56 0 0 1 ${168} ${cy + 53}`} fill="none" stroke="#B5B5B5" strokeWidth="7" opacity="0.65" />
        </g>
      ))}
      <Flash uid={uid} cx={249} cy={228} r={19} warm rim="#6D6D6D" />
    </>
  );
}

const CAMERAS = {
  pill: PillCamera,
  'plateau-17': Plateau17Camera,
  'plateau-18': Plateau18Camera,
  trio: TrioCamera,
  dual: DualCamera,
  'galaxy-ultra': GalaxyUltraCamera,
  galaxy: GalaxyCamera,
};

const stops = (list) => list.map(([offset, color]) => <stop key={offset} offset={offset} stopColor={color} />);

function CameraDefs({ uid }) {
  const diagonal = { x1: 0, y1: 0, x2: 1, y2: 1 };
  return (
    <defs>
      <filter id={`${uid}-soft`} x="-30%" y="-30%" width="160%" height="160%">
        <feGaussianBlur stdDeviation="6" />
      </filter>
      <linearGradient id={`${uid}-plate`} {...diagonal}>{stops([[0, '#3A3A3A'], [0.45, '#272727'], [1, '#0C0C0C']])}</linearGradient>
      <linearGradient id={`${uid}-plate-blue`} {...diagonal}>{stops([[0, '#4C4C50'], [0.45, '#303236'], [1, '#1D1F25']])}</linearGradient>
      <linearGradient id={`${uid}-plate-edge`} x1="0" y1="0" x2="0" y2="1">{stops([[0, '#9A9CA1'], [0.3, '#4A4C51'], [1, '#1B1C20']])}</linearGradient>
      <linearGradient id={`${uid}-steel-edge`} {...diagonal}>{stops([[0, '#5B5B5B'], [0.5, '#6B6A67'], [1, '#55534E']])}</linearGradient>
      <linearGradient id={`${uid}-steel`} x1="0" y1="0" x2="0.3" y2="1">{stops([[0, '#92908A'], [0.5, '#6B6964'], [1, '#4C4A46']])}</linearGradient>
      <linearGradient id={`${uid}-silver-edge`} {...diagonal}>{stops([[0, '#8E8E8E'], [0.5, '#C2C2C2'], [1, '#9C9C9C']])}</linearGradient>
      <linearGradient id={`${uid}-chrome`} {...diagonal}>{stops([[0, '#C9C7C0'], [0.5, '#EDEBE5'], [1, '#8F8D87']])}</linearGradient>
      <linearGradient id={`${uid}-ring`} {...diagonal}>{stops([[0, '#3C3C3C'], [0.5, '#1F1F1F'], [1, '#343434']])}</linearGradient>
      <radialGradient id={`${uid}-iris`} cx="0.35" cy="0.3" r="0.8">{stops([[0, '#161616'], [0.55, '#242424'], [1, '#4A4A4A']])}</radialGradient>
      <radialGradient id={`${uid}-iris-blue`}>{stops([[0, '#3A48A8'], [0.45, '#1C2350'], [1, '#0B0D18']])}</radialGradient>
      <radialGradient id={`${uid}-iris-navy`}>{stops([[0, '#232A45'], [0.5, '#12162A'], [1, '#08090F']])}</radialGradient>
      <radialGradient id={`${uid}-iris-teal`}>{stops([[0, '#3A4A52'], [0.6, '#22313A'], [1, '#172127']])}</radialGradient>
      <radialGradient id={`${uid}-galaxy-glass`} cx="0.35" cy="0.3" r="0.8">{stops([[0, '#242424'], [0.5, '#0C0C0D'], [1, '#020202']])}</radialGradient>
      <radialGradient id={`${uid}-flash`} cx="0.5" cy="0.55" r="0.55">{stops([[0, '#FFFFFF'], [0.25, '#E2E2E2'], [0.7, '#D2D2D2'], [1, '#EDEDED']])}</radialGradient>
      <radialGradient id={`${uid}-flash-warm`} cx="0.5" cy="0.5" r="0.6">{stops([[0, '#FFF6E4'], [0.55, '#EFE6D8'], [1, '#D9D0C4']])}</radialGradient>
    </defs>
  );
}

export function GlassCaseCamera({ type, uid, hasPhoto }) {
  const Camera = CAMERAS[type] || PillCamera;
  return (
    <>
      <CameraDefs uid={uid} />
      <Camera uid={uid} hasPhoto={hasPhoto} />
    </>
  );
}
