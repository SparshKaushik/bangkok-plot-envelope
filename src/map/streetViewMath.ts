// Street View <-> three.js camera calibration. Pure functions, no DOM, no Google SDK.
//
// Coordinate convention (shared with designMesh.ts / envelopeMesh.ts / threeLayer.ts):
//   +X = East, +Y = North, +Z = Up, in local metres.
// The AR camera therefore uses camera.up = (0, 0, 1), and design/envelope groups mount with
// zero axis swapping at the plot origin's offset from the panorama.
import * as THREE from 'three';
import { makeFrame, type LngLat, type XY } from '../geo/local';
import type { PlotEdge, PlotGeom } from '../geo/plot';

const DEG = Math.PI / 180;
const R = 6371008.8; // mean Earth radius, m (same constant as geo/local.ts)

/** Default Street View camera height above the road (the car's roof rig), metres. */
export const STREET_VIEW_EYE_HEIGHT = 2.5;
/** Near-curb panorama query offset: just outside the frontage, on the plot's own side of the road, metres. */
export const STREET_NEAR_OFFSET = 8;
/** Default query offset for `pickInitialStreetPoint` (kept for backward compatibility; now the near-curb 8 m). */
export const STREET_QUERY_OFFSET = STREET_NEAR_OFFSET;
/** Road width assumed when the road edge has no known width, metres. */
export const DEFAULT_ROAD_WIDTH = 20;
/** Bounds of the across-the-road query offset, metres. */
export const ACROSS_MIN_OFFSET = 22;
export const ACROSS_MAX_OFFSET = 44;
/**
 * Google's WebGL Street View never widens past this effective zoom (measured: zoom 0 on a 1440x900
 * viewport gives vFov ≈ 66°, i.e. the same as zoom ≈ 0.94, not the 127°-wide log2 extrapolation).
 */
export const STREET_VIEW_MIN_ZOOM = 0.94;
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

const safeAspect = (aspect: number) => (Number.isFinite(aspect) && aspect > 0 ? aspect : 1);

/** Zoom Google actually renders at: non-finite → 1, and never wider than STREET_VIEW_MIN_ZOOM. */
export function streetViewEffectiveZoom(zoom: number): number {
  return Math.max(STREET_VIEW_MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1);
}

/**
 * Field of view of the Street View viewport for a zoom and canvas aspect (width / height).
 *
 * Measured optically against the live JS API WebGL viewer, zoom is a log2 magnification of a
 * rectilinear projection anchored to the LONGER viewport axis:
 *   tan(fovLong / 2) = 2^(1 - max(0.94, zoom))
 * so landscape canvases get 90° horizontal at zoom 1 while portrait canvases get 90° VERTICAL
 * (390x844: vFov ≈ 90.3°, hFov ≈ 49.3°). Assuming "90° horizontal" on a portrait phone inflated
 * vFov to 110°, shrinking the overlay ~1.4x and floating its base metres above the road.
 *
 * `vFovDeg` is clamped to [MIN_VFOV, MAX_VFOV]; `hFovDeg` is what that (possibly clamped) vertical
 * FOV gives at this aspect, i.e. exactly what a three.js PerspectiveCamera renders.
 */
export function streetViewFov(zoom: number, aspect: number): { hFovDeg: number; vFovDeg: number } {
  const a = safeAspect(aspect);
  const tanLongHalf = Math.pow(2, 1 - streetViewEffectiveZoom(zoom));
  const tanVHalf = a >= 1 ? tanLongHalf / a : tanLongHalf;
  const vFovDeg = clamp((2 * Math.atan(tanVHalf)) / DEG, MIN_VFOV, MAX_VFOV);
  const hFovDeg = (2 * Math.atan(Math.tan((vFovDeg / 2) * DEG) * a)) / DEG;
  return { hFovDeg, vFovDeg };
}

/**
 * Horizontal FOV of the Street View viewport (degrees). `aspect` defaults to 1, where the long
 * axis and the horizontal coincide: 90° at zoom 1, ~53° at 2, ~28° at 3, and ~92.4° for any zoom
 * at or below the 0.94 floor. Pass the real aspect for portrait canvases.
 */
export function streetViewHorizontalFovDeg(zoom: number, aspect = 1): number {
  return streetViewFov(zoom, aspect).hFovDeg;
}

/**
 * three.js PerspectiveCamera.fov (vertical, degrees) for a Street View zoom and canvas aspect
 * (width / height). See `streetViewFov` for the long-axis law. Clamped to [10, 110].
 */
export function streetViewVerticalFovDeg(zoom: number, aspect: number): number {
  return streetViewFov(zoom, aspect).vFovDeg;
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
  const a = safeAspect(aspect);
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

/** The road frontage to stand on: the longest known road edge, else the longest edge. */
function frontageEdge(plot: PlotGeom, roadEdgeIndices: number[]): PlotEdge | null {
  const usable = plot.edges.filter((e) => e.length > 1e-6);
  const roads = roadEdgeIndices.map((i) => plot.edges[i]).filter((e) => e && e.length > 1e-6);
  const pool = roads.length ? roads : usable;
  if (!pool.length) return null;
  return pool.reduce((best, e) => (e.length > best.length ? e : best));
}

function pointOffEdge(plot: PlotGeom, edge: PlotEdge | null, offset: number): StreetPoint {
  const target = plot.ref;
  if (!edge) return { target, queryPos: target, heading: 0, edgeIndex: -1 };
  const q: XY = [(edge.a[0] + edge.b[0]) / 2 + edge.normal[0] * offset, (edge.a[1] + edge.b[1]) / 2 + edge.normal[1] * offset];
  const queryPos = plot.frame.toLngLat(q);
  return { target, queryPos, heading: bearingDeg(queryPos, target), edgeIndex: edge.index };
}

/**
 * Picks the longest road frontage (falling back to the longest edge when no road edge is known),
 * pushes its midpoint `offset` metres outward along the edge normal into the street, and aims
 * at the plot's interior point. The 8 m default lands on the plot's own side of the road: a fixed
 * 20 m used to hit the median of wide arterials (Google then snapped to either carriageway) or
 * overshoot narrow sois into the buildings opposite.
 */
export function pickInitialStreetPoint(plot: PlotGeom, roadEdgeIndices: number[], offset = STREET_QUERY_OFFSET): StreetPoint {
  return pointOffEdge(plot, frontageEdge(plot, roadEdgeIndices), offset);
}

/** Across-the-road query offset for a road of `roadWidth` metres: 0.9 × width, clamped to [22, 44]. */
export function acrossRoadOffset(roadWidth?: number | null): number {
  const w = roadWidth && Number.isFinite(roadWidth) && roadWidth > 0 ? roadWidth : DEFAULT_ROAD_WIDTH;
  return Math.max(ACROSS_MIN_OFFSET, Math.min(ACROSS_MAX_OFFSET, w * 0.9));
}

export interface StreetViewpoints {
  /** Near curb, 8 m out from the frontage midpoint (plot side of the road). */
  near: StreetPoint;
  /** Opposite side of the road, far enough back to frame a tall tower. */
  across: StreetPoint;
  /** Road width used for `across` (known width, or DEFAULT_ROAD_WIDTH). */
  roadWidth: number;
}

/**
 * Two panorama query points off the best road frontage (same edge as `pickInitialStreetPoint`):
 * one at the near curb and one across the road. `roadWidths` is keyed by plot edge index.
 */
export function pickStreetViewpoints(plot: PlotGeom, roadEdgeIndices: number[], roadWidths?: Record<number, number>): StreetViewpoints {
  const edge = frontageEdge(plot, roadEdgeIndices);
  const known = edge ? roadWidths?.[edge.index] : undefined;
  const roadWidth = known && Number.isFinite(known) && known > 0 ? known : DEFAULT_ROAD_WIDTH;
  return {
    near: pointOffEdge(plot, edge, STREET_NEAR_OFFSET),
    across: pointOffEdge(plot, edge, acrossRoadOffset(roadWidth)),
    roadWidth,
  };
}

/**
 * Horizontal shift (metres, ENU) for user alignment nudges, given the camera→model vector (dx, dy).
 * `depth` moves the model along that vector (+ = farther away); `lateral` moves it perpendicular,
 * + = to the viewer's right. A degenerate (zero) vector falls back to looking north.
 */
export function alignmentShift(dx: number, dy: number, lateral: number, depth: number): XY {
  const d = Math.hypot(dx, dy);
  const ux = d > 1e-6 ? dx / d : 0;
  const uy = d > 1e-6 ? dy / d : 1;
  // right-hand vector with Z up: u × ẑ = (uy, -ux)
  return [ux * depth + uy * lateral, uy * depth - ux * lateral];
}

/** Shortest distance from point `p` to segment a–b, metres. */
export function pointSegmentDistance(p: XY, a: XY, b: XY): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2, 0, 1) : 0;
  return Math.hypot(p[0] - (a[0] + t * ex), p[1] - (a[1] + t * ey));
}

/** Horizontal distance from `p` to the nearest edge of any ring (outline distance; ignores inside/outside). */
export function distanceToRings(p: XY, rings: XY[][]): number {
  let best = Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i++) best = Math.min(best, pointSegmentDistance(p, r[i], r[(i + 1) % r.length]));
  return best;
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
