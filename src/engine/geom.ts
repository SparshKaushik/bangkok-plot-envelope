// Small 2D helpers in the local metric frame.
import { pointInRing, type XY } from '../geo/local';

export function segSegDist(a: XY, b: XY, c: XY, d: XY): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
}

export function ptSeg(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function orient(a: XY, b: XY, c: XY) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function segmentsIntersect(a: XY, b: XY, c: XY, d: XY): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Min distance between a closed ring and a polyline (or closed ring, if `closed`). 0 if they overlap. */
export function ringToLineDistance(ring: XY[], line: XY[], closed: boolean): number {
  if (line.some((p) => pointInRing(p, ring))) return 0;
  if (closed && line.length >= 3 && ring.some((p) => pointInRing(p, line))) return 0;
  let best = Infinity;
  const nl = closed ? line.length : line.length - 1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = 0; j < nl; j++) {
      const d = segSegDist(a, b, line[j], line[(j + 1) % line.length]);
      if (d < best) best = d;
    }
  }
  return best;
}

export function ringToPointDistance(ring: XY[], p: XY): number {
  if (pointInRing(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) best = Math.min(best, ptSeg(p, ring[i], ring[(i + 1) % ring.length]));
  return best;
}
