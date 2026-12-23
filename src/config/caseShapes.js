/**
 * src/config/caseShapes.js
 * ────────────────────────
 * Geometry of the black-framed glass case, one entry per back design.
 * Every case is drawn 830 units wide; all other numbers use the same unit.
 *
 *  height   full height of the case
 *  radius   outer corner radius
 *  edge     frame thickness [sides, top, bottom]
 *  left/right  side keys as [top, bottom], seen from the back
 *  grip     ribbed lower sides + charging-port opening (off for the flat Ultra frame)
 *  glare    [x, y] shift of the window reflection
 *  camera   which camera to draw (see components/case/GlassCaseCamera.jsx)
 */
export const CASE_WIDTH = 830;

const ROUND = { radius: 140, edge: [16, 17, 21], grip: true, glare: [0, 0] };

const IPHONE_18_PRO = {
  ...ROUND, height: 1728, edge: [12, 10, 12], grip: false, glare: [8, 0], camera: 'plateau-18',
  left: [[572, 795]], right: [[380, 470], [530, 631], [728, 833]],
};
const IPHONE_17_PRO = {
  ...ROUND, height: 1703, camera: 'plateau-17',
  left: [[450, 657]], right: [[239, 315], [369, 497], [555, 681]],
};
const IPHONE_17 = {
  ...ROUND, height: 1705, camera: 'pill',
  left: [[541, 676]], right: [[251, 390], [443, 656]],
};
const IPHONE_16 = { ...ROUND, height: 1703, camera: 'pill', left: [[296, 502], [537, 668]], right: [] };
const IPHONE_PRO = { ...ROUND, height: 1701, glare: [8, 0], camera: 'trio', left: [[404, 561]], right: [[383, 639]] };
const IPHONE_15 = { ...ROUND, height: 1682, glare: [10, -4], camera: 'dual', left: [[534, 679]], right: [[403, 615]] };
const GALAXY_ULTRA = {
  height: 1746, radius: 28, edge: [14, 13, 17], grip: false, glare: [-10, -47], camera: 'galaxy-ultra',
  left: [[365, 562], [655, 759]], right: [],
};
const GALAXY = { ...ROUND, height: 1743, glare: [0, 6], camera: 'galaxy', left: [[290, 496], [554, 690]], right: [] };

/** Case shape for a model name from customCase.models. */
export function getCaseShape(model = '') {
  const m = model.toLowerCase();
  if (m.includes('samsung') || m.includes('galaxy')) return m.includes('ultra') ? GALAXY_ULTRA : GALAXY;
  if (/iphone 18 pro/.test(m)) return IPHONE_18_PRO;
  if (/iphone 17 pro/.test(m)) return IPHONE_17_PRO;
  if (/iphone \d+ pro/.test(m)) return IPHONE_PRO;
  if (/iphone 17\b/.test(m)) return IPHONE_17;
  if (/iphone 16\b/.test(m)) return IPHONE_16;
  return IPHONE_15;
}
