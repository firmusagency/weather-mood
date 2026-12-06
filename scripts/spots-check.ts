import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPOTS } from '../src/data/spots';
import { seaPointFor } from '../src/engine/openmeteo';
import type { Spot } from '../src/engine/types';

/*
 * Desk check of the spots against the coastline: is the pin on the shore, does the beach look where
 * `facing` says, and is its marine forecast point in the water?
 *
 * The coastline is OpenStreetMap's (src/data/coast-chania.json, © OpenStreetMap contributors, ODbL),
 * downloaded once on 2026-12-06 and simplified to 8 m. From a point just off the beach the script
 * casts a ray every 5° and measures how far the sea reaches before it meets land (capped at 30 km):
 * the beach "looks" towards the middle of the directions with open water.
 *
 *   npm run spots:check            # table
 *   npm run spots:check -- --md    # markdown, for docs/
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
type XY = [number, number];
interface Seg {
  a: XY;
  b: XY;
  closure?: boolean;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const KX = 111320 * Math.cos(rad(35.4));
const KY = 110950;
const xy = (lat: number, lon: number): XY => [lon * KX, lat * KY];
const bearingOf = (a: XY, b: XY) => (deg(Math.atan2(b[0] - a[0], b[1] - a[1])) + 360) % 360;
export const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

export interface Coast {
  segs: Seg[];
}

export function loadCoast(file = join(root, 'src/data/coast-chania.json')): Coast {
  const chains = (JSON.parse(readFileSync(file, 'utf8')) as { chains: [number, number][][] }).chains;
  const segs: Seg[] = [];
  for (const ch of chains) for (let i = 1; i < ch.length; i += 1) segs.push({ a: xy(ch[i - 1][0], ch[i - 1][1]), b: xy(ch[i][0], ch[i][1]) });
  // the main island is cut at lon 24.64: join its two ends so that "land or sea" can be told by counting crossings
  const main = chains[0];
  if (main[0][0] !== main.at(-1)![0] || main[0][1] !== main.at(-1)![1]) segs.push({ a: xy(main.at(-1)![0], main.at(-1)![1]), b: xy(main[0][0], main[0][1]), closure: true });
  return { segs };
}

function isLand(c: Coast, p: XY): boolean {
  let n = 0;
  for (const s of c.segs) {
    if (s.a[1] > p[1] === s.b[1] > p[1]) continue;
    if (s.a[0] + ((p[1] - s.a[1]) / (s.b[1] - s.a[1])) * (s.b[0] - s.a[0]) > p[0]) n += 1;
  }
  return n % 2 === 1;
}

function nearest(c: Coast, p: XY): { d: number; q: XY } {
  let best = { d: Infinity, q: p };
  for (const s of c.segs) {
    if (s.closure) continue;
    const vx = s.b[0] - s.a[0];
    const vy = s.b[1] - s.a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * vx + (p[1] - s.a[1]) * vy) / (vx * vx + vy * vy || 1)));
    const q: XY = [s.a[0] + t * vx, s.a[1] + t * vy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { d, q };
  }
  return best;
}

/** Metres of open water from `p` in a direction, up to `max`. */
function reach(c: Coast, p: XY, bearing: number, max = 30000): number {
  const dx = Math.sin(rad(bearing));
  const dy = Math.cos(rad(bearing));
  const x2 = p[0] + dx * max;
  const y2 = p[1] + dy * max;
  let best = max;
  for (const s of c.segs) {
    if (Math.max(s.a[0], s.b[0]) < Math.min(p[0], x2) || Math.min(s.a[0], s.b[0]) > Math.max(p[0], x2)) continue;
    if (Math.max(s.a[1], s.b[1]) < Math.min(p[1], y2) || Math.min(s.a[1], s.b[1]) > Math.max(p[1], y2)) continue;
    const ex = s.b[0] - s.a[0];
    const ey = s.b[1] - s.a[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((s.a[0] - p[0]) * ey - (s.a[1] - p[1]) * ex) / den;
    const u = ((s.a[0] - p[0]) * dy - (s.a[1] - p[1]) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

const circMean = (items: { b: number; w: number }[]) => {
  let x = 0;
  let y = 0;
  for (const i of items) {
    x += Math.sin(rad(i.b)) * i.w;
    y += Math.cos(rad(i.b)) * i.w;
  }
  return (deg(Math.atan2(x, y)) + 360) % 360;
};

export interface SpotCheck {
  id: string;
  /** Distance of the pin from the shoreline (m). */
  coastM: number;
  /** Middle of the directions with open water, weighted by how far the water reaches. */
  openDir: number;
  /** Width (deg) of the directions with at least 5 km of open water. */
  openArc: number;
  /** Seaward normal of the shoreline within 350 m. */
  shoreNormal: number;
  /** Open water (km, capped at 30) in 16 compass directions, clockwise from north. */
  fan16: number[];
  seaPoint: { lat: number; lon: number; atSea: boolean; coastKm: number };
}

export function checkSpot(c: Coast, spot: Spot): SpotCheck {
  const near = nearest(c, xy(spot.lat, spot.lon));
  // start from the most open point at sea within 80 m (150 m in a narrow cove) of the shore by the pin
  let start = near.q;
  let bestOpen = -1;
  for (const r of [80, 150]) {
    for (let b = 0; b < 360; b += 15) {
      const p: XY = [near.q[0] + Math.sin(rad(b)) * r, near.q[1] + Math.cos(rad(b)) * r];
      if (isLand(c, p) || nearest(c, p).d < 20) continue;
      const reaches = Array.from({ length: 18 }, (_, k) => reach(c, p, k * 20));
      // a point just off a beach has land close behind it; one that sees no land nearby is a misjudged point on land
      if (Math.min(...reaches) > 1500) continue;
      const open = reaches.reduce((x, y) => x + y, 0);
      if (open > bestOpen) [bestOpen, start] = [open, p];
    }
    if (bestOpen > 0) break;
  }
  const fan: number[] = [];
  for (let b = 0; b < 360; b += 5) fan.push(Math.max(reach(c, start, b - 1.5), reach(c, start, b), reach(c, start, b + 1.5)) / 1000);
  const normals: { b: number; w: number }[] = [];
  for (const s of c.segs) {
    if (s.closure || Math.hypot((s.a[0] + s.b[0]) / 2 - near.q[0], (s.a[1] + s.b[1]) / 2 - near.q[1]) > 350) continue;
    normals.push({ b: (bearingOf(s.a, s.b) + 90) % 360, w: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) });
  }
  const sp = seaPointFor(spot) ?? { lat: spot.lat, lon: spot.lon };
  const spXY = xy(sp.lat, sp.lon);
  const fan16 = Array.from({ length: 16 }, (_, i) => {
    const c0 = Math.round((i * 22.5) / 5);
    return [-2, -1, 0, 1, 2].map((k) => fan[(c0 + k + 72) % 72]).sort((a, b) => a - b)[2];
  });
  return {
    id: spot.id,
    coastM: Math.round(near.d),
    openDir: Math.round(circMean(fan.map((w, i) => ({ b: i * 5, w })))),
    openArc: fan.filter((f) => f >= 5).length * 5,
    shoreNormal: Math.round(circMean(normals)),
    fan16: fan16.map((x) => Math.round(x)),
    seaPoint: { ...sp, atSea: !isLand(c, spXY), coastKm: Math.round(nearest(c, spXY).d / 100) / 10 },
  };
}

/** `facing` is fine when it lies within `tol` of the open-water direction or of the shoreline's normal, or between the two. */
export function facingAgrees(facing: number, check: SpotCheck, tol = 20): boolean {
  if (angleGap(facing, check.openDir) <= tol || angleGap(facing, check.shoreNormal) <= tol) return true;
  return angleGap(facing, check.openDir) + angleGap(facing, check.shoreNormal) <= angleGap(check.openDir, check.shoreNormal) + 1;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const openWindow = (check: SpotCheck) => COMPASS.filter((_, i) => check.fan16[i] >= 5).join(' ') || '(enclosed)';

function main() {
  const md = process.argv.includes('--md');
  const coast = loadCoast();
  const rows = SPOTS.filter((s) => s.facing !== undefined).map((s) => {
    const c = checkSpot(coast, s);
    return [s.id, `${c.coastM} m`, String(s.facing), String(c.openDir), String(c.shoreNormal), facingAgrees(s.facing!, c) ? 'ok' : 'CHECK', openWindow(c), c.seaPoint.atSea ? `sea, ${c.seaPoint.coastKm} km out` : 'ON LAND'];
  });
  const head = ['Spot', 'Pin to shore', 'facing', 'Open water', 'Shore normal', '', 'Open (≥ 5 km)', 'Marine point'];
  if (md) console.log([`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n'));
  else {
    const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
    for (const r of [head, ...rows]) console.log(r.map((x, i) => x.padEnd(w[i])).join('  '));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
