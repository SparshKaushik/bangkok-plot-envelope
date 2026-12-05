// Camera helpers for the full-bleed HUD: fit-to-plot with HUD-aware padding, and a street-level view with its Google Street View link.
import type { Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';
import type { PlotGeom } from '../geo/plot';
import type { EdgeRow } from './EdgePopover';

/** How far outside the edge the viewer stands (m): roughly the far kerb of a typical soi. */
export const STAND_OFF = 28;
export const STREET_PITCH = 82;
export const STREET_ZOOM = 19.1;

export interface CameraState {
  center: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
  maxPitch: number;
  maxZoom: number;
}

/** Edges worth a street view: roads (widest first), else every edge (longest first). */
export function streetEdges(plot: PlotGeom, rows: EdgeRow[]): number[] {
  const roads = plot.edges.map((_, i) => i).filter((i) => rows[i]?.spec.kind === 'road');
  if (roads.length) {
    const w = (i: number) => (rows[i].spec.roadWidth ?? 0) + (rows[i].spec.isPublic ? 100 : 0);
    return roads.sort((a, b) => w(b) - w(a) || plot.edges[b].length - plot.edges[a].length);
  }
  return plot.edges.map((_, i) => i).sort((a, b) => plot.edges[b].length - plot.edges[a].length);
}

/** Viewer point STAND_OFF m outside edge `i`'s midpoint, looking back at the plot centroid. */
export function streetShot(plot: PlotGeom, i: number) {
  const e = plot.edges[i];
  const mid: [number, number] = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
  const eye: [number, number] = [mid[0] + STAND_OFF * e.normal[0], mid[1] + STAND_OFF * e.normal[1]];
  const n = plot.xy.length;
  const c: [number, number] = [plot.xy.reduce((s, p) => s + p[0], 0) / n, plot.xy.reduce((s, p) => s + p[1], 0) / n];
  // local frame: x east, y north → compass bearing
  const heading = ((Math.atan2(c[0] - eye[0], c[1] - eye[1]) * 180) / Math.PI + 360) % 360;
  return { eye: plot.frame.toLngLat(eye), mid: plot.frame.toLngLat(mid), heading };
}

export function saveCamera(map: MLMap): CameraState {
  const c = map.getCenter();
  return {
    center: [c.lng, c.lat],
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    maxPitch: map.getMaxPitch(),
    maxZoom: map.getMaxZoom(),
  };
}

/** Ease down to a low street-level oblique on edge `i`: the frontage centred, bearing from the viewer point
 *  (STAND_OFF m outside the edge) toward the plot centroid, pitch STREET_PITCH, zoom STREET_ZOOM. A camera
 *  literally 28 m away would show only the façade; this keeps the whole massing and its neighbours in frame. */
export function flyStreet(map: MLMap, plot: PlotGeom, i: number) {
  const s = streetShot(plot, i);
  if (map.getMaxPitch() < STREET_PITCH) map.setMaxPitch(85);
  map.easeTo({ center: s.mid, zoom: STREET_ZOOM, pitch: STREET_PITCH, bearing: s.heading, duration: 1300, essential: true });
}

export function restoreCamera(map: MLMap, c: CameraState) {
  map.easeTo({
    center: c.center,
    zoom: Math.min(c.zoom, c.maxZoom),
    pitch: Math.min(c.pitch, c.maxPitch),
    bearing: c.bearing,
    duration: 1100,
    essential: true,
  });
  map.once('moveend', () => resetLimits(map, c));
}

/** Put back the pitch/zoom limits street view raised. */
export function resetLimits(map: MLMap, c: CameraState) {
  if (map.getMaxPitch() !== c.maxPitch) map.setMaxPitch(c.maxPitch);
  if (map.getMaxZoom() !== c.maxZoom) map.setMaxZoom(c.maxZoom);
}

export function googleStreetViewUrl(eye: LngLat, heading: number): string {
  const q = new URLSearchParams({
    api: '1',
    map_action: 'pano',
    viewpoint: `${eye[1].toFixed(6)},${eye[0].toFixed(6)}`,
    heading: heading.toFixed(0),
    pitch: '8',
    fov: '90',
  });
  return `https://www.google.com/maps/@?${q.toString()}`;
}

/** Fit the plot in the free area between the top HUD bar and the bottom design dock. */
export function fitPlot(map: MLMap, ring: LngLat[], opts: { dock: boolean; duration?: number } = { dock: true }) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const { clientWidth: w } = map.getContainer();
  const phone = w <= 720;
  const padding = phone
    ? { left: 30, right: 64, top: 120, bottom: opts.dock ? 200 : 60 }
    : { left: 80, right: 80, top: 130, bottom: opts.dock ? 170 : 90 };
  map.fitBounds(
    [
      [Math.min(...xs), Math.min(...ys)],
      [Math.max(...xs), Math.max(...ys)],
    ],
    { padding, pitch: 58, bearing: map.getBearing(), maxZoom: 17.6, duration: opts.duration ?? 1400 },
  );
}
