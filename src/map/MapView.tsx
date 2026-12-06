import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map as MLMap, StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  ALL_BUILDING_LAYERS,
  addOvertureBuildings,
  applyBuildingState,
  COLLISION_LAYERS,
  heightInfo,
  isMapTheme,
  NO_HIGHLIGHTS,
  resolveBuildingsSource,
  type CollisionHighlights,
  type MapTheme,
} from './buildings';
import { createPlotDraw, type PlotDraw } from './draw';
import { ThreeLayer } from './threeLayer';
import { SatelliteBuildingsLayer } from './satelliteBuildings';
import { EdgeOverlay, type EdgeLabel } from './edgeOverlay';
import { detectCollisions, extractMapBuildings, type CollisionReport, type OnSiteBuilding } from './collision';
import { createDemolitionController, type DemolitionController, type RoadHint, type RoadResolver } from './demolition';
import { makeFrame, type LngLat, type XY } from '../geo/local';
import type { PlotGeom } from '../geo/plot';

maplibregl.setWorkerUrl(workerUrl);
const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);
const buildingsSource = resolveBuildingsSource();

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export type { MapTheme };

/** OSM road classes cars use (the crane parks on one of these). */
const VEHICULAR_ROADS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'busway'];

/**
 * Hybrid satellite basemap: Esri World Imagery under faint OpenFreeMap road lines and white road names. The
 * `openmaptiles` vector source is kept so road detection (`querySourceFeatures('openmaptiles', …)`) works as
 * on the other themes; its layers make MapLibre load the `transportation` and `transportation_name` tiles.
 */
export const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    'esri-imagery': {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    openmaptiles: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  },
  layers: [
    { id: 'satellite-background', type: 'background', paint: { 'background-color': '#0b1220' } },
    { id: 'satellite-imagery', type: 'raster', source: 'esri-imagery', paint: { 'raster-contrast': 0.06, 'raster-saturation': -0.08 } },
    {
      id: 'satellite-roads',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], VEHICULAR_ROADS, true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-opacity': 0.16,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 0.5, 16, 2.5, 19, 7],
      },
    },
    {
      id: 'satellite-road-labels',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ''],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 13],
        'text-letter-spacing': 0.02,
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(15, 23, 42, 0.85)', 'text-halo-width': 1.4 },
    },
  ],
};

const STYLES: Record<MapTheme, string | StyleSpecification> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
  satellite: SATELLITE_STYLE,
};

/** Theme named by a `bkk-theme` event: `detail` is 'dark' | 'light' | 'satellite' or `{ theme }`. */
function themeFromEvent(e: Event): MapTheme | null {
  const d = (e as CustomEvent<unknown>).detail;
  const v = typeof d === 'string' ? d : d && typeof d === 'object' ? (d as { theme?: unknown }).theme : null;
  return isMapTheme(v) ? v : null;
}

function documentTheme(): MapTheme | null {
  const v = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
  return isMapTheme(v) ? v : null;
}

/**
 * Finds the drivable OSM road (from the loaded basemap tiles) nearest each building, for the crane to park
 * on. Buildings are in the local frame around `origin`. Undefined when no basemap road tiles are loaded.
 */
function osmRoadResolver(map: MLMap, origin: LngLat): RoadResolver | undefined {
  if (!map.getSource('openmaptiles')) return undefined;
  let feats: ReturnType<MLMap['querySourceFeatures']>;
  try {
    feats = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' });
  } catch {
    return undefined;
  }
  const frame = makeFrame(origin);
  const segs: [XY, XY][] = [];
  for (const f of feats) {
    const p = f.properties as Record<string, unknown>;
    if (!VEHICULAR_ROADS.includes(String(p.class ?? '')) || p.brunnel === 'tunnel' || p.brunnel === 'bridge') continue;
    const g = f.geometry;
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const l of lines) {
      const xy = (l as LngLat[]).map(frame.toXY);
      for (let i = 1; i < xy.length; i++) {
        const [a, b] = [xy[i - 1], xy[i]];
        if (Math.min(Math.hypot(...a), Math.hypot(...b)) < 700) segs.push([a, b]);
      }
    }
  }
  if (!segs.length) return undefined;
  return (centre, radius) => {
    let best: RoadHint | null = null;
    let bestD = radius + 45; // farther than this the crane would need an absurd boom
    for (const [a, b] of segs) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const L2 = dx * dx + dy * dy;
      if (L2 < 1e-6) continue;
      const t = Math.max(0, Math.min(1, ((centre[0] - a[0]) * dx + (centre[1] - a[1]) * dy) / L2));
      const q: XY = [a[0] + t * dx, a[1] + t * dy];
      const d = Math.hypot(q[0] - centre[0], q[1] - centre[1]);
      if (d < bestD) {
        bestD = d;
        const L = Math.sqrt(L2);
        best = { origin: q, dir: [dx / L, dy / L] };
      }
    }
    return best;
  };
}

const sameRing = (a: LngLat[] | null, b: LngLat[] | null) =>
  !!a && !!b && a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

export interface MapHandle {
  startDrawing(): void;
  cancelDrawing(): void;
  setPlot(ring: LngLat[]): void;
  clearPlot(): void;
  flyTo(center: LngLat, zoom?: number): void;
  fitPlot(ring: LngLat[]): void;
  getMap(): MLMap | null;
  three(): ThreeLayer | null;
  edges(): EdgeOverlay | null;
  /** Ease down to eye level at `cameraLngLat`, looking along `bearing` (towards `targetLngLat`). */
  enterStreetView(targetLngLat: LngLat, cameraLngLat: LngLat, bearing: number): void;
  /** Ease back to the aerial camera saved by `enterStreetView`. */
  exitStreetView(): void;
  /**
   * Existing buildings on the plot and close neighbours, from the loaded Overture tiles. Reports what the
   * data holds, including buildings currently hidden by `demolishBuildings`.
   */
  scanCollisions(plot: PlotGeom): CollisionReport;
  /**
   * Tint buildings on the map: on-site ones amber-orange, close neighbours golden, and the hovered one (e.g.
   * from the collision card) rose (on site) or cyan (neighbour). Demolished buildings stay hidden. Survives
   * basemap theme swaps.
   */
  setCollisionHighlights(opts: { onSiteIds: string[]; nearbyIds: string[]; hoveredId: string | null }): void;
  /**
   * Add these buildings to the demolished set (hidden on the map) and play a random 3D demolition for each
   * one not already demolished (1.4–3 s; several start ~180 ms apart). Calls run concurrently. `roadHint`
   * (plot-local metres) is where the wrecking-ball crane parks; by default the nearest OSM road.
   * `onComplete` runs when this call's animations finish (at once if there is nothing new to demolish).
   */
  demolishBuildings(buildings: OnSiteBuilding[], onComplete?: () => void, roadHint?: { origin: XY; dir: XY }): void;
  /** Show demolished buildings again (stopping their animations): only `ids` if given, else all of them. */
  restoreBuildings(ids?: string[]): void;
}

interface SavedCamera {
  center: maplibregl.LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
}

interface Props {
  initialCenter: LngLat;
  initialZoom: number;
  onPlotChange(ring: LngLat[] | null): void;
  onDrawingChange(drawing: boolean): void;
  onReady?(): void;
  onEdgeSelect?(i: number): void;
  /** One-finger / primary-button drag orbits the camera (bearing + pitch) instead of panning. Default false. */
  orbitMode?: boolean;
  /**
   * Basemap theme. Default 'dark'. A `bkk-theme` window event (detail 'dark' | 'light' | 'satellite' or
   * `{ theme }`) also switches it; the latest of the two wins.
   */
  theme?: MapTheme;
}

/** Degrees of bearing per pixel of horizontal drag, and of pitch per pixel of vertical drag. */
const ORBIT_BEARING_PER_PX = 0.35;
const ORBIT_PITCH_PER_PX = 0.28;
const ORBIT_MAX_PITCH = 85;
/** Pixels a drag must travel before the click that ends it is swallowed. */
const ORBIT_CLICK_TOLERANCE = 3;
/** Pixels a right-button press must travel before it orbits; less is a right-click (terra-draw deletes a corner). */
const RIGHT_DRAG_THRESHOLD = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Orbit drag: turn (horizontal) and tilt (vertical) around the screen centre, linearly, wherever the drag
 * starts. Starts on Option/Alt + primary drag, middle-button drag, right-button drag (incl. a Mac trackpad
 * two-finger press-and-drag) past 4 px, or a one-pointer drag in orbit mode. MapLibre's own `dragRotate` is
 * off: its right-button rotate flipped direction mid-drag on Mac trackpads.
 *
 * A right-button press is held back (terra-draw and MapLibre don't see it) until it either moves past 4 px,
 * which makes it an orbit and swallows its moves, release and context menu, or is released sooner, which
 * makes it a right-click: the held pointerdown (and, on macOS, the contextmenu fired at press) is replayed to
 * the canvas just before the real pointerup, so terra-draw still deletes the corner under the pointer.
 * (Letting the pointerdown through at once would leave terra-draw in its pre-drag state after an orbit, and
 * the next hover would drag a vertex.)
 *
 * Listens in the capture phase on the canvas container, so it runs before terra-draw (bound to the canvas)
 * and MapLibre's handlers (bound to the container, bubble phase). Cancelling `pointerdown` stops the browser's
 * compatibility mouse events, so `dragPan`/`dragRotate` never see a mouse orbit; a one-finger touch orbit
 * also swallows its touch events until a second finger lands, which hands over to MapLibre's native
 * two-finger pinch / rotate / pitch.
 */
function attachOrbitControls(
  map: MLMap,
  opts: { orbitMode: () => boolean; drawing: () => boolean; classTarget: HTMLElement },
): (() => void) & { sync: () => void } {
  const el = map.getCanvasContainer();
  const canvas = map.getCanvas();
  const touches = new Set<number>();
  /** ≥2 touch pointers have been down during the current touch gesture (cleared when all lift). */
  let multiTouch = false;
  /** Swallow touch events from MapLibre while a one-finger orbit runs. */
  let blockTouch = false;
  let suppressClick = false;
  let altHeld = false;
  /** An Option/Alt orbit happened while Alt was held (its release must not open the Firefox menu bar). */
  let altOrbited = false;
  let orbit: {
    pointerId: number;
    touch: boolean;
    x: number;
    y: number;
    bearing: number;
    pitch: number;
    moved: boolean;
  } | null = null;
  let pending: { bearing: number; pitch: number } | null = null;
  let raf = 0;
  /** A right-button press not yet moved past the threshold, with what was held back from it. */
  let right: {
    pointerId: number;
    x: number;
    y: number;
    bearing: number;
    pitch: number;
    down: PointerEvent;
    menu: MouseEvent | null;
  } | null = null;
  /** Re-dispatching held events: let them through untouched. */
  let replaying = false;
  /** Swallow the contextmenu that follows a right-drag release (Windows / Linux fire it on mouseup). */
  let swallowMenuUntil = 0;

  /** Replay a held right-click to the canvas (terra-draw), ahead of its real pointerup. */
  const replayRightClick = (r: NonNullable<typeof right>) => {
    const d = r.down;
    replaying = true;
    try {
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          composed: true,
          pointerId: d.pointerId,
          pointerType: d.pointerType,
          isPrimary: d.isPrimary,
          clientX: d.clientX,
          clientY: d.clientY,
          screenX: d.screenX,
          screenY: d.screenY,
          button: 2,
          buttons: d.buttons || 2,
          altKey: d.altKey,
          ctrlKey: d.ctrlKey,
          metaKey: d.metaKey,
          shiftKey: d.shiftKey,
        }),
      );
      if (r.menu) {
        const m = r.menu;
        canvas.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: m.clientX,
            clientY: m.clientY,
            screenX: m.screenX,
            screenY: m.screenY,
            button: 2,
            buttons: m.buttons,
            ctrlKey: m.ctrlKey,
          }),
        );
      }
    } finally {
      replaying = false;
    }
  };

  const syncCursor = () => {
    const ready = !orbit && (altHeld || (opts.orbitMode() && !opts.drawing()));
    opts.classTarget.classList.toggle('orbit-ready', ready);
    opts.classTarget.classList.toggle('orbit-dragging', !!orbit);
  };

  const flush = () => {
    raf = 0;
    if (!pending) return;
    map.jumpTo(pending);
    pending = null;
  };

  const end = () => {
    const o = orbit;
    if (!o) return;
    orbit = null;
    if (raf) cancelAnimationFrame(raf);
    flush();
    if (o.moved) {
      // The browser may still send a click for the press that started the drag; it is not a click.
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 60);
    }
    try {
      if (el.hasPointerCapture(o.pointerId)) el.releasePointerCapture(o.pointerId);
    } catch {
      /* pointer already gone */
    }
    syncCursor();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (replaying) return;
    right = null; // a new press: any held right-press was released elsewhere
    if (e.pointerType === 'touch') {
      touches.add(e.pointerId);
      if (touches.size >= 2) {
        multiTouch = true;
        // A second finger: hand the gesture to MapLibre's two-finger pinch / rotate / pitch.
        if (orbit?.touch) {
          blockTouch = false;
          end();
        }
        return;
      }
    }
    if (orbit || e.target !== canvas) return; // markers / edge labels keep their own clicks
    if (e.button === 2 && e.pointerType !== 'touch') {
      // Hold it: an orbit once it moves past the threshold, else replayed as a right-click on release.
      e.stopPropagation();
      right = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, bearing: map.getBearing(), pitch: map.getPitch(), down: e, menu: null };
      return;
    }
    const alt = e.altKey && e.button === 0;
    const middle = e.button === 1;
    const mode = opts.orbitMode() && !opts.drawing() && e.isPrimary && (e.pointerType === 'touch' || e.button === 0) && touches.size <= 1;
    if (!alt && !middle && !mode) return;
    e.stopPropagation();
    e.preventDefault();
    map.stop();
    orbit = {
      pointerId: e.pointerId,
      touch: e.pointerType === 'touch',
      x: e.clientX,
      y: e.clientY,
      bearing: map.getBearing(),
      pitch: map.getPitch(),
      moved: false,
    };
    blockTouch = orbit.touch;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    syncCursor();
  };

  const onPointerMove = (e: PointerEvent) => {
    if (replaying) return;
    if (e.pointerType === 'mouse' && e.altKey !== altHeld && !orbit) {
      altHeld = e.altKey;
      syncCursor();
    }
    if (right && e.pointerId === right.pointerId) {
      if (!(e.buttons & 2)) {
        right = null; // released outside the map
      } else if (Math.hypot(e.clientX - right.x, e.clientY - right.y) > RIGHT_DRAG_THRESHOLD) {
        // A right-drag: orbit from where the press started, swallowing the rest of the gesture.
        map.stop();
        orbit = {
          pointerId: right.pointerId,
          touch: false,
          x: right.x,
          y: right.y,
          bearing: right.bearing,
          pitch: right.pitch,
          moved: true,
        };
        right = null;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* capture is best effort */
        }
        syncCursor();
      }
    }
    if (orbit && e.pointerId === orbit.pointerId) {
      e.stopPropagation();
      e.preventDefault();
      const dx = e.clientX - orbit.x;
      const dy = e.clientY - orbit.y;
      if (!orbit.moved && Math.hypot(dx, dy) >= ORBIT_CLICK_TOLERANCE) orbit.moved = true;
      if (e.altKey) altOrbited = true;
      const maxPitch = Math.min(ORBIT_MAX_PITCH, map.getMaxPitch());
      const minPitch = Math.max(0, map.getMinPitch());
      pending = {
        bearing: orbit.bearing + dx * ORBIT_BEARING_PER_PX,
        pitch: clamp(orbit.pitch - dy * ORBIT_PITCH_PER_PX, minPitch, maxPitch),
      };
      if (!raf) raf = requestAnimationFrame(flush);
      return;
    }
    // During a pinch, keep terra-draw from dragging the plot or a vertex with the first finger.
    if (multiTouch && e.pointerType === 'touch') e.stopPropagation();
  };

  const onPointerUp = (e: PointerEvent) => {
    if (replaying) return;
    if (e.pointerType === 'touch') touches.delete(e.pointerId);
    if (right && e.pointerId === right.pointerId) {
      // A plain right-click: hand terra-draw the held press; this real pointerup follows it to the canvas.
      const r = right;
      right = null;
      // Released off the map (over the HUD): terra-draw never saw the press, so there is nothing to replay.
      if (e.type === 'pointerup' && e.target === canvas) replayRightClick(r);
      return;
    }
    if (orbit && e.pointerId === orbit.pointerId) {
      e.stopPropagation();
      e.preventDefault();
      if (e.button === 2) swallowMenuUntil = performance.now() + 600;
      end();
    } else if (multiTouch && e.pointerType === 'touch' && opts.drawing()) {
      // Lifting from a pinch must not drop a polygon vertex.
      e.stopPropagation();
    }
    if (e.pointerType === 'touch' && touches.size === 0) multiTouch = false;
  };

  const onTouch = (e: TouchEvent) => {
    if (!blockTouch) return;
    if (e.touches.length >= 2) {
      blockTouch = false;
      end();
      return; // MapLibre's two-finger handlers take over from here
    }
    e.stopPropagation();
    if (e.type === 'touchmove' && e.cancelable) e.preventDefault();
    if ((e.type === 'touchend' || e.type === 'touchcancel') && e.touches.length === 0) blockTouch = false;
  };

  // Chrome can drop the capture a right-drag takes mid-gesture (its contextmenu already fired at the press):
  // a mouse orbit with a button still held carries on, fed by the window listeners below.
  const onLostCapture = (e: PointerEvent) => {
    if (orbit && !orbit.touch && e.pointerId === orbit.pointerId && e.buttons) return;
    end();
  };
  // Moves and releases over the HUD (outside the map container) still drive and end an orbit.
  const outside = (e: Event) => !(e.target instanceof Node) || !el.contains(e.target);
  const onWindowMove = (e: PointerEvent) => {
    if (orbit && outside(e)) onPointerMove(e);
  };
  const onWindowUp = (e: PointerEvent) => {
    if ((orbit || right) && outside(e)) onPointerUp(e);
  };

  const onContextMenu = (e: MouseEvent) => {
    if (replaying || e.target !== canvas) return;
    // Never the browser menu over the map (MapLibre's rotate handler used to prevent it).
    e.preventDefault();
    if (right) {
      // macOS fires it on press: hold it with the press.
      right.menu = e;
      e.stopPropagation();
    } else if (orbit || performance.now() < swallowMenuUntil) {
      swallowMenuUntil = 0;
      e.stopPropagation();
    }
  };

  const onClick = (e: MouseEvent) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.stopPropagation();
    e.preventDefault();
  };
  // Middle-button autoscroll (Windows) and any stray mousedown from a mouse orbit.
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 1 || orbit) {
      e.preventDefault();
      if (orbit) e.stopPropagation();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Alt') return;
    const down = e.type === 'keydown';
    // Firefox on Windows/Linux focuses the menu bar on a lone Alt release; not after an orbit.
    if (!down && altOrbited) e.preventDefault();
    altOrbited = false;
    if (altHeld !== down) {
      altHeld = down;
      syncCursor();
    }
  };
  const onBlur = () => {
    right = null;
    altHeld = false;
    touches.clear();
    multiTouch = false;
    blockTouch = false;
    end();
    syncCursor();
  };

  const capture = { capture: true } as const;
  const captureActive = { capture: true, passive: false } as const;
  el.addEventListener('pointerdown', onPointerDown, captureActive);
  el.addEventListener('pointermove', onPointerMove, captureActive);
  el.addEventListener('pointerup', onPointerUp, captureActive);
  el.addEventListener('pointercancel', onPointerUp, captureActive);
  el.addEventListener('lostpointercapture', onLostCapture, capture);
  window.addEventListener('pointermove', onWindowMove, captureActive);
  window.addEventListener('pointerup', onWindowUp, captureActive);
  window.addEventListener('pointercancel', onWindowUp, captureActive);
  el.addEventListener('touchstart', onTouch, captureActive);
  el.addEventListener('touchmove', onTouch, captureActive);
  el.addEventListener('touchend', onTouch, captureActive);
  el.addEventListener('touchcancel', onTouch, captureActive);
  el.addEventListener('mousedown', onMouseDown, capture);
  el.addEventListener('click', onClick, capture);
  el.addEventListener('contextmenu', onContextMenu, captureActive);
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  window.addEventListener('blur', onBlur);
  syncCursor();

  const detach = () => {
    end();
    el.removeEventListener('pointerdown', onPointerDown, captureActive);
    el.removeEventListener('pointermove', onPointerMove, captureActive);
    el.removeEventListener('pointerup', onPointerUp, captureActive);
    el.removeEventListener('pointercancel', onPointerUp, captureActive);
    el.removeEventListener('lostpointercapture', onLostCapture, capture);
    window.removeEventListener('pointermove', onWindowMove, captureActive);
    window.removeEventListener('pointerup', onWindowUp, captureActive);
    window.removeEventListener('pointercancel', onWindowUp, captureActive);
    el.removeEventListener('touchstart', onTouch, captureActive);
    el.removeEventListener('touchmove', onTouch, captureActive);
    el.removeEventListener('touchend', onTouch, captureActive);
    el.removeEventListener('touchcancel', onTouch, captureActive);
    el.removeEventListener('mousedown', onMouseDown, capture);
    el.removeEventListener('click', onClick, capture);
    el.removeEventListener('contextmenu', onContextMenu, captureActive);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onKey);
    window.removeEventListener('blur', onBlur);
    opts.classTarget.classList.remove('orbit-ready', 'orbit-dragging');
  };
  return Object.assign(detach, { sync: syncCursor });
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const drawRef = useRef<PlotDraw | null>(null);
  const threeRef = useRef<ThreeLayer | null>(null);
  const edgesRef = useRef<EdgeOverlay | null>(null);
  const drawingRef = useRef(false);
  const aerialRef = useRef<SavedCamera | null>(null);
  const orbitModeRef = useRef(!!props.orbitMode);
  orbitModeRef.current = !!props.orbitMode;
  const orbitSyncRef = useRef<(() => void) | null>(null);
  const cb = useRef(props);
  cb.current = props;

  // Theme: the prop, or a `bkk-theme` event, whichever changed last.
  const [theme, setTheme] = useState<MapTheme>(() => props.theme ?? documentTheme() ?? 'dark');
  useEffect(() => {
    if (props.theme) setTheme(props.theme);
  }, [props.theme]);
  useEffect(() => {
    const onTheme = (e: Event) => {
      const t = themeFromEvent(e);
      if (t) setTheme(t);
    };
    window.addEventListener('bkk-theme', onTheme);
    return () => window.removeEventListener('bkk-theme', onTheme);
  }, []);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  /** Theme of the basemap style currently loaded (or loading). */
  const appliedThemeRef = useRef<MapTheme>(theme);
  /** Swaps the basemap to `themeRef.current` once the map is set up; null before. */
  const syncThemeRef = useRef<(() => void) | null>(null);

  /** Last plot ring terra-draw reported, and the edge labels last shown: restored after a basemap swap. */
  const ringRef = useRef<LngLat[] | null>(null);
  const lastEdgesRef = useRef<EdgeLabel[]>([]);
  const demolishedRef = useRef<string[]>([]);
  const highlightsRef = useRef<CollisionHighlights>(NO_HIGHLIGHTS);
  const demolitionRef = useRef<DemolitionController | null>(null);
  /** Satellite-draped 3D context buildings (satellite basemap only) and the ids it currently draws. */
  const satRef = useRef<SatelliteBuildingsLayer | null>(null);
  const texturedRef = useRef<readonly string[]>([]);
  /** Push demolished ids, collision highlights and the satellite-draped ids to the building layers. */
  const applyBuildings = () => {
    const map = mapRef.current;
    if (map) applyBuildingState(map, demolishedRef.current, highlightsRef.current, texturedRef.current);
  };

  useImperativeHandle(ref, () => {
    const handle: MapHandle = {
      startDrawing: () => drawRef.current?.startDrawing(),
      cancelDrawing: () => drawRef.current?.cancelDrawing(),
      setPlot: (ring) => drawRef.current?.setPlot(ring),
      clearPlot: () => drawRef.current?.clear(),
      flyTo: (center, zoom) => mapRef.current?.flyTo({ center, zoom: zoom ?? mapRef.current.getZoom(), pitch: 55, duration: 1600 }),
      fitPlot: (ring) => {
        const map = mapRef.current;
        if (!map) return;
        const xs = ring.map((p) => p[0]);
        const ys = ring.map((p) => p[1]);
        // keep the plot clear of the full-bleed HUD: top bar and bottom dock
        const padding =
          map.getContainer().clientWidth >= 720
            ? { left: 80, right: 80, top: 96, bottom: 155 }
            : { left: 32, right: 32, top: 84, bottom: 180 };
        map.fitBounds(
          [
            [Math.min(...xs), Math.min(...ys)],
            [Math.max(...xs), Math.max(...ys)],
          ],
          { padding, pitch: 58, bearing: map.getBearing(), maxZoom: 17.6, duration: 1400 },
        );
      },
      getMap: () => mapRef.current,
      three: () => threeRef.current,
      edges: () => edgesRef.current,
      enterStreetView: (_targetLngLat, cameraLngLat, bearing) => {
        const map = mapRef.current;
        if (!map) return;
        if (!aerialRef.current)
          aerialRef.current = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
        map.easeTo({ center: cameraLngLat, zoom: 19.1, pitch: 82, bearing, duration: 1100 });
      },
      exitStreetView: () => {
        const map = mapRef.current;
        const saved = aerialRef.current;
        aerialRef.current = null;
        if (!map || !saved) return;
        map.easeTo({ ...saved, duration: 1100 });
      },
      scanCollisions: (plot) => {
        const map = mapRef.current;
        if (!map) return { onSite: [], nearby: [] };
        return detectCollisions(plot.xy, extractMapBuildings(map, plot));
      },
      setCollisionHighlights: ({ onSiteIds, nearbyIds, hoveredId }) => {
        highlightsRef.current = { onSiteIds: [...onSiteIds], nearbyIds: [...nearbyIds], hoveredId: hoveredId ?? null };
        applyBuildings();
        satRef.current?.setHighlights(highlightsRef.current);
      },
      demolishBuildings: (buildings, onComplete, roadHint) => {
        const map = mapRef.current;
        const gone = new Set(demolishedRef.current);
        const fresh = buildings.filter((b, i) => !gone.has(b.id) && buildings.findIndex((c) => c.id === b.id) === i);
        for (const b of fresh) gone.add(b.id);
        demolishedRef.current = [...gone];
        applyBuildings();
        satRef.current?.setDemolished(demolishedRef.current);
        const ctl = demolitionRef.current;
        const three = threeRef.current;
        if (!ctl || !fresh.length) {
          onComplete?.();
          return;
        }
        const road = roadHint ?? (map && three ? osmRoadResolver(map, three.getOrigin()) : undefined);
        ctl.play(fresh, appliedThemeRef.current, onComplete, road);
      },
      restoreBuildings: (ids) => {
        demolitionRef.current?.cancel(ids);
        if (ids) {
          const back = new Set(ids);
          demolishedRef.current = demolishedRef.current.filter((id) => !back.has(id));
        } else demolishedRef.current = [];
        applyBuildings();
        satRef.current?.setDemolished(demolishedRef.current);
      },
    };
    // Dev-only hook for live checks of collisions, demolition and theme swaps from the console.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__mapView = handle;
    return handle;
  });

  useEffect(() => syncThemeRef.current?.(), [theme]);

  // Orbit mode changes only the cursor here; the controller reads the ref on each press.
  useEffect(() => orbitSyncRef.current?.(), [props.orbitMode]);

  const [glError, setGlError] = useState<string | null>(null);
  const [netError, setNetError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasWebGL2()) {
      setGlError('WebGL 2 is not available');
      return;
    }
    let map: MLMap;
    try {
      map = new maplibregl.Map({
        container: container.current!,
        style: STYLES[appliedThemeRef.current],
        center: props.initialCenter,
        zoom: props.initialZoom,
        pitch: 55,
        bearing: -20,
        maxPitch: 85,
        // Off: right-button / two-finger-press drags orbit in `attachOrbitControls` instead, linear around
        // the screen centre. MapLibre's rotate handler reversed direction mid-drag on Mac trackpads.
        // Never snap north.
        dragRotate: false,
        bearingSnap: 0,
        pitchWithRotate: true,
        // Native two-finger gestures: pinch-zoom + twist-rotate, and a vertical two-finger swipe to tilt.
        touchZoomRotate: true,
        touchPitch: true,
        canvasContextAttributes: { antialias: true },
        attributionControl: {
          compact: window.innerWidth <= 720,
          customAttribution: [
            'Zoning: <a href="https://cpudgiapp.bangkok.go.th" target="_blank">BMA CPUD</a> (2013 Comprehensive Plan)',
            'Building heights partly estimated',
          ],
        },
      });
    } catch (e) {
      setGlError(e instanceof Error ? e.message : String(e));
      return;
    }
    mapRef.current = map;
    const detachOrbit = attachOrbitControls(map, {
      orbitMode: () => orbitModeRef.current,
      drawing: () => drawingRef.current,
      classTarget: container.current!,
    });
    orbitSyncRef.current = detachOrbit.sync;
    map.on('webglcontextlost', () => setGlError('The graphics context was lost'));
    let styleLoaded = false;
    map.on('error', (e) => {
      // Tile errors are survivable; failing to load the basemap style is not.
      if (!styleLoaded) setNetError(e.error?.message ?? 'unknown error');
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    // Compact attribution (phones) starts expanded over the map; start it collapsed.
    map.once('load', () => map.getContainer().querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show'));
    // Hover a context building to see where its height comes from. One map-level handler (registered once,
    // so it survives basemap swaps) picks, in order: a collision-highlighted building, a satellite-draped 3D
    // building (raycast in the draped layer: those ids are not in the native layers), any other building.
    const hover = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'bldg-pop', offset: 12, maxWidth: '260px' });
    let hoverId: unknown = null;
    const showHover = (props: Record<string, unknown>, lngLat: maplibregl.LngLat) => {
      if (props.id !== hoverId) {
        hoverId = props.id;
        const h = heightInfo(props);
        const name = props['@name'] ? `<b>${escapeHtml(String(props['@name']))}</b><br>` : '';
        // 'mapped', not 'map': `.map` is the full-bleed map container class.
        hover.setHTML(
          `${name}<span class="hp-h">${h.estimated ? '≈ ' : ''}${h.height.toFixed(0)} m</span> ` +
            `<span class="hp-tag ${h.estimated ? 'est' : 'mapped'}">${h.estimated ? 'estimated' : 'mapped'}</span>` +
            `<div class="hp-b">${escapeHtml(h.basis)} · ${h.estimated ? 'footprint' : 'data'}: ${escapeHtml(h.source)}</div>`,
        );
      }
      hover.setLngLat(lngLat).addTo(map);
    };
    const hideHover = () => {
      hoverId = null;
      hover.remove();
    };
    const collisionLayers: readonly string[] = COLLISION_LAYERS;
    map.on('mousemove', (e) => {
      if (drawingRef.current || map.isMoving()) return;
      const layers = ALL_BUILDING_LAYERS.filter((id) => map.getLayer(id));
      const feats = layers.length ? map.queryRenderedFeatures(e.point, { layers }) : [];
      const collide = feats.find((f) => collisionLayers.includes(f.layer.id));
      if (collide) return showHover(collide.properties, e.lngLat);
      const sat = appliedThemeRef.current === 'satellite' ? satRef.current : null;
      const canvas = map.getCanvas();
      const draped = sat?.pickBuilding(e.point.x, e.point.y, canvas.clientWidth, canvas.clientHeight);
      if (draped) return showHover(draped, e.lngLat);
      if (feats[0]) return showHover(feats[0].properties, e.lngLat);
      if (hoverId !== null || hover.isOpen()) hideHover();
    });
    map.on('mouseout', hideHover);
    map.on('movestart', () => hover.remove());

    /** While restoring after a basemap swap, re-emissions of the saved plot are not plot changes. */
    let restoring: { ring: LngLat[] | null; until: number } | null = null;
    const onPlotChange = (ring: LngLat[] | null) => {
      if (restoring) {
        if (performance.now() < restoring.until && (ring === restoring.ring || sameRing(ring, restoring.ring))) return;
        restoring = null;
      }
      ringRef.current = ring;
      cb.current.onPlotChange(ring);
    };

    let ready = false;
    // Everything this app adds to the style. Runs on the first style load and again after every basemap swap
    // (`setStyle(..., { diff: false })` replaces all sources and layers).
    map.on('style.load', () => {
      styleLoaded = true;
      setNetError(null);
      const t = appliedThemeRef.current;
      const layers = map.getStyle().layers;
      // Hide the basemap's flat OSM buildings; Overture replaces them.
      for (const l of layers) {
        if (l.id === 'building' || (l.id.startsWith('building') && 'source-layer' in l && l['source-layer'] === 'building'))
          map.setLayoutProperty(l.id, 'visibility', 'none');
      }
      // Basemap fonts have no Thai glyphs (labels render as boxes), so show English names only (name:latin falls back to Thai on some Bangkok sois).
      for (const l of layers) {
        if (l.type === 'symbol' && map.getLayoutProperty(l.id, 'text-field') != null) {
          map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], '']);
        }
      }
      // Buildings, collision highlights and the 3D layer go above every basemap layer. Inserting them under
      // the first symbol layer left OpenFreeMap's upper road / bridge / BTS viaduct layers drawing over the
      // buildings and slicing through the roofs of the 3D design.
      addOvertureBuildings(map, buildingsSource, undefined, t, {
        demolishedIds: demolishedRef.current,
        highlights: highlightsRef.current,
        texturedIds: texturedRef.current,
      });

      // Satellite: buildings around the centre become 3D models with their real roof photos, between the
      // native buildings and the 3D layer (so envelopes and massing still depth-test against them).
      if (t === 'satellite') {
        let sat = satRef.current;
        if (!sat) {
          sat = new SatelliteBuildingsLayer({
            onTexturedIdsChange: (ids) => {
              texturedRef.current = ids;
              applyBuildings();
            },
          });
          satRef.current = sat;
          if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__satBuildings = sat;
        }
        sat.setDemolished(demolishedRef.current);
        sat.setHighlights(highlightsRef.current);
        map.addLayer(sat);
      }

      // One ThreeLayer for the map's lifetime: its root (plot, envelopes, massing, a running demolition)
      // carries over a swap untouched, and App's handle to it stays valid.
      let three = threeRef.current;
      if (!three) {
        three = new ThreeLayer();
        threeRef.current = three;
        demolitionRef.current = createDemolitionController(three);
        if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__demolition = demolitionRef.current;
      }
      three.setTheme(t);
      map.addLayer(three);

      const edges = new EdgeOverlay(map, (i) => cb.current.onEdgeSelect?.(i));
      const update = edges.update.bind(edges);
      edges.update = (labels) => {
        lastEdgesRef.current = labels;
        update(labels);
      };
      edgesRef.current = edges;
      if (lastEdgesRef.current.length) edges.update(lastEdgesRef.current);

      drawRef.current = createPlotDraw(map, onPlotChange, (d) => {
        drawingRef.current = d;
        orbitSyncRef.current?.();
        if (d) hover.remove();
        cb.current.onDrawingChange(d);
      });
      if (restoring?.ring && restoring.ring.length >= 3) {
        // terra-draw also re-emits on the next frames (selection changes): allow a short window.
        restoring.until = performance.now() + 800;
        drawRef.current.setPlot(restoring.ring);
      } else restoring = null;

      if (!ready) {
        ready = true;
        cb.current.onReady?.();
      }
      // The theme may have changed while this style was loading.
      if (themeRef.current !== appliedThemeRef.current) setTimeout(swapTheme, 0);
    });

    /** Swap the basemap to the current theme, carrying the plot, 3D scene, edge labels and demolitions over. */
    const swapTheme = () => {
      const next = themeRef.current;
      if (mapRef.current !== map || !ready || next === appliedThemeRef.current) return;
      if (!map.isStyleLoaded() && !styleLoaded) return; // the pending style.load handler re-checks
      appliedThemeRef.current = next;
      // A half-drawn polygon cannot survive the swap: fall back to the plot from before drawing started.
      if (drawingRef.current) drawRef.current?.cancelDrawing();
      const ring = ringRef.current;
      restoring = { ring, until: Infinity };
      hover.remove();
      hoverId = null;
      // Old edge labels are HTML markers outside the style: clear them, but remember what they showed.
      const labels = lastEdgesRef.current;
      edgesRef.current?.clear();
      lastEdgesRef.current = labels;
      edgesRef.current = null;
      drawRef.current?.destroy();
      drawRef.current = null;
      // `setStyle` drops custom layers without calling `onRemove`: free the draped buildings' GPU resources
      // and hand their ids back to the native extrusions (the next style.load re-adds the layer if needed).
      satRef.current?.deactivate();
      styleLoaded = false;
      map.setStyle(STYLES[next], { diff: false });
    };
    syncThemeRef.current = swapTheme;

    return () => {
      detachOrbit();
      orbitSyncRef.current = null;
      syncThemeRef.current = null;
      satRef.current?.dispose();
      satRef.current = null;
      demolitionRef.current?.cancel();
      demolitionRef.current = null;
      threeRef.current = null;
      edgesRef.current = null;
      drawRef.current?.destroy();
      drawRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div ref={container} className="map" />
      {glError && (
        <div className="gl-error" role="alert">
          <h2>3D map unavailable</h2>
          <p>
            This tool draws the plot, envelope and designs in 3D and needs WebGL 2. Turn on hardware acceleration in your browser settings,
            or open it in a recent Chrome, Edge, Firefox or Safari.
          </p>
          <p className="muted small">Details: {glError}</p>
        </div>
      )}
      {netError && !glError && (
        <div className="gl-error" role="alert">
          <h2>Map could not load</h2>
          <p>The basemap (OpenFreeMap) did not respond. Check your connection and reload the page.</p>
          <p className="muted small">Details: {netError}</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )}
    </>
  );
});
