// Local metric frame: an equirectangular tangent plane at an origin.
// Error is far below 1 cm over a 500 m plot. Never measure in web-mercator units
// (3% scale error at 13.7°N).
export type LngLat = [number, number];
export type XY = [number, number];

const R = 6371008.8; // mean Earth radius, m
const DEG = Math.PI / 180;

export interface LocalFrame {
  origin: LngLat;
  toXY(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
}

export function makeFrame(origin: LngLat): LocalFrame {
  const kx = R * DEG * Math.cos(origin[1] * DEG);
  const ky = R * DEG;
  return {
    origin,
    toXY: ([lng, lat]) => [(lng - origin[0]) * kx, (lat - origin[1]) * ky],
    toLngLat: ([x, y]) => [origin[0] + x / kx, origin[1] + y / ky],
  };
}

/** Signed area (positive = counter-clockwise). Ring may be open or closed. */
export function signedArea(ring: XY[]): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function perimeter(ring: XY[]): number {
  let p = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    p += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return p;
}

/** Drop the closing vertex of a GeoJSON ring if present. */
export function openRing<T extends number[]>(ring: T[]): T[] {
  if (ring.length > 1) {
    const a = ring[0];
    const b = ring[ring.length - 1];
    if (a[0] === b[0] && a[1] === b[1]) return ring.slice(0, -1);
  }
  return ring;
}

export function centroidLngLat(ring: LngLat[]): LngLat {
  const r = openRing(ring);
  let x = 0;
  let y = 0;
  for (const p of r) {
    x += p[0];
    y += p[1];
  }
  return [x / r.length, y / r.length];
}

export function pointInRing(pt: XY, ring: XY[]): boolean {
  let inside = false;
  const [x, y] = pt;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Area centroid, or (for concave rings where it falls outside) a point guaranteed inside. */
export function interiorPoint(ring: XY[]): XY {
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
  if (Math.abs(a) > 1e-9) {
    const c: XY = [cx / (3 * a), cy / (3 * a)];
    if (pointInRing(c, ring)) return c;
  }
  // Scanline through the bbox middle: midpoint of the widest inside span.
  const ys = ring.map((p) => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1e-7;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    if (y1 > y !== y2 > y) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
  }
  xs.sort((p, q) => p - q);
  let best: XY = ring[0];
  let w = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] - xs[i] > w) {
      w = xs[i + 1] - xs[i];
      best = [(xs[i] + xs[i + 1]) / 2, y];
    }
  }
  return best;
}
