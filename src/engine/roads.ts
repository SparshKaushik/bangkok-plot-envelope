// Frontage detection: match plot edges to nearby road centrelines (pure, metric frame).
// Spec §4: an edge faces a road when it is roughly parallel to the centreline (< 20°) and
// within W/2 + 5 m of it (capped at 25 m). Width source chain: BMA register (sanitised) ->
// OSM class default. The user can override every edge.
import type { XY } from '../geo/local';

export type RoadSource = 'bma' | 'osm';
export type WidthSource = 'bma' | 'default' | 'user';

export interface RoadLine {
  id: string;
  name: string;
  source: RoadSource;
  /** OSM / OpenMapTiles class (motorway, trunk, primary, secondary, tertiary, minor, service…) */
  cls?: string;
  /** BMA right-of-way width (m), already sanitised (null = unknown). */
  width?: number | null;
  /** Flag: register width equals carriageway on a multi-lane road (probably carriageway only). */
  suspect?: boolean;
  coords: XY[];
}

export interface EdgeRoadMatch {
  roadId: string;
  name: string;
  /** Thai name from the BMA register, if matched. */
  nameTh?: string;
  /** Stable key for grouping edges on the same road. */
  key: string;
  width: number;
  widthSource: WidthSource;
  /** OSM class or 'bma' */
  cls: string;
  isPublic: boolean;
  /** distance from edge midpoint to the centreline (m) */
  offset: number;
  angle: number; // degrees between edge and road
  suspect: boolean;
}

/** Right-of-way defaults by OSM class when no register width is known (estimates, research 03 §2.3). */
export const CLASS_DEFAULT_W: Record<string, number> = {
  motorway: 40,
  trunk: 40,
  primary: 30,
  secondary: 20,
  tertiary: 16,
  minor: 8,
  residential: 8,
  unclassified: 8,
  service: 5,
  track: 4,
};
const PUBLIC_BY_CLASS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

/** Sanitise a BMA register width. Returns null when unusable. */
export function sanitiseBmaWidth(
  w: number | null | undefined,
  surface: number | null | undefined,
): { width: number | null; suspect: boolean } {
  if (w == null || !Number.isFinite(w) || w < 3 || w > 80) return { width: null, suspect: false };
  if (surface != null && surface > 0 && w < surface) return { width: null, suspect: false }; // ROW narrower than carriageway: inconsistent
  return { width: w, suspect: false };
}

function segDist(p: XY, a: XY, b: XY): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
  const tc = Math.max(0, Math.min(1, t));
  return { d: Math.hypot(p[0] - (a[0] + tc * dx), p[1] - (a[1] + tc * dy)), t };
}

function angleBetween(a0: XY, a1: XY, b0: XY, b1: XY): number {
  const t1 = Math.atan2(a1[1] - a0[1], a1[0] - a0[0]);
  const t2 = Math.atan2(b1[1] - b0[1], b1[0] - b0[0]);
  let d = Math.abs(((t1 - t2) * 180) / Math.PI) % 180;
  if (d > 90) d = 180 - d;
  return d;
}

export const MAX_ANGLE = 20;
export const MAX_OFFSET = 25;

interface Candidate {
  road: RoadLine;
  offset: number;
  angle: number;
  score: number;
}

/**
 * Best road for one plot edge, or null. `outward` is the edge's outward normal: the road must lie
 * outside the plot (centreline on the outer side of the edge).
 */
export function matchEdge(a: XY, b: XY, outward: XY, roads: RoadLine[]): EdgeRoadMatch | null {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 2) return null;
  // Sample the edge at 3 interior points; each must be near the road.
  const samples: XY[] = [0.25, 0.5, 0.75].map((t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  // OSM lines come clipped at tile boundaries: group fragments of the same road so an edge spanning a
  // tile seam still sees one continuous road.
  const groups = new Map<string, { road: RoadLine; parts: XY[][] }>();
  for (const r of roads) {
    const key = r.source === 'osm' && r.name ? `osm|${r.name}|${r.cls}` : r.id;
    const g = groups.get(key);
    if (g) g.parts.push(r.coords);
    else groups.set(key, { road: r, parts: [r.coords] });
  }
  const cands: Candidate[] = [];
  for (const { road, parts } of groups.values()) {
    const w = road.width ?? CLASS_DEFAULT_W[road.cls ?? ''] ?? 8;
    const tol = Math.min(w / 2 + 5, MAX_OFFSET);
    let ok = 0;
    let sumD = 0;
    let angle = 90;
    for (const s of samples) {
      let best = Infinity;
      let p0: XY | null = null;
      let p1: XY | null = null;
      for (const c of parts) {
        for (let i = 0; i + 1 < c.length; i++) {
          const { d } = segDist(s, c[i], c[i + 1]);
          if (d < best) {
            best = d;
            p0 = c[i];
            p1 = c[i + 1];
          }
        }
      }
      if (!p0 || !p1 || best > tol) continue;
      const ang = angleBetween(a, b, p0, p1);
      if (ang > MAX_ANGLE) continue;
      // road must be on the outer side of the edge
      const proj = segDist(s, p0, p1);
      const tt = Math.max(0, Math.min(1, proj.t));
      const cx = p0[0] + tt * (p1[0] - p0[0]);
      const cy = p0[1] + tt * (p1[1] - p0[1]);
      const side = (cx - s[0]) * outward[0] + (cy - s[1]) * outward[1];
      if (side < -1) continue;
      ok++;
      sumD += best;
      angle = Math.min(angle, ang);
    }
    if (ok < 2) continue; // at least 2 of 3 samples must face the road
    const offset = sumD / ok;
    cands.push({ road, offset, angle, score: offset + angle * 0.5 - (ok === 3 ? 2 : 0) });
  }
  if (!cands.length) return null;
  cands.sort((p, q) => p.score - q.score);
  const best = cands[0];
  // Prefer a BMA width: if the best match is OSM, look for a parallel BMA line within tolerance.
  let widthRoad = best.road.source === 'bma' && best.road.width != null ? best.road : null;
  if (!widthRoad)
    widthRoad = cands.find((c) => c.road.source === 'bma' && c.road.width != null && Math.abs(c.offset - best.offset) < 12)?.road ?? null;
  const isBma = cands.some((c) => c.road.source === 'bma' && Math.abs(c.offset - best.offset) < 12);
  const cls = best.road.source === 'osm' ? (best.road.cls ?? 'minor') : (cands.find((c) => c.road.source === 'osm')?.road.cls ?? 'bma');
  const width = widthRoad?.width ?? CLASS_DEFAULT_W[cls] ?? 8;
  const near = (c: Candidate) => Math.abs(c.offset - best.offset) < 15;
  const osmName = cands.find((c) => c.road.source === 'osm' && c.road.name && near(c))?.road.name;
  const bmaRoad = widthRoad ?? cands.find((c) => c.road.source === 'bma' && near(c))?.road;
  const name = (osmName || bmaRoad?.name || best.road.name || '').trim();
  return {
    roadId: best.road.id,
    name,
    nameTh: bmaRoad?.name,
    key: bmaRoad?.id ?? (name || best.road.id),
    width,
    widthSource: widthRoad ? 'bma' : 'default',
    cls,
    isPublic: isBma || PUBLIC_BY_CLASS.has(cls),
    offset: best.offset,
    angle: best.angle,
    suspect: !!widthRoad?.suspect,
  };
}
