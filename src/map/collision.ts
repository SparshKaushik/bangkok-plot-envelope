// Which existing (Overture) buildings stand on the plot, and which neighbours crowd its boundary.
// Pure geometry in the plot's local metric frame (x east, y north, metres); only `extractMapBuildings`
// touches MapLibre, to pull the loaded building tiles around the plot.
// Big plots in dense districts stay fast: whole buildings whose bounding box is farther from the plot's than
// the search distance are dropped before any Clipper work (merging tile pieces included), a building whose box
// no plot edge comes near is classified with one point-in-polygon test (no intersection), and clearances only
// look at plot edges that can come within the search distance.
import { areaD, FillRule, intersectD, unionD, type PathsD } from 'clipper2-ts';
import type { Map as MLMap } from 'maplibre-gl';
import { FLOOR_HEIGHT, heightInfo } from './buildings';
import type { PlotGeom } from '../geo/plot';
import { openRing, pointInRing, signedArea, type LngLat, type XY } from '../geo/local';

export interface ContextBuilding {
  id: string;
  name?: string;
  height: number;
  base: number;
  estimated: boolean;
  /** Outer rings in the plot's local metric frame. */
  rings: XY[][];
}

export interface OnSiteBuilding extends ContextBuilding {
  /** m² of the footprint inside the plot. */
  overlapArea: number;
  /** 0..1 share of the building footprint inside the plot. */
  overlapRatio: number;
}

export interface NearbyBuilding {
  id: string;
  name?: string;
  height: number;
  /** Minimum distance to the plot boundary (0 if touching / encroaching). */
  clearanceM: number;
  /** Overlaps the plot edge slightly (below the on-site threshold). */
  encroaches: boolean;
}

export interface CollisionReport {
  onSite: OnSiteBuilding[];
  /** Neighbouring buildings within `nearDistM` of the plot (not in `onSite`). */
  nearby: NearbyBuilding[];
}

/** A building with at least this much footprint (m²) or this share of its footprint inside the plot is "on site". */
export const ON_SITE_MIN_AREA = 4;
export const ON_SITE_MIN_RATIO = 0.12;
/** Overlaps above this (m²) but under the on-site thresholds are an encroachment; smaller ones are digitising noise. */
export const ENCROACH_MIN_AREA = 0.2;
/** Default search distance (m) for neighbours crowding the plot line. */
export const NEARBY_M = 3.0;
/** Extra search margin (m) around the plot's bounding box when pulling buildings from the map. */
export const EXTRACT_MARGIN_M = 80;

const PREC = 3; // mm
/** A plot edge closer than this (m) to a building's box sends the building through exact (Clipper) overlap. */
const EDGE_EPS = 0.01;

const toPath = (r: XY[]) => r.map(([x, y]) => ({ x, y }));
const fromPath = (p: { x: number; y: number }[]): XY[] => p.map((q) => [q.x, q.y]);
const pathsArea = (ps: PathsD) => Math.abs(ps.reduce((s, p) => s + areaD(p), 0));

/** Axis-aligned bounding box; empty when x0 > x1. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Bounding box of the finite points of some rings (empty without any). */
export function ringsBox(rings: readonly (readonly XY[])[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rings)
    for (const p of r) {
      const x = p[0];
      const y = p[1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return { x0, y0, x1, y1 };
}

/** Distance between two boxes: 0 when they overlap or touch, Infinity when either is empty. */
export function boxGap(a: Box, b: Box): number {
  if (!(a.x0 <= a.x1 && a.y0 <= a.y1 && b.x0 <= b.x1 && b.y0 <= b.y1)) return Infinity;
  return Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
}

/** Union of rings (overlapping or edge-sharing tile pieces merge), CCW outer rings only. */
function unionRings(rings: XY[][]): XY[][] {
  const valid = rings.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 1e-6);
  if (valid.length <= 1) return valid.map((r) => (signedArea(r) < 0 ? r.slice().reverse() : r));
  return unionD(valid.map(toPath), FillRule.NonZero, PREC)
    .map(fromPath)
    .filter((r) => signedArea(r) > 1e-6); // holes (negative) are dropped: these are outer rings
}

function footprintArea(rings: XY[][]): number {
  if (!rings.length) return 0;
  return pathsArea(unionD(rings.map(toPath), FillRule.NonZero, PREC));
}

/** Distance from point p to segment ab. */
function pointSegDist(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  const t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

function segmentsIntersect(a: XY, b: XY, c: XY, d: XY): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function segSegDist(a: XY, b: XY, c: XY, d: XY): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

/** Minimum distance between the boundaries of two closed rings (0 if they cross). */
export function ringToRingDistance(r1: XY[], r2: XY[]): number {
  let best = Infinity;
  for (let i = 0; i < r1.length; i++) {
    const a = r1[i];
    const b = r1[(i + 1) % r1.length];
    for (let j = 0; j < r2.length; j++) {
      const dist = segSegDist(a, b, r2[j], r2[(j + 1) % r2.length]);
      if (dist < best) best = dist;
      if (best === 0) return 0;
    }
  }
  return best;
}

/** One edge of the plot ring with its bounding box. */
interface Edge {
  a: XY;
  b: XY;
  box: Box;
}

const edgesOf = (ring: XY[]): Edge[] =>
  ring.map((a, j) => {
    const b = ring[(j + 1) % ring.length];
    return { a, b, box: { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) } };
  });

/**
 * Minimum distance from the building's rings to the plot boundary, exact whenever it is ≤ `limit` (larger
 * values only mean "farther than `limit`"): plot edges whose box is farther than `limit` are skipped. Same
 * segment pairs and arithmetic as `ringToRingDistance`.
 */
function clearanceWithin(rings: XY[][], box: Box, edges: Edge[], limit: number): number {
  let best = Infinity;
  for (const e of edges) {
    if (!(boxGap(e.box, box) <= limit)) continue;
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const dist = segSegDist(r[i], r[(i + 1) % r.length], e.a, e.b);
        if (dist < best) best = dist;
        if (best === 0) return 0;
      }
  }
  return best;
}

/** Outputs of `mergeById`: already one footprint per id, so `detectCollisions` need not merge them again. */
const MERGED = new WeakSet<ContextBuilding>();

function groupById(buildings: readonly ContextBuilding[]): Map<string, ContextBuilding[]> {
  const byId = new Map<string, ContextBuilding[]>();
  for (const b of buildings) {
    if (!b || !Array.isArray(b.rings)) continue;
    const list = byId.get(b.id);
    if (list) list.push(b);
    else byId.set(b.id, [b]);
  }
  return byId;
}

/** One footprint from the pieces of a building split across vector tiles (null if nothing drawable is left). */
function mergeParts(id: string, parts: ContextBuilding[]): ContextBuilding | null {
  if (parts.length === 1) {
    if (MERGED.has(parts[0])) return parts[0];
    const rings = unionRings(parts[0].rings);
    return rings.length ? { ...parts[0], rings } : null;
  }
  const rings = unionRings(parts.flatMap((p) => p.rings));
  if (!rings.length) return null;
  // Attributes come from the largest piece (they are the same feature, but be deterministic).
  let main = parts[0];
  let mainArea = footprintArea(main.rings);
  let height = -Infinity;
  let base = Infinity;
  for (const p of parts) {
    height = Math.max(height, p.height);
    base = Math.min(base, p.base);
    if (p === main) continue;
    const a = footprintArea(p.rings);
    if (a > mainArea) {
      main = p;
      mainArea = a;
    }
  }
  return { ...main, id, name: parts.find((p) => p.name)?.name, height, base, rings };
}

/** Merge buildings sharing an id (one building split across vector tiles) into one footprint. */
export function mergeById(buildings: ContextBuilding[]): ContextBuilding[] {
  const out: ContextBuilding[] = [];
  for (const [id, parts] of groupById(buildings)) {
    let b: ContextBuilding | null = null;
    try {
      b = mergeParts(id, parts);
    } catch {
      continue; // malformed geometry: skip this building, never the whole scan
    }
    if (!b) continue;
    MERGED.add(b);
    out.push(b);
  }
  return out;
}

export function detectCollisions(plotXY: XY[], buildings: ContextBuilding[], nearDistM = NEARBY_M): CollisionReport {
  const report: CollisionReport = { onSite: [], nearby: [] };
  const plot = openRing(plotXY);
  if (plot.length < 3 || !(Math.abs(signedArea(plot)) >= 1e-6)) return report;
  const plotPaths: PathsD = [toPath(plot)];
  const plotBox = ringsBox([plot]);
  const edges = edgesOf(plot);

  for (const [id, parts] of groupById(buildings)) {
    try {
      // Bounding boxes farther apart than the search distance: no need for exact geometry, or merging.
      let box = ringsBox(parts.length === 1 ? parts[0].rings : parts.flatMap((p) => p.rings));
      if (!(boxGap(box, plotBox) <= nearDistM)) continue;
      const b = mergeParts(id, parts);
      if (!b) continue;
      if (b !== parts[0]) box = ringsBox(b.rings);

      // Overlap. No plot edge near the building's box: it is wholly inside or wholly outside the plot.
      let overlapArea = 0;
      let area = 0;
      if (boxGap(box, plotBox) === 0) {
        const crossing = edges.some((e) => boxGap(e.box, box) <= EDGE_EPS);
        if (!crossing && pointInRing(b.rings[0][0], plot)) overlapArea = area = footprintArea(b.rings);
        else if (crossing) overlapArea = pathsArea(intersectD(b.rings.map(toPath), plotPaths, FillRule.NonZero, PREC));
      }
      if (overlapArea > 0) {
        area ||= footprintArea(b.rings);
        if (area <= 1e-6) continue;
        const overlapRatio = Math.min(1, overlapArea / area);
        if (overlapArea >= ON_SITE_MIN_AREA || overlapRatio >= ON_SITE_MIN_RATIO) {
          report.onSite.push({ ...b, overlapArea, overlapRatio });
          continue;
        }
        if (overlapArea > ENCROACH_MIN_AREA) {
          report.nearby.push({ id: b.id, name: b.name, height: b.height, clearanceM: 0, encroaches: true });
          continue;
        }
      }
      // Clearance (on-site and encroaching buildings never get here).
      const clearance = clearanceWithin(b.rings, box, edges, nearDistM);
      if (clearance <= nearDistM) report.nearby.push({ id: b.id, name: b.name, height: b.height, clearanceM: clearance, encroaches: false });
    } catch {
      // malformed geometry: skip this building, never the whole scan
    }
  }
  report.onSite.sort((a, b) => b.overlapArea - a.overlapArea);
  report.nearby.sort((a, b) => a.clearanceM - b.clearanceM);
  return report;
}

const num = (v: unknown): number | null => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** Ground-to-underside height of a building part (bridges, overhangs), as the map style draws it. */
function baseHeight(p: Record<string, unknown>): number {
  const mh = num(p.min_height);
  if (mh != null) return mh;
  const mf = num(p.min_floor);
  return mf != null ? mf * FLOOR_HEIGHT : 0;
}

const sameRing = (a: XY[], b: XY[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

/**
 * Overture buildings from the loaded vector tiles whose bounding box comes within EXTRACT_MARGIN_M of the
 * plot's, projected to `plot.frame` and merged by id (tiles clip features at their borders; a piece loaded
 * twice is kept once). Malformed features are skipped.
 */
export function extractMapBuildings(map: MLMap, plot: PlotGeom): ContextBuilding[] {
  if (!map.getSource('overture-buildings')) return [];
  const plotBox = ringsBox([plot.xy]);
  if (!(plotBox.x0 <= plotBox.x1)) return [];
  let feats: ReturnType<MLMap['querySourceFeatures']>;
  try {
    feats = map.querySourceFeatures('overture-buildings', { sourceLayer: 'building' });
  } catch {
    return [];
  }
  const out: ContextBuilding[] = [];
  const seen = new Map<string, XY[][]>();
  let anon = 0;
  for (const f of feats) {
    try {
      const g = f.geometry;
      let polys: LngLat[][][];
      if (g.type === 'Polygon') polys = [g.coordinates as LngLat[][]];
      else if (g.type === 'MultiPolygon') polys = g.coordinates as LngLat[][][];
      else continue;
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const id = p.id != null ? String(p.id) : f.id != null ? `f${f.id}` : `anon-${anon++}`;
      const known = seen.get(id);
      const rings: XY[][] = [];
      for (const poly of polys) {
        const outer = poly?.[0];
        if (!Array.isArray(outer) || outer.length < 4) continue;
        const r = openRing(outer).map(plot.frame.toXY);
        if (!(boxGap(ringsBox([r]), plotBox) <= EXTRACT_MARGIN_M)) continue;
        if (known?.some((k) => sameRing(k, r)) || rings.some((k) => sameRing(k, r))) continue; // same piece from another tile
        rings.push(r);
      }
      if (!rings.length) continue;
      if (known) for (const r of rings) known.push(r);
      else seen.set(id, rings.slice());
      const h = heightInfo(p);
      const name = p['@name'] ?? p.name;
      const base = baseHeight(p);
      out.push({
        id,
        name: name != null && name !== '' ? String(name) : undefined,
        height: Math.max(h.height, base + 0.5),
        base,
        estimated: h.estimated,
        rings,
      });
    } catch {
      // malformed feature: skip it, never the whole scan
    }
  }
  return mergeById(out);
}
