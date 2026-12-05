// Street View <-> three.js camera calibration. Pure functions, no DOM, no Google SDK.
//
// Coordinate convention (shared with designMesh.ts / envelopeMesh.ts / threeLayer.ts):
//   +X = East, +Y = North, +Z = Up, in local metres.
// The AR camera therefore uses camera.up = (0, 0, 1), and design/envelope groups mount with
// zero axis swapping at the plot origin's offset from the panorama.
import * as THREE from 'three';
import { makeFrame, type LngLat, type XY } from '../geo/local';
import type { PlotGeom } from '../geo/plot';

const DEG = Math.PI / 180;
const R = 6371008.8; // mean Earth radius, m (same constant as geo/local.ts)

/** Default Street View camera height above the road (the car's roof rig), metres. */
export const STREET_VIEW_EYE_HEIGHT = 2.5;
/** How far outside the road frontage to look for a panorama (road centreline-ish), metres. */
export const STREET_QUERY_OFFSET = 20;
export const MIN_VFOV = 10;
export const MAX_VFOV = 110;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Local East/North metres of `target` relative to `origin` (both [lng, lat]).
 * Same equirectangular tangent plane as `makeFrame` in geo/local.ts.
 */
export function latLngOffsetMeters(origin: LngLat, target: LngLat): [number, number] {
  return makeFrame(origin).toXY(target);
}

/** Initial great-circle bearing from `from` to `to`, degrees clockwise from north in [0, 360). */
export function bearingDeg(from: LngLat, to: LngLat): number {
  const φ1 = from[1] * DEG;
  const φ2 = to[1] * DEG;
  const Δλ = (to[0] - from[0]) * DEG;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  if (Math.abs(x) < 1e-15 && Math.abs(y) < 1e-15) return 0;
  return (((Math.atan2(y, x) / DEG) % 360) + 360) % 360;
}

/** Normalise any angle to [0, 360). */
export function normDeg(a: number): number {
  return ((a % 360) + 360) % 360;
}

/**
 * Horizontal FOV of the Street View viewport at a given zoom.
 *
 * The JS API's WebGL viewer treats zoom as a log2 magnification of a rectilinear
 * projection anchored at 90° for zoom 1:  tan(hFov / 2) = 2^(1 - zoom).
 * That gives ~127° at zoom 0, 90° at 1, ~53° at 2, ~28° at 3, ~14° at 4, which matches the
 * widely used empirical fit (≈123°, 84°, 54°, 31°) far better than the linear 180 / 2^zoom rule
 * (180°, 90°, 45°, 22.5°) that only applies to the Static API's `fov` parameter.
 */
export function streetViewHorizontalFovDeg(zoom: number): number {
  const z = Number.isFinite(zoom) ? zoom : 1;
  return (2 * Math.atan(Math.pow(2, 1 - z))) / DEG;
}

/**
 * three.js PerspectiveCamera.fov (vertical, degrees) for a Street View zoom and canvas aspect
 * (width / height). Clamped to [10, 110] so extreme portrait canvases stay renderable.
 */
export function streetViewVerticalFovDeg(zoom: number, aspect: number): number {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const hHalf = (streetViewHorizontalFovDeg(zoom) / 2) * DEG;
  const v = (2 * Math.atan(Math.tan(hHalf) / a)) / DEG;
  return clamp(v, MIN_VFOV, MAX_VFOV);
}

/**
 * Unit look direction for a Street View POV in the local ENU frame (+X east, +Y north, +Z up).
 * heading 0 → (0,1,0), heading 90 → (1,0,0), pitch +90 → (0,0,1).
 */
export function povDirection(headingDeg: number, pitchDeg: number): [number, number, number] {
  const h = headingDeg * DEG;
  const p = pitchDeg * DEG;
  return [Math.cos(p) * Math.sin(h), Math.cos(p) * Math.cos(h), Math.sin(p)];
}

/**
 * Orients `camera` (at whatever position the caller set) to match a Street View POV.
 * `headingOffsetDeg` is a user nudge for compass drift; pitch is clamped just short of ±90°
 * so lookAt never degenerates against the Z-up vector.
 */
export function applyStreetViewPov(
  camera: THREE.PerspectiveCamera,
  headingDeg: number,
  pitchDeg: number,
  zoom: number,
  aspect: number,
  headingOffsetDeg = 0,
): void {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  camera.fov = streetViewVerticalFovDeg(zoom, a);
  camera.aspect = a;
  camera.up.set(0, 0, 1);
  const [dx, dy, dz] = povDirection(headingDeg + headingOffsetDeg, clamp(pitchDeg, -89.9, 89.9));
  const p = camera.position;
  camera.lookAt(p.x + dx, p.y + dy, p.z + dz);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

export interface StreetPoint {
  /** Point to aim the camera at (plot interior point). */
  target: LngLat;
  /** Where to ask Street View for the nearest panorama. */
  queryPos: LngLat;
  /** Compass heading from queryPos to target. */
  heading: number;
  /** Plot edge the query point faces (-1 for a degenerate plot). */
  edgeIndex: number;
}

/**
 * Picks the longest road frontage (falling back to the longest edge when no road edge is known),
 * pushes its midpoint `offset` metres outward along the edge normal into the street, and aims
 * at the plot's interior point.
 */
export function pickInitialStreetPoint(plot: PlotGeom, roadEdgeIndices: number[], offset = STREET_QUERY_OFFSET): StreetPoint {
  const usable = plot.edges.filter((e) => e.length > 1e-6);
  const roads = roadEdgeIndices.map((i) => plot.edges[i]).filter((e) => e && e.length > 1e-6);
  const pool = roads.length ? roads : usable;
  const target = plot.ref;
  if (!pool.length) return { target, queryPos: target, heading: 0, edgeIndex: -1 };
  const edge = pool.reduce((best, e) => (e.length > best.length ? e : best));
  const q: XY = [(edge.a[0] + edge.b[0]) / 2 + edge.normal[0] * offset, (edge.a[1] + edge.b[1]) / 2 + edge.normal[1] * offset];
  const queryPos = plot.frame.toLngLat(q);
  return { target, queryPos, heading: bearingDeg(queryPos, target), edgeIndex: edge.index };
}

/** Plain-metre distance between two lng/lat points (equirectangular; fine below a few km). */
export function distanceMeters(a: LngLat, b: LngLat): number {
  const [x, y] = latLngOffsetMeters(a, b);
  return Math.hypot(x, y);
}

/** Google Maps URL that opens Street View at a point (no API key needed). */
export function streetViewUrl(pos: LngLat, heading: number, pitch = 0, fov = 90): string {
  const p = new URLSearchParams({
    api: '1',
    map_action: 'pano',
    viewpoint: `${pos[1].toFixed(7)},${pos[0].toFixed(7)}`,
    heading: normDeg(heading).toFixed(1),
    pitch: pitch.toFixed(1),
    fov: String(Math.round(fov)),
  });
  return `https://www.google.com/maps/@?${p.toString()}`;
}

/** Earth radius used by the local frame; exported for tests. */
export const EARTH_RADIUS = R;
