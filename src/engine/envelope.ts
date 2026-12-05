// Envelope geometry kernel (spec §5). One kernel serves the 3D envelope, its floor areas and the
// concept designs, so every area shown comes from the same geometry.
//
//   footprint = plot − ⋃ buffer(edge_i, d_i)             (Clipper2, round ends = true Euclidean distance)
//   H(P)      = min(regime cap, 2:1 planes of the governing road)
//   plate(z)  = footprint ∩ {P : H(P) ≥ z}                (each plane is a half-plane at height z)
import {
  areaPathsD,
  differenceD,
  EndType,
  FillRule,
  inflatePathsD,
  intersectD,
  JoinType,
  unionD,
  type PathD,
  type PathsD,
} from 'clipper2-ts';
import { pointInRing, signedArea, type XY } from '../geo/local';
import type { SiteAnalysis } from './analysis';
import { HIGH_RISE_H } from './constants';
import type { Regime, SiteInput } from './types';

const PREC = 3; // mm
const BIG = 5000;

export interface Plane {
  /** h(x, y) = a·x + b·y + c */
  a: number;
  b: number;
  c: number;
  kind: 'plane' | 'cap';
  label: string;
}

export interface Region {
  ring: XY[]; // CCW
  plane: Plane;
}

export interface Envelope {
  regime: Regime;
  available: boolean;
  reason: string;
  footprint: XY[][]; // CCW outer rings
  footprintArea: number;
  planes: Plane[];
  regions: Region[];
  maxHeight: number;
  volume: number;
}

export const toPath = (r: XY[]): PathD => r.map(([x, y]) => ({ x, y }));
export const fromPath = (p: PathD): XY[] => p.map((q) => [q.x, q.y]);
export const ringsToPaths = (rs: XY[][]): PathsD => rs.map(toPath);
export const pathsToRings = (ps: PathsD): XY[][] => ps.map(fromPath).map((r) => (signedArea(r) < 0 ? r.reverse() : r));

export function pathsArea(ps: PathsD): number {
  return Math.abs(areaPathsD(ps));
}

/** Morphological opening: removes parts narrower than w and parts smaller than minArea. */
export function openPaths(ps: PathsD, w: number, minArea = 4): PathsD {
  if (!ps.length) return ps;
  const shrunk = inflatePathsD(ps, -w / 2, JoinType.Miter, EndType.Polygon, 4, PREC);
  const grown = inflatePathsD(shrunk, w / 2, JoinType.Miter, EndType.Polygon, 4, PREC);
  const clipped = intersectD(grown, ps, FillRule.NonZero, PREC);
  return clipped.filter((p) => Math.abs(signedArea(fromPath(p))) >= minArea);
}

/** Buildable footprint for per-edge setbacks d[i]. */
export function setbackFootprint(plot: XY[], d: number[]): PathsD {
  const subject = [toPath(plot)];
  const n = plot.length;
  // Runs of consecutive edges with the same setback buffer as one polyline: a round-joined polyline
  // buffer is exactly the union of its segments' round buffers, at a fraction of the clipper work.
  const di = (i: number) => Math.max(0, d[i] ?? 0);
  let start = 0;
  while (start < n && di(start) === di((start + n - 1) % n)) start++;
  if (start === n) start = 0; // every edge has the same setback
  const buffers: PathsD = [];
  for (let k = 0; k < n; ) {
    const i0 = (start + k) % n;
    const dist = di(i0);
    const pts: XY[] = [plot[i0]];
    while (k < n && di((start + k) % n) === dist) {
      pts.push(plot[(start + k + 1) % n]);
      k++;
    }
    if (dist > 0) buffers.push(...inflatePathsD([toPath(pts)], dist, JoinType.Round, EndType.Round, 2, PREC, 0.05));
  }
  if (!buffers.length) return subject;
  const u = unionD(buffers, FillRule.NonZero, PREC);
  return differenceD(subject, u, FillRule.NonZero, PREC);
}

/** Half-plane {a·x + b·y + c ≤ 0} as a big convex polygon (null = empty, 'all' = whole plane). */
export function halfPlane(a: number, b: number, c: number): PathD | null | 'all' {
  const n = Math.hypot(a, b);
  if (n < 1e-12) return c <= 1e-9 ? 'all' : null;
  let poly: XY[] = [
    [-BIG, -BIG],
    [BIG, -BIG],
    [BIG, BIG],
    [-BIG, BIG],
  ];
  const f = (p: XY) => a * p[0] + b * p[1] + c;
  const out: XY[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const fp = f(p);
    const fq = f(q);
    if (fp <= 0) out.push(p);
    if (fp * fq < 0) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  poly = out;
  if (poly.length < 3) return null;
  return toPath(poly);
}

function clipHalf(ps: PathsD, a: number, b: number, c: number): PathsD {
  if (!ps.length) return [];
  // A half-plane is convex: if every vertex is inside, so is everything; if every vertex is outside, nothing is.
  // Skips most clipper calls (planes that don't cut the current shape).
  let inside = 0;
  let outside = 0;
  for (const path of ps)
    for (const p of path) {
      const v = a * p.x + b * p.y + c;
      if (v <= 1e-9) inside++;
      else outside++;
      if (inside && outside) break;
    }
  if (!outside) return ps;
  if (!inside) return [];
  const h = halfPlane(a, b, c);
  if (h === 'all') return ps;
  if (h === null || !ps.length) return [];
  return intersectD(ps, [h], FillRule.NonZero, PREC);
}

export function ringCentroid(ring: XY[]): XY {
  let a = 0,
    cx = 0,
    cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    const f = x1 * y2 - x2 * y1;
    a += f;
    cx += (x1 + x2) * f;
    cy += (y1 + y2) * f;
  }
  return Math.abs(a) < 1e-12 ? ring[0] : [cx / (3 * a), cy / (3 * a)];
}

export const planeZ = (pl: Plane, p: XY) => pl.a * p[0] + pl.b * p[1] + pl.c;

export function heightAt(planes: Plane[], p: XY): number {
  let h = Infinity;
  for (const pl of planes) h = Math.min(h, planeZ(pl, p));
  return h;
}

/** Height planes for a regime: 2:1 planes from the governing road, plus the regime cap. */
export function regimePlanes(analysis: SiteAnalysis, regime: Regime): Plane[] {
  const g = analysis.governing[regime];
  const planes: Plane[] = analysis.planes[regime].map((pl) => ({
    a: 2 * pl.n[0],
    b: 2 * pl.n[1],
    c: -2 * (pl.n[0] * pl.p[0] + pl.n[1] * pl.p[1]),
    kind: 'plane',
    label: `2:1 from far side of ${g?.name ?? 'road'}`,
  }));
  if (regime === 'B') planes.push({ a: 0, b: 0, c: HIGH_RISE_H, kind: 'cap', label: 'Mid-rise cap: roof deck < 23 m' });
  return planes;
}

/** Portion of `ps` where every plane is ≥ z (the plate available at height z). */
export function clipAbove(ps: PathsD, planes: Plane[], z: number): PathsD {
  let out = ps;
  for (const pl of planes) {
    // keep a·x + b·y + c ≥ z  ⇔  −a·x − b·y + (z − c) ≤ 0
    out = clipHalf(out, -pl.a, -pl.b, z - pl.c);
    if (!out.length) break;
  }
  return out;
}

export function buildEnvelope(input: SiteInput, analysis: SiteAnalysis, regime: Regime): Envelope {
  const empty = (reason: string): Envelope => ({
    regime,
    available: false,
    reason,
    footprint: [],
    footprintArea: 0,
    planes: [],
    regions: [],
    maxHeight: 0,
    volume: 0,
  });
  if (regime === 'C' && !analysis.regimeC.available) return empty(analysis.regimeC.reason);
  let raw = setbackFootprint(input.plot, analysis.setbacks[regime]);
  if (analysis.splays.length) raw = differenceD(raw, analysis.splays.map(toPath), FillRule.NonZero, PREC);
  const fp = openPaths(raw, 2, 10);
  if (!fp.length) return empty('Setbacks leave no buildable area');
  const planes = regimePlanes(analysis, regime);
  const footprint = pathsToRings(fp);

  // Regions where each plane governs.
  const regions: Region[] = [];
  const fpPts = fp.flat();
  planes.forEach((pj, j) => {
    let reg: PathsD = fp;
    // Clip first by the planes that undercut pj the most, so the region shrinks fast and later planes
    // are skipped by clipHalf's all-inside test.
    const order = planes
      .map((pk, k) => ({ k, under: Math.min(...fpPts.map((p) => pk.a * p.x + pk.b * p.y + pk.c - (pj.a * p.x + pj.b * p.y + pj.c))) }))
      .filter((o) => o.k !== j)
      .sort((u, v) => u.under - v.under);
    for (const { k } of order) {
      if (!reg.length) break;
      const pk = planes[k];
      // pj ≤ pk (ties go to the lower index)
      const eps = k < j ? 1e-6 : 0;
      reg = clipHalf(reg, pj.a - pk.a, pj.b - pk.b, pj.c - pk.c + eps);
    }
    for (const r of pathsToRings(reg)) if (Math.abs(signedArea(r)) > 0.01) regions.push({ ring: r, plane: pj });
  });
  if (!planes.length) {
    // no cap and no plane (shouldn't happen: C requires a public road) — cap for safety
    for (const r of footprint) regions.push({ ring: r, plane: { a: 0, b: 0, c: HIGH_RISE_H, kind: 'cap', label: 'cap' } });
  }

  let maxHeight = 0;
  for (const r of regions) for (const p of r.ring) maxHeight = Math.max(maxHeight, planeZ(r.plane, p));
  const footprintArea = pathsArea(fp);
  // Exact: volume under a plane over a polygon = area × height at the polygon's centroid.
  let volume = 0;
  for (const r of regions) volume += Math.abs(signedArea(r.ring)) * planeZ(r.plane, ringCentroid(r.ring));

  return {
    regime,
    available: true,
    reason: regime === 'B' ? 'Roof deck < 23 m and GFA < 10,000 m²' : analysis.regimeC.reason,
    footprint,
    footprintArea,
    planes,
    regions,
    maxHeight,
    volume,
  };
}

/** Plate available at height z for an envelope (paths), optionally inside a limiting polygon set. */
export function envelopePlate(env: Envelope, z: number, within?: PathsD): PathsD {
  let base = ringsToPaths(env.footprint);
  if (within) base = intersectD(base, within, FillRule.NonZero, PREC);
  return clipAbove(base, env.planes, z);
}

export function insidePaths(ps: PathsD, p: XY): boolean {
  let inside = false;
  for (const path of ps) if (pointInRing(p, fromPath(path))) inside = !inside;
  return inside;
}
