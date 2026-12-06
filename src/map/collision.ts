// Which existing (Overture) buildings stand on the plot, and which neighbours crowd its boundary.
// Pure geometry in the plot's local metric frame (x east, y north, metres); only `extractMapBuildings`
// touches MapLibre, to pull the loaded building tiles around the plot.
import { areaD, FillRule, intersectD, unionD, type PathsD } from 'clipper2-ts';
import type { Map as MLMap } from 'maplibre-gl';
import { FLOOR_HEIGHT, heightInfo } from './buildings';
import type { PlotGeom } from '../geo/plot';
import { openRing, signedArea, type LngLat, type XY } from '../geo/local';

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
/** Extra search radius (m) around the plot when pulling buildings from the map. */
export const EXTRACT_MARGIN_M = 80;

const PREC = 3; // mm

const toPath = (r: XY[]) => r.map(([x, y]) => ({ x, y }));
const fromPath = (p: { x: number; y: number }[]): XY[] => p.map((q) => [q.x, q.y]);
const pathsArea = (ps: PathsD) => Math.abs(ps.reduce((s, p) => s + areaD(p), 0));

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

/** Merge buildings sharing an id (one building split across vector tiles) into one footprint. */
export function mergeById(buildings: ContextBuilding[]): ContextBuilding[] {
  const byId = new Map<string, ContextBuilding[]>();
  for (const b of buildings) {
    const list = byId.get(b.id);
    if (list) list.push(b);
    else byId.set(b.id, [b]);
  }
  const out: ContextBuilding[] = [];
  for (const [id, parts] of byId) {
    if (parts.length === 1) {
      const rings = unionRings(parts[0].rings);
      if (rings.length) out.push({ ...parts[0], rings });
      continue;
    }
    const rings = unionRings(parts.flatMap((p) => p.rings));
    if (!rings.length) continue;
    // Attributes come from the largest piece (they are the same feature, but be deterministic).
    const main = parts.reduce((m, p) => (footprintArea(p.rings) > footprintArea(m.rings) ? p : m));
    out.push({
      ...main,
      id,
      name: parts.find((p) => p.name)?.name,
      height: Math.max(...parts.map((p) => p.height)),
      base: Math.min(...parts.map((p) => p.base)),
      rings,
    });
  }
  return out;
}

export function detectCollisions(plotXY: XY[], buildings: ContextBuilding[], nearDistM = 3.0): CollisionReport {
  const report: CollisionReport = { onSite: [], nearby: [] };
  const plot = openRing(plotXY);
  if (plot.length < 3 || Math.abs(signedArea(plot)) < 1e-6) return report;
  const plotPaths: PathsD = [toPath(plot)];
  const xs = plot.map((p) => p[0]);
  const ys = plot.map((p) => p[1]);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };

  for (const b of mergeById(buildings)) {
    const pts = b.rings.flat();
    const bx0 = Math.min(...pts.map((p) => p[0]));
    const bx1 = Math.max(...pts.map((p) => p[0]));
    const by0 = Math.min(...pts.map((p) => p[1]));
    const by1 = Math.max(...pts.map((p) => p[1]));
    // Bounding boxes farther apart than the search distance: no need for exact geometry.
    if (bx0 > box.x1 + nearDistM || bx1 < box.x0 - nearDistM || by0 > box.y1 + nearDistM || by1 < box.y0 - nearDistM) continue;

    const area = footprintArea(b.rings);
    if (area <= 1e-6) continue;
    const overlapArea = pathsArea(intersectD(b.rings.map(toPath), plotPaths, FillRule.NonZero, PREC));
    const overlapRatio = Math.min(1, overlapArea / area);
    if (overlapArea >= ON_SITE_MIN_AREA || overlapRatio >= ON_SITE_MIN_RATIO) {
      report.onSite.push({ ...b, overlapArea, overlapRatio });
      continue;
    }
    const near = { id: b.id, name: b.name, height: b.height };
    if (overlapArea > ENCROACH_MIN_AREA) {
      report.nearby.push({ ...near, clearanceM: 0, encroaches: true });
      continue;
    }
    const clearance = Math.min(...b.rings.map((r) => ringToRingDistance(r, plot)));
    if (clearance <= nearDistM) report.nearby.push({ ...near, clearanceM: clearance, encroaches: false });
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

/**
 * Overture buildings from the loaded vector tiles within `plotReach + 80 m` of the plot, projected to
 * `plot.frame` and merged by id (tiles clip features at their borders).
 */
export function extractMapBuildings(map: MLMap, plot: PlotGeom): ContextBuilding[] {
  if (!map.getSource('overture-buildings')) return [];
  const reach = Math.max(...plot.xy.map(([x, y]) => Math.hypot(x, y))) + EXTRACT_MARGIN_M;
  let feats: ReturnType<MLMap['querySourceFeatures']>;
  try {
    feats = map.querySourceFeatures('overture-buildings', { sourceLayer: 'building' });
  } catch {
    return [];
  }
  const out: ContextBuilding[] = [];
  let anon = 0;
  for (const f of feats) {
    const g = f.geometry;
    let polys: LngLat[][][];
    if (g.type === 'Polygon') polys = [g.coordinates as LngLat[][]];
    else if (g.type === 'MultiPolygon') polys = g.coordinates as LngLat[][][];
    else continue;
    const rings: XY[][] = [];
    for (const poly of polys) {
      if (!poly[0] || poly[0].length < 4) continue;
      const r = openRing(poly[0]).map(plot.frame.toXY);
      // Keep it if its bounding box comes within reach of the plot origin.
      const xs = r.map((p) => p[0]);
      const ys = r.map((p) => p[1]);
      const dx = Math.max(Math.min(...xs), 0, -Math.max(...xs));
      const dy = Math.max(Math.min(...ys), 0, -Math.max(...ys));
      if (Math.hypot(dx, dy) <= reach) rings.push(r);
    }
    if (!rings.length) continue;
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const h = heightInfo(p);
    const id = p.id != null ? String(p.id) : f.id != null ? `f${f.id}` : `anon-${anon++}`;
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
  }
  return mergeById(out);
}
