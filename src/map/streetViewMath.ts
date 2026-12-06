// Street View <-> three.js camera calibration. Pure functions, no DOM, no Google SDK.
//
// Coordinate convention (shared with designMesh.ts / envelopeMesh.ts / threeLayer.ts):
//   +X = East, +Y = North, +Z = Up, in local metres.
// The AR camera therefore uses camera.up = (0, 0, 1), and design/envelope groups mount with
// zero axis swapping at the plot origin's offset from the panorama.
//
// Calibration — measured, not fitted by eye. Google's WebGL Street View draws the panorama sphere
// with one model-view-projection uniform. Decomposing that live matrix in Chromium (Maps JS
// "weekly", Dec 2026) for zoom 0–5 on 1440x900, 1280x720 and 800x1200 (DPR 1), 390x844 (DPR 1, and
// DPR 3 with a phone user agent) and 844x390 (DPR 3, phone) gives, to < 0.01 px:
//   • a centred pinhole projection with square pixels (no principal-point offset, no skew);
//   • focal length f = (W / 2) · 2^(zoom − 1) CSS px, i.e. tan(hFov / 2) = 2^(1 − zoom), anchored to
//     the viewport WIDTH, with zoom clamped to [0, 4] (setZoom(5) reads back and renders as 4);
//   • the VERTICAL field of view clamped to [15°, 90°]. That clamp is what makes portrait phones
//     look "long-axis anchored" at zoom 1 (390x844 renders vFov 90° for every zoom up to ≈ 2.1) and
//     what stops landscape canvases widening past vFov 90° (1440x900: zoom 0 and 0.25 are identical);
//   • camera rotation = yaw(heading) then pitch, zero roll, in a level ENU frame (Google levels the
//     car's own tilt); the rendered heading / pitch / zoom always equal that frame's getPov() /
//     getZoom(), including mid-drag, inertia and animated zoom.
// So an overlay camera built from getPov() + getZoom() + the viewport size, rendered in the same
// frame, is pixel-identical to Google's for any rotation or zoom.
import * as THREE from 'three';
import { makeFrame, type LngLat, type XY } from '../geo/local';
import type { PlotEdge, PlotGeom } from '../geo/plot';

const DEG = Math.PI / 180;
const R = 6371008.8; // mean Earth radius, m (same constant as geo/local.ts)

/** Default Street View camera height above the road (the car's roof rig), metres. */
export const STREET_VIEW_EYE_HEIGHT = 2.5;
/** Near-curb panorama query offset when the road width is unknown, metres (plot side of the road). */
export const STREET_NEAR_OFFSET = 8;
/** Default query offset for `pickInitialStreetPoint` (the near-curb offset). */
export const STREET_QUERY_OFFSET = STREET_NEAR_OFFSET;
/** Zoom range Google's viewer renders (setZoom(5) reads back and renders as 4). */
export const STREET_VIEW_MIN_ZOOM = 0;
export const STREET_VIEW_MAX_ZOOM = 4;
/** Google clamps the vertical field of view of the viewport to this range, degrees. */
export const STREET_VIEW_MIN_VFOV = 15;
export const STREET_VIEW_MAX_VFOV = 90;
/** Aliases kept for existing callers. */
export const MIN_VFOV = STREET_VIEW_MIN_VFOV;
export const MAX_VFOV = STREET_VIEW_MAX_VFOV;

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

/** Zoom Google actually renders at: non-finite → 1, then clamped to [0, 4]. */
export function streetViewEffectiveZoom(zoom: number): number {
  return clamp(Number.isFinite(zoom) ? zoom : 1, STREET_VIEW_MIN_ZOOM, STREET_VIEW_MAX_ZOOM);
}

/**
 * Field of view of the Street View viewport for a zoom and viewport aspect (width / height):
 * tan(hFov / 2) = 2^(1 − zoom), then the vertical FOV clamped to [15°, 90°] (see the header).
 * `hFovDeg` is always consistent with `vFovDeg` at this aspect, i.e. exactly what a three.js
 * PerspectiveCamera with `fov = vFovDeg` renders.
 */
export function streetViewFov(zoom: number, aspect: number): { hFovDeg: number; vFovDeg: number } {
  const a = safeAspect(aspect);
  const tanH = Math.pow(2, 1 - streetViewEffectiveZoom(zoom));
  const vFovDeg = clamp((2 * Math.atan(tanH / a)) / DEG, STREET_VIEW_MIN_VFOV, STREET_VIEW_MAX_VFOV);
  const hFovDeg = (2 * Math.atan(Math.tan((vFovDeg / 2) * DEG) * a)) / DEG;
  return { hFovDeg, vFovDeg };
}

/**
 * Focal length of Google's Street View projection in CSS pixels for a `width` x `height` viewport:
 * (width / 2) · 2^(zoom − 1), clamped so the vertical FOV stays within [15°, 90°]. A world
 * direction at angle θ off the view axis lands f · tan θ pixels from the viewport centre.
 */
export function streetViewFocalPx(zoom: number, width: number, height: number): number {
  const w = Number.isFinite(width) && width > 0 ? width : 1;
  const h = Number.isFinite(height) && height > 0 ? height : 1;
  const { vFovDeg } = streetViewFov(zoom, w / h);
  return h / 2 / Math.tan((vFovDeg / 2) * DEG);
}

/**
 * Horizontal FOV of the Street View viewport (degrees). `aspect` defaults to 1. On landscape
 * viewports this is 2·atan(2^(1 − zoom)) — 90° at zoom 1, ~53.1° at 2, ~28.1° at 3 — until the
 * vertical clamp binds (1440x900: ~116° at zoom ≤ 0.32, ~23.8° at zoom 4).
 */
export function streetViewHorizontalFovDeg(zoom: number, aspect = 1): number {
  return streetViewFov(zoom, aspect).hFovDeg;
}

/** three.js PerspectiveCamera.fov (vertical, degrees) for a Street View zoom and viewport aspect. */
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
 * Orients `camera` (at whatever position the caller set) to match a Street View POV: yaw by
 * heading, then pitch, no roll — Google's own camera model. `aspect` is the viewport width /
 * height. `headingOffsetDeg` is a user nudge for compass drift; pitch is clamped just short of
 * ±90° so lookAt never degenerates against the Z-up vector.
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
export function frontageEdge(plot: PlotGeom, roadEdgeIndices: number[]): PlotEdge | null {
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

/**
 * How far into the road to look for the near-side panorama: the middle of the near half of the
 * carriageway (a quarter of the road width, clamped to 4–10 m), or 8 m when the width is unknown.
 */
export function nearSideOffset(roadWidth?: number | null): number {
  if (!roadWidth || !Number.isFinite(roadWidth) || roadWidth <= 0) return STREET_NEAR_OFFSET;
  return clamp(roadWidth / 4, 4, 10);
}

/**
 * The near-side panorama query point: off the midpoint of the best road frontage (same edge as
 * `pickInitialStreetPoint`), in the near half of the road. `roadWidths` is keyed by plot edge index.
 */
export function pickNearSideViewpoint(plot: PlotGeom, roadEdgeIndices: number[], roadWidths?: Record<number, number>): StreetPoint {
  const edge = frontageEdge(plot, roadEdgeIndices);
  return pointOffEdge(plot, edge, nearSideOffset(edge ? roadWidths?.[edge.index] : undefined));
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

// ---------------------------------------------------------------------------------------------
// Moving between panoramas. Measured in Chromium against live Street View (link arrows, click-to-go,
// arrow keys, revisits; desktop and phone): pano_changed; often fly-through frames (a translated
// camera no rotation-only overlay can match); the new location metadata (until then getPosition()
// is still the OLD panorama); two "scene ready" steps around the new panorama's zoom-0 tile; the
// first frame of the new panorama; then its detail tiles. Click-to-go and the arrow keys fly first
// and change panorama at the end. Every fly frame and scene step re-emits pov_changed with an
// unchanged POV — and so does a drag whose pointer holds still, which is why isMoveStep() ignores
// repeats while a pointer is down. Google prefetches only zoom-0 tiles of neighbouring panoramas and
// requests detail (zoom >= 1) once a panorama is on screen, which makes a detail request the "it is
// showing" signal.

/** After a move the overlay returns once the new panorama's detail was requested and no step came for this long, ms. */
export const FLY_SETTLE_MS = 300;
/** ...or, when Google had the imagery already (prefetched / revisited, so it requests nothing), this long after the last step, ms. */
export const IMAGERY_SETTLE_MS = 1500;
/** ...or, where the browser does not report Google's tile requests at all, this long after the last step, ms. */
export const BLIND_SETTLE_MS = 1500;
/**
 * ...or this long when the panorama has not changed (yet): click-to-go and the arrow keys fly first
 * and change panorama only once the target is ready; a click that does not navigate rarely flies, ms.
 */
export const NO_MOVE_SETTLE_MS = 2000;
/**
 * ...and only once the page has rendered this many animation frames since the last step. A slow GPU
 * can stall rendering for seconds right after the new imagery arrived (timers keep firing, frames
 * do not), and Google draws the new panorama in the first frames it gets.
 */
export const SETTLE_MIN_FRAMES = 3;
/** ...but never longer than this, ms. */
export const TRANSITION_MAX_MS = 8000;
/**
 * A repeated (unchanged) POV within this long after a click on the photo, an arrow key or a
 * panorama change is a fly-through frame (Google may start the fly ~0.3 s after pano_changed), ms.
 */
export const NAV_INTENT_MS = 2500;
/** A press that moves less than this before release is a click (click-to-go); more is a drag (looking around), CSS px. */
export const CLICK_SLOP_PX = 8;
/** ...and is released within this long, ms. */
export const CLICK_MAX_MS = 800;

/** Whether a press–release on the photo was a click (Google's click-to-go) rather than a drag. */
export function isClick(dx: number, dy: number, ms: number): boolean {
  return Math.hypot(dx, dy) < CLICK_SLOP_PX && ms < CLICK_MAX_MS;
}

/** One pov_changed event, as the overlay sees it. */
export interface PovEvent {
  /** The rendered view (heading, pitch, focal length) equals the previous event's. */
  same: boolean;
  /** A pointer is pressed on the panorama: the user is dragging the view. */
  dragging: boolean;
  /** The overlay is hidden for a move in progress. */
  hidden: boolean;
  /**
   * ms since the pending navigation intent: a click on the photo, ArrowUp / ArrowDown or a panorama
   * change, until the move it started has settled or a drag shows the user is only looking around
   * (Infinity when none is pending).
   */
  sinceIntent: number;
}

/**
 * Whether a pov_changed is a step of a move (a fly-through frame or scene step) that hides, or keeps
 * hiding, the overlay. Google re-emits the unchanged POV on every fly-through frame — but it does the
 * same whenever a dragging pointer holds still (measured: one per held-still pointer move, desktop and
 * touch) and at the end of a zoom animation. Those are the user looking around, so a repeated POV
 * counts only with no pointer down, and only while a move is in progress or one was just asked for.
 */
export function isMoveStep(e: PovEvent): boolean {
  if (!e.same || e.dragging) return false;
  return e.hidden || e.sinceIntent < NAV_INTENT_MS;
}

/** Re-query the panorama only when the viewpoint moves farther than this (another frontage), metres. */
export const VIEWPOINT_REQUERY_M = 5;

/**
 * Whether two viewpoints lead to the same Street View session. Road data refining while the viewer is
 * open (a width arriving moves the near-side query by at most 4 m) must not tear down the panorama the
 * user is walking around in; a different frontage edge or plot must.
 */
export function sameViewpoint(a: StreetPoint, b: StreetPoint, tolM = VIEWPOINT_REQUERY_M): boolean {
  return a.edgeIndex === b.edgeIndex && distanceMeters(a.queryPos, b.queryPos) <= tolM && distanceMeters(a.target, b.target) <= tolM;
}

/** Panorama id and zoom level of a Street View tile request URL (`…?panoid=…&zoom=…`), else null. */
export function parseStreetViewTileUrl(url: string): { pano: string; zoom: number } | null {
  const m = /[?&]panoid=([^&#]+)/.exec(url);
  if (!m) return null;
  let pano = m[1];
  try {
    pano = decodeURIComponent(pano);
  } catch {
    /* keep raw */
  }
  const z = /[?&]zoom=(\d+)/.exec(url);
  return { pano, zoom: z ? Number(z[1]) : 0 };
}

/** What is known about a move in progress (times in ms on one clock, e.g. performance.now()). */
export interface PanoramaTransition {
  now: number;
  /** When the overlay was hidden for this move. */
  hiddenAt: number;
  /** Last fly-through frame / scene step (a repeated, unchanged POV). */
  lastStep: number;
  /** Animation frames the page has rendered since lastStep. */
  frames: number;
  /** getLocation().pano === getPano(): getPosition() is the new panorama's. */
  locationSynced: boolean;
  /** getPano() differs from the panorama the overlay is anchored to. */
  moved: boolean;
  /** The browser reports Google's tile requests (Resource Timing). */
  tilesObservable: boolean;
  /** Any tile of the current panorama has loaded (prefetch and earlier visits count). */
  imagery: boolean;
  /** Start of the latest detail (zoom >= 1) tile request for the current panorama. */
  detailStart?: number;
}

/** Whether the overlay may be shown again, re-anchored at the current panorama. */
export function panoramaSettled(t: PanoramaTransition): boolean {
  if (t.now - t.hiddenAt >= TRANSITION_MAX_MS) return true;
  if (!t.locationSynced || t.frames < SETTLE_MIN_FRAMES) return false;
  const quiet = t.now - t.lastStep;
  if (!t.moved) return quiet >= NO_MOVE_SETTLE_MS;
  if (quiet < FLY_SETTLE_MS) return false;
  if (!t.tilesObservable) return quiet >= BLIND_SETTLE_MS;
  if (!t.imagery) return false; // no imagery for it yet: the old view is still on screen
  if ((t.detailStart ?? -Infinity) >= t.hiddenAt) return true; // detail requested: it is on screen
  return quiet >= IMAGERY_SETTLE_MS;
}
