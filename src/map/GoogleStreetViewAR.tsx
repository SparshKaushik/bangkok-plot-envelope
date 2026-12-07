// Google Street View with a synchronised three.js overlay of the selected concept design.
//
// The three.js scene uses the project-wide local frame (+X east, +Y north, +Z up), so
// designObject() / envelopeObject() mount unchanged at the plot origin's offset from the
// panorama. The overlay camera sits at the panorama (0, 0, eyeHeight) and copies the
// panorama's heading / pitch / zoom with Google's measured projection (streetViewMath.ts).
//
// Pixel lock depends on drawing in the SAME frame as Google: it fires pov_changed / zoom_changed
// inside its own requestAnimationFrame callback, right before it draws. Our renders therefore run
// in a microtask (same task, before paint) — a rAF of our own ran before Google's in that frame and
// always showed the previous POV, so the model trailed the photo by a frame (24-80 px) while
// spinning. Moving to another panorama, Google plays a fly-through (a translated camera no
// rotation-only overlay can match), getPosition() still returns the OLD panorama for ~100 ms and the
// old image stays on screen until the new panorama's first tile has loaded, so the overlay is hidden
// for the move and fades back in, re-anchored, once Google shows the new panorama.
//
// Viewpoint: always the near side — the panorama nearest a point in the near half of the road off
// the longest frontage. Fine-tune nudges (heading, ground, lateral, depth) correct urban-canyon
// GPS / compass drift of the panorama position.
//
// API key privacy: a user-supplied key lives only in React state. It is never written to
// localStorage / sessionStorage / cookies / IndexedDB / the URL; its only use is the Maps
// JS SDK <script> URL, which the browser sends to Google.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { PlotGeom } from '../geo/plot';
import type { LngLat, XY } from '../geo/local';
import type { Design } from '../engine/designs';
import type { Envelope } from '../engine/envelope';
import type { BuildingType } from '../engine/types';
import { designObject } from './designMesh';
import { envelopeObject, type EnvelopeStyle } from './envelopeMesh';
import { disposeGroup } from './meshes';
import {
  STREET_VIEW_EYE_HEIGHT,
  alignmentShift,
  applyStreetViewPov,
  bearingDeg,
  distanceToRings,
  isClick,
  isMoveStep,
  latLngOffsetMeters,
  panoramaSettled,
  parseStreetViewTileUrl,
  pickNearSideViewpoint,
  pointSegmentDistance,
  sameViewpoint,
  streetViewFocalPx,
  streetViewUrl,
} from './streetViewMath';

export interface GoogleStreetViewARProps {
  plot: PlotGeom;
  roadEdgeIndices: number[];
  /** Optional road width (m) per plot edge index; places the near-side panorama query in the near half of the road. */
  roadWidths?: Record<number, number>;
  designs: Design[];
  selectedDesign: number;
  onSelectDesign(i: number): void;
  type: BuildingType;
  envelopes: { B: Envelope; C: Envelope } | null;
  showEnvelopes: { B: boolean; C: boolean };
  onFallbackTo3D(): void;
  onClose(): void;
}

// ---------------------------------------------------------------------------------------------
// Minimal Google Maps JS types (only what we touch; avoids a @types/google.maps dependency).

interface GLatLng {
  lat(): number;
  lng(): number;
}
interface GListener {
  remove(): void;
}
interface GPanorama {
  getPov(): { heading: number; pitch: number };
  getZoom(): number;
  getPosition(): GLatLng | null | undefined;
  getPano(): string;
  getLocation(): { latLng?: GLatLng | null; pano?: string } | null | undefined;
  setVisible(v: boolean): void;
  addListener(event: string, fn: () => void): GListener;
}
interface GPanoData {
  location?: { latLng?: GLatLng; pano?: string; description?: string | null } | null;
  imageDate?: string;
}
interface GStreetViewLib {
  StreetViewPanorama: new (el: HTMLElement, opts: Record<string, unknown>) => GPanorama;
  StreetViewService: new () => { getPanorama(req: Record<string, unknown>): Promise<{ data: GPanoData }> };
  StreetViewPreference: { NEAREST: string };
  StreetViewSource: { OUTDOOR: string };
}
interface GoogleNS {
  maps: { importLibrary(name: string): Promise<unknown> };
}
type SvWindow = Window & {
  google?: GoogleNS;
  gm_authFailure?: () => void;
  [callback: `__svArInit${string}`]: (() => void) | undefined;
};
const win = () => window as unknown as SvWindow;

// ---------------------------------------------------------------------------------------------
// SDK loader. One Maps SDK per page; switching keys tears the old one down first.

const BUILT_IN_KEY: string = ((import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined) ?? '').trim();
const SDK_TIMEOUT_MS = 20_000;

// Street View imagery this page has loaded, from Resource Timing (tile URLs carry `panoid=` and
// `zoom=`): panoramas with any tile, and the start of each panorama's latest detail (zoom >= 1)
// request. Google prefetches only zoom-0 tiles of neighbours and asks for detail once a panorama is
// on screen. Module-level so it survives re-opening the viewer (re-used tiles may not be re-reported).
const tileSeenAt = new Map<string, number>();
const detailStartAt = new Map<string, number>();
let tileRequestsObservable = false;
function remember(m: Map<string, number>, id: string, t: number) {
  m.delete(id); // re-insert: keeps recency order for the size cap
  m.set(id, t);
  if (m.size > 256) {
    const oldest = m.keys().next().value;
    if (oldest !== undefined) m.delete(oldest);
  }
}
function observeStreetViewTiles(): () => void {
  try {
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) {
        const tile = parseStreetViewTileUrl(e.name);
        if (!tile) continue;
        tileRequestsObservable = true;
        remember(tileSeenAt, tile.pano, e.responseEnd || e.startTime);
        if (tile.zoom >= 1) remember(detailStartAt, tile.pano, e.startTime);
      }
    });
    obs.observe({ type: 'resource', buffered: true });
    return () => obs.disconnect();
  } catch {
    return () => {};
  }
}

let sdkPromise: Promise<GoogleNS> | null = null;
let sdkKey: string | null = null;
const authFailedKeys = new Set<string>();
const authListeners = new Set<(key: string) => void>();

function installAuthHook() {
  // Google calls this global on invalid / referrer-restricted / unbilled keys.
  win().gm_authFailure = () => {
    if (sdkKey) authFailedKeys.add(sdkKey);
    authListeners.forEach((f) => f(sdkKey ?? ''));
  };
}

function unloadMapsSdk() {
  document.querySelectorAll('script[src*="maps.googleapis.com/maps"], script[src*="maps.gstatic.com/maps-api"]').forEach((s) => s.remove());
  const w = win();
  delete w.google;
  sdkPromise = null;
  sdkKey = null;
}

function loadMapsSdk(key: string): Promise<GoogleNS> {
  if (sdkPromise && sdkKey === key) return sdkPromise;
  if (sdkKey !== null || win().google?.maps) unloadMapsSdk();
  installAuthHook();
  sdkKey = key;
  const p = new Promise<GoogleNS>((resolve, reject) => {
    const cb = `__svArInit${Math.random().toString(36).slice(2)}` as const;
    const w = win();
    const timer = window.setTimeout(() => {
      delete w[cb];
      reject(new Error('Timed out loading Google Maps. Check your connection or ad-blocker.'));
    }, SDK_TIMEOUT_MS);
    w[cb] = () => {
      window.clearTimeout(timer);
      delete w[cb];
      const g = w.google;
      if (g?.maps?.importLibrary) resolve(g);
      else reject(new Error('Google Maps loaded without its API.'));
    };
    const s = document.createElement('script');
    const q = new URLSearchParams({ key, v: 'weekly', loading: 'async', callback: cb });
    s.src = `https://maps.googleapis.com/maps/api/js?${q.toString()}`;
    s.async = true;
    s.onerror = () => {
      window.clearTimeout(timer);
      delete w[cb];
      reject(new Error('Could not reach Google Maps (offline, blocked by an extension, or a network policy).'));
    };
    document.head.appendChild(s);
  });
  sdkPromise = p;
  p.catch(() => {
    if (sdkPromise === p) unloadMapsSdk();
  });
  return p;
}

function describeSvError(e: unknown): { kind: 'no-pano' | 'error'; message: string } {
  const code = String((e as { code?: unknown })?.code ?? '');
  const msg = e instanceof Error ? e.message : String(e);
  if (code === 'ZERO_RESULTS' || /ZERO_RESULTS/.test(msg)) {
    return { kind: 'no-pano', message: 'Google has no outdoor Street View panorama within 100 m of this plot’s road frontage.' };
  }
  if (/OVER_QUERY_LIMIT|quota|RESOURCE_EXHAUSTED/i.test(code + msg)) {
    return { kind: 'error', message: 'The Google Maps quota for this key is used up for now. Try again later or use your own key.' };
  }
  if (/REQUEST_DENIED|ApiNotActivated|InvalidKey|RefererNotAllowed|Billing/i.test(code + msg)) {
    return { kind: 'error', message: 'Google refused the request for this key (API not enabled, referrer not allowed, or billing off).' };
  }
  return { kind: 'error', message: msg || 'Street View failed to load.' };
}

// ---------------------------------------------------------------------------------------------
// three.js scene helpers

const ENV_STYLE: Record<'B' | 'C', EnvelopeStyle> = {
  B: { color: 0x12b886, opacity: 0.2, edgeColor: 0x38d9a9 },
  C: { color: 0x7048e8, opacity: 0.16, edgeColor: 0x9775fa },
};

type OpacityMat = THREE.Material & { userData: { baseOpacity?: number; ghost?: boolean } };

function eachMaterial(o: THREE.Object3D, f: (m: OpacityMat) => void) {
  o.traverse((c) => {
    const m = (c as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(m)) m.forEach((x) => f(x as OpacityMat));
    else if (m) f(m as OpacityMat);
  });
}

/** A material this overlay may fade: designObject() hands out cached materials shared with the map's
 *  3D view, which must not inherit the overlay's opacity (and disposeGroup() frees this copy). */
function ownMaterial<M extends THREE.Material | THREE.Material[]>(mat: M): M {
  const own = (x: THREE.Material) => {
    const c = x.clone();
    delete c.userData.shared; // textures stay shared (and flagged): only the material is ours
    return c;
  };
  return (Array.isArray(mat) ? mat.map(own) : own(mat)) as M;
}

/** Design massing whose opacity can be faded cleanly: a depth-only pre-pass keeps only the
 *  nearest surface visible, so a see-through tower doesn't show its own back walls. */
function ghostableDesign(d: Design, type: BuildingType, plotXY?: XY[]): THREE.Group {
  const g = designObject(d, type, plotXY);
  const meshes: THREE.Mesh[] = [];
  g.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) meshes.push(c as THREE.Mesh);
  });
  for (const m of meshes) {
    m.material = ownMaterial(m.material);
    const preMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    // Same geometry, placement and instances (trees are instanced) as the mesh it masks.
    const inst = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh) : null;
    const pre = inst ? new THREE.InstancedMesh(m.geometry, preMat, inst.count) : new THREE.Mesh(m.geometry, preMat);
    if (inst) (pre as THREE.InstancedMesh).instanceMatrix = inst.instanceMatrix;
    pre.position.copy(m.position);
    pre.quaternion.copy(m.quaternion);
    pre.scale.copy(m.scale);
    pre.renderOrder = m.renderOrder - 1;
    (m.parent ?? g).add(pre);
    eachMaterial(m, (mat) => (mat.userData.ghost = true));
  }
  eachMaterial(g, (m) => {
    if (m.colorWrite === false) return;
    m.userData.baseOpacity = m.userData.ghost ? 1 : m.opacity;
  });
  return g;
}

function setModelOpacity(root: THREE.Object3D, op: number) {
  eachMaterial(root, (m) => {
    const base = m.userData.baseOpacity;
    if (base === undefined) return;
    m.opacity = base * op;
    if (m.userData.ghost) {
      m.transparent = op < 0.999;
      m.depthWrite = !m.transparent;
    } else m.transparent = true;
    m.needsUpdate = true;
  });
}

// ---------------------------------------------------------------------------------------------

type Status = 'no-key' | 'loading' | 'searching' | 'ready' | 'no-pano' | 'error';

interface PanoInfo {
  pos: LngLat;
  date?: string;
  description?: string | null;
}

const CSS = `
.sv-root{position:fixed;inset:0;z-index:40;background:#0b0e14;color:#e8ecf3;font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden}
.sv-pano{position:absolute;inset:0;z-index:0;isolation:isolate}
.sv-pano>div{position:absolute;inset:0}
.sv-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:block;z-index:5}
.sv-glass{background:rgba(14,18,27,.78);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.1);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.sv-top{position:absolute;top:12px;left:12px;right:12px;display:flex;gap:8px;align-items:center;pointer-events:none;flex-wrap:wrap;z-index:20}
.sv-top>*{pointer-events:auto}
.sv-badge{display:flex;align-items:center;gap:8px;padding:7px 12px;font-weight:600;letter-spacing:.01em}
.sv-dot{width:8px;height:8px;border-radius:50%;background:#f39c38;box-shadow:0 0 0 3px rgba(243,156,56,.25)}
.sv-sub{color:#9aa4b5;font-weight:400;font-size:12px}
.sv-spacer{flex:1}
.sv-btn{appearance:none;border:1px solid rgba(255,255,255,.14);background:rgba(14,18,27,.78);color:#e8ecf3;border-radius:9px;padding:7px 12px;font:inherit;font-weight:500;cursor:pointer;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);transition:background .15s,border-color .15s}
.sv-btn:hover{background:rgba(40,48,64,.9);border-color:rgba(255,255,255,.28)}
.sv-btn:focus-visible,.sv-seg button:focus-visible,.sv-input:focus-visible{outline:2px solid #4c8dff;outline-offset:2px}
.sv-btn.sv-primary{background:#1f6feb;border-color:#1f6feb;color:#fff}
.sv-btn.sv-primary:hover{background:#3b82f6}
.sv-btn.sv-x{width:34px;height:34px;padding:0;font-size:18px;line-height:1}
.sv-btn small{color:#9aa4b5;font-weight:400;margin-left:6px}
.sv-bottom{position:absolute;left:50%;bottom:28px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;padding:10px 12px;width:min(760px,calc(100vw - 24px));box-sizing:border-box;z-index:20}
.sv-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sv-seg{display:flex;gap:4px;background:rgba(255,255,255,.05);border-radius:9px;padding:3px}
.sv-seg button{appearance:none;border:0;background:transparent;color:#c9d1de;border-radius:7px;padding:6px 10px;font:inherit;cursor:pointer;white-space:nowrap}
.sv-seg button.sv-on{background:#f39c38;color:#1b1206;font-weight:600}
.sv-seg button:disabled{opacity:.4;cursor:not-allowed}
.sv-env button.sv-on.sv-b{background:#12b886;color:#04140f}
.sv-env button.sv-on.sv-c{background:#7048e8;color:#fff}
.sv-label{color:#9aa4b5;font-size:12px;display:flex;align-items:center;gap:8px;white-space:nowrap}
.sv-label b{color:#e8ecf3;font-weight:600;font-variant-numeric:tabular-nums;min-width:42px;display:inline-block}
.sv-range{accent-color:#f39c38;width:120px}
.sv-link{appearance:none;background:none;border:0;color:#8ab4ff;font:inherit;cursor:pointer;padding:0;text-decoration:none}
.sv-link:hover{text-decoration:underline}
.sv-tune{display:flex;gap:14px;flex-wrap:wrap;padding-top:6px;border-top:1px solid rgba(255,255,255,.08)}
.sv-info{color:#9aa4b5;font-size:11.5px}
.sv-card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(460px,calc(100vw - 32px));padding:22px;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;z-index:25}
.sv-card h2{margin:0;font-size:17px}
.sv-card p{margin:0;color:#b5bfcf}
.sv-spin{width:22px;height:22px;border-radius:50%;border:3px solid rgba(255,255,255,.15);border-top-color:#f39c38;animation:sv-spin .9s linear infinite}
@keyframes sv-spin{to{transform:rotate(360deg)}}
.sv-keypanel{position:absolute;top:58px;right:12px;width:min(360px,calc(100vw - 24px));padding:14px;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;z-index:30}
.sv-card .sv-keypanel{position:static;width:auto;padding:12px;background:rgba(255,255,255,.04);box-shadow:none}
.sv-input{width:100%;box-sizing:border-box;background:#0b0e14;border:1px solid rgba(255,255,255,.18);color:#e8ecf3;border-radius:8px;padding:8px 10px;font:inherit;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.sv-note{color:#9aa4b5;font-size:11.5px}
.sv-ok{color:#63e6be}
.sv-warn{color:#ffa94d}
.sv-short,.sv-sub-m{display:none}
.sv-tune .sv-label{min-width:0}
@media (max-width:560px),(max-height:520px){
.sv-root{font-size:12px}
.sv-top{top:6px;left:6px;right:6px;gap:4px}
.sv-badge{padding:4px 8px;gap:6px;font-size:12px;border-radius:9px}
.sv-badge .sv-sub,.sv-long,.sv-btn small{display:none}
.sv-short{display:inline}
.sv-sub-m{display:inline;color:#9aa4b5;font-weight:400;font-size:11px;font-variant-numeric:tabular-nums}
.sv-btn{padding:4px 8px;border-radius:8px}
.sv-btn.sv-x{width:28px;height:28px;font-size:16px}
.sv-bottom{bottom:30px;padding:6px 8px;gap:5px;width:calc(100vw - 12px);max-height:42vh;overflow-y:auto;border-radius:10px}
.sv-row{gap:6px}
.sv-seg{padding:2px;gap:2px}
.sv-seg button{padding:4px 7px;font-size:12px}
.sv-range{width:80px}
.sv-tune{display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;padding-top:4px}
.sv-tune .sv-label{flex-direction:column;align-items:stretch;gap:0;font-size:11px}
.sv-tune .sv-label b{min-width:0}
.sv-tune .sv-range{width:100%}
.sv-tune .sv-info{display:none}
.sv-keypanel{top:42px;right:6px;width:calc(100vw - 12px)}
}
@media (prefers-reduced-motion:reduce){.sv-spin{animation:none}}
`;

function shortName(d: Design): string {
  if (d.id === 'midrise') return 'Mid-rise';
  if (d.id === 'tower') return 'Tower on Podium';
  if (d.id === 'eialight') return 'EIA-light';
  return d.name;
}

const DEFAULT_DEPTH_NUDGE = 5; // push building 5 m behind the street-side footpath/curb by default

export function GoogleStreetViewAR(props: GoogleStreetViewARProps) {
  const { plot, roadEdgeIndices, designs, selectedDesign, onSelectDesign, type, envelopes, onFallbackTo3D, onClose } = props;

  // --- key (memory only) -------------------------------------------------------------------
  const [customKey, setCustomKey] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [keyPanel, setKeyPanel] = useState(false);
  const activeKey = customKey || BUILT_IN_KEY;
  const keySource: 'custom' | 'built-in' | 'none' = customKey ? 'custom' : BUILT_IN_KEY ? 'built-in' : 'none';

  // --- view state ----------------------------------------------------------------------------
  const [status, setStatus] = useState<Status>(activeKey ? 'loading' : 'no-key');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pano, setPano] = useState<PanoInfo | null>(null);
  const [opacity, setOpacity] = useState(0.85);
  // Keep Mid (B) and High (C) envelope bounding boxes off by default in Street View AR (user can still toggle them on).
  const [envShow, setEnvShow] = useState<{ B: boolean; C: boolean }>({ B: false, C: false });
  const [tuneOpen, setTuneOpen] = useState(false);
  const [headingNudge, setHeadingNudge] = useState(0);
  const [groundNudge, setGroundNudge] = useState(0);
  const [lateralNudge, setLateralNudge] = useState(0);
  const [depthNudge, setDepthNudge] = useState(DEFAULT_DEPTH_NUDGE);

  // Keyed by value so a parent passing a fresh array each render doesn't re-query the panorama.
  const roadKey = roadEdgeIndices.join(',');
  const widthKey = props.roadWidths ? JSON.stringify(props.roadWidths) : '';
  const viewpoint = useMemo(
    () =>
      pickNearSideViewpoint(
        plot,
        roadKey ? roadKey.split(',').map(Number) : [],
        widthKey ? (JSON.parse(widthKey) as Record<number, number>) : undefined,
      ),
    [plot, roadKey, widthKey],
  );
  // The panorama effect depends on `start`: keep it while road data that keeps arriving underneath
  // (basemap tiles, the BMA register) only nudges the query point, or the panorama the user is
  // walking around in would be torn down and re-opened at the start.
  const [start, setStart] = useState(viewpoint);
  if (start !== viewpoint && !sameViewpoint(start, viewpoint)) setStart(viewpoint);
  const design = designs[selectedDesign];

  // --- DOM + render refs ------------------------------------------------------------------------
  const panoHostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panoramaRef = useRef<GPanorama | null>(null);
  const panoPosRef = useRef<LngLat | null>(null);
  const live = useRef({ headingNudge: 0, groundNudge: 0, lateralNudge: 0, depthNudge: 0, ready: false, origin: plot.frame.origin });
  live.current.origin = plot.frame.origin;
  live.current.headingNudge = headingNudge;
  live.current.groundNudge = groundNudge;
  live.current.lateralNudge = lateralNudge;
  live.current.depthNudge = depthNudge;
  live.current.ready = status === 'ready';

  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    anchor: THREE.Group;
    width: number;
    height: number;
  } | null>(null);

  const renderNow = useCallback(() => {
    const t = three.current;
    if (!t) return;
    const p = panoramaRef.current;
    const pos = panoPosRef.current;
    if (!live.current.ready || !p || !pos || t.width < 2 || t.height < 2) {
      t.renderer.clear();
      return;
    }
    const L = live.current;
    const [dx, dy] = latLngOffsetMeters(pos, L.origin);
    const [sx, sy] = alignmentShift(dx, dy, L.lateralNudge, L.depthNudge);
    t.anchor.position.set(dx + sx, dy + sy, L.groundNudge);
    t.camera.position.set(0, 0, STREET_VIEW_EYE_HEIGHT);
    // Read the POV at draw time: it is exactly what Google is drawing in this frame.
    const pov = p.getPov();
    applyStreetViewPov(t.camera, pov.heading, pov.pitch, p.getZoom(), t.width / t.height, L.headingNudge);
    t.renderer.render(t.scene, t.camera);
  }, []);

  // Coalesce bursts of events into one render that still lands in the current frame (see header).
  const queued = useRef(false);
  const requestRender = useCallback(() => {
    if (queued.current) return;
    queued.current = true;
    queueMicrotask(() => {
      queued.current = false;
      renderNow();
    });
  }, [renderNow]);

  // --- three.js lifecycle ---------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true });
    } catch {
      return; // no WebGL: the panorama still works, just without the overlay
    }
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xeaf2ff, 0x7d725f, 2.0));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.9);
    sun.position.set(-0.45, -0.75, 1.25); // high sun from the south-east, as in the map view
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xc9dcff, 0.45);
    fill.position.set(0.6, 0.8, 0.4);
    scene.add(fill);
    const anchor = new THREE.Group();
    scene.add(anchor);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 6000);
    camera.up.set(0, 0, 1);
    three.current = { renderer, scene, camera, anchor, width: 0, height: 0 };

    const ro = new ResizeObserver(() => {
      const t = three.current;
      if (!t) return;
      // Same CSS box as Google's canvas (both fill .sv-root); the aspect must match it exactly.
      const r = canvas.getBoundingClientRect();
      t.width = Math.max(1, r.width);
      t.height = Math.max(1, r.height);
      t.renderer.setSize(Math.round(t.width), Math.round(t.height), false);
      requestRender();
    });
    ro.observe(canvas);
    // A GPU context lost under memory pressure (phones) comes back blank: three.js restores its state
    // in its own listener, registered first; draw again right away instead of at the next POV change.
    canvas.addEventListener('webglcontextrestored', requestRender);
    return () => {
      ro.disconnect();
      canvas.removeEventListener('webglcontextrestored', requestRender);
      disposeGroup(anchor);
      renderer.dispose();
      three.current = null;
    };
  }, [requestRender]);

  // --- model (rebuilt when the design / envelopes change) -------------------------------------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const group = new THREE.Group();
    if (design?.floors.length) group.add(ghostableDesign(design, type, plot.xy));
    if (envelopes) {
      for (const k of ['B', 'C'] as const) {
        const env = envelopes[k];
        if (envShow[k] && env.available) {
          const o = envelopeObject(env, ENV_STYLE[k]);
          eachMaterial(o, (m) => (m.userData.baseOpacity = m.opacity));
          group.add(o);
        }
      }
    }
    setModelOpacity(group, opacity);
    t.anchor.add(group);
    requestRender();
    return () => {
      t.anchor.remove(group);
      disposeGroup(group);
    };
    // opacity is deliberately not a dependency: the effect below fades it without a rebuild
  }, [design, type, envelopes, envShow.B, envShow.C, requestRender]);

  useEffect(() => {
    const t = three.current;
    if (!t) return;
    setModelOpacity(t.anchor, opacity);
    requestRender();
  }, [opacity, requestRender]);

  useEffect(requestRender, [headingNudge, groundNudge, lateralNudge, depthNudge, status, plot, requestRender]);

  // Don't leave a session key sitting in the SDK <script src> after the overlay closes.
  const customKeyRef = useRef(customKey);
  customKeyRef.current = customKey;
  useEffect(
    () => () => {
      if (customKeyRef.current && sdkKey === customKeyRef.current) unloadMapsSdk();
    },
    [],
  );

  // --- Google auth failures (async, global) ---------------------------------------------------
  useEffect(() => {
    const f = (key: string) => {
      if (key !== activeKey) return;
      setStatus('error');
      setMessage(
        keySource === 'custom'
          ? 'Google rejected your API key. Check that the Maps JavaScript API is enabled, billing is on, and this site’s URL is an allowed referrer.'
          : 'The built-in Google Maps key was rejected (restricted, over quota, or disabled). You can use your own key or the 3D eye-level view.',
      );
    };
    authListeners.add(f);
    return () => {
      authListeners.delete(f);
    };
  }, [activeKey, keySource]);

  // --- SDK + panorama -------------------------------------------------------------------------
  useEffect(() => {
    setPano(null);
    panoPosRef.current = null;
    if (!activeKey) {
      setStatus('no-key');
      setMessage('');
      return;
    }
    if (authFailedKeys.has(activeKey)) {
      setStatus('error');
      setMessage('Google already rejected this API key in this tab. Try a different key.');
      return;
    }
    let cancelled = false;
    const listeners: GListener[] = [];
    let host: HTMLDivElement | null = null;
    let panorama: GPanorama | null = null;
    let stopTransitions = () => {};
    setStatus('loading');
    setMessage('');

    /**
     * Keeps the overlay locked while the user rotates / zooms (render in the same frame) and hides it
     * while they walk to another panorama: hide on pano_changed, or on a fly-through frame (a repeated
     * POV with no pointer down, isMoveStep()) soon after a click / key / move; show again,
     * re-anchored at the new position, once panoramaSettled() says Google is showing the new
     * panorama (measured sequence in streetViewMath.ts). Returns a cleanup function.
     */
    const trackPanoramaMoves = (P: GPanorama, el: HTMLElement, firstPano: string, out: GListener[]) => {
      const canvas = canvasRef.current;
      let settledPano = firstPano; // panorama whose position panoPosRef currently holds
      let hidden = false;
      let hiddenAt = 0;
      let lastStep = -Infinity; // last fly-through frame / scene step (a repeated, unchanged POV)
      let movedSinceHide = false; // a position_changed arrived since we hid
      // Pending navigation intent: a click on the photo / navigation key / panorama change. Consumed
      // when that move has settled or when the user starts dragging the view instead.
      let intentAt = -Infinity;
      const pressed = new Set<number>(); // pointers down on the panorama (dragging the view)
      let lastView: { h: number; p: number; f: number } | null = null;
      let timer = 0;
      // Animation frames rendered since lastStep, counted while hidden: during a GPU stall timers
      // keep firing but nothing is drawn, so time alone could return the overlay over a held frame.
      let frames = 0;
      let raf = 0;
      const countFrame = () => {
        frames++;
        raf = hidden ? requestAnimationFrame(countFrame) : 0;
      };
      const stopTiles = observeStreetViewTiles();
      const setHidden = (h: boolean) => {
        if (hidden === h || !canvas) return;
        hidden = h;
        canvas.style.transition = h ? 'none' : 'opacity .18s ease-out';
        canvas.style.opacity = h ? '0' : '';
      };
      // getPosition() keeps returning the previous panorama's position until the new panorama's
      // metadata (and with it getLocation()) has arrived.
      const locationSynced = () => {
        const loc = P.getLocation();
        return loc?.pano ? loc.pano === P.getPano() : movedSinceHide;
      };
      const syncPosition = () => {
        const ll = P.getPosition();
        if (!ll) return;
        const next: LngLat = [ll.lng(), ll.lat()];
        const prev = panoPosRef.current;
        panoPosRef.current = next;
        if (!prev || prev[0] !== next[0] || prev[1] !== next[1]) setPano((s) => (s ? { ...s, pos: next } : { pos: next }));
      };
      const settle = () => {
        timer = 0;
        const pano = P.getPano();
        const settled = panoramaSettled({
          now: performance.now(),
          hiddenAt,
          lastStep,
          frames,
          locationSynced: locationSynced(),
          moved: pano !== settledPano,
          tilesObservable: tileRequestsObservable,
          imagery: tileSeenAt.has(pano),
          detailStart: detailStartAt.get(pano),
        });
        if (settled) {
          syncPosition();
          settledPano = pano;
          intentAt = -Infinity; // this move is over: a later repeated POV is the user, not a fly
          setHidden(false);
          requestRender();
        } else timer = window.setTimeout(settle, 50);
      };
      const beginTransition = () => {
        const now = performance.now();
        lastStep = now;
        frames = 0;
        if (!hidden) {
          hiddenAt = now;
          movedSinceHide = false;
          setHidden(true);
        }
        if (!raf) raf = requestAnimationFrame(countFrame);
        if (!timer) timer = window.setTimeout(settle, 50);
      };
      out.push(
        P.addListener('pano_changed', () => {
          if (P.getPano() === settledPano) return;
          intentAt = performance.now();
          beginTransition();
        }),
        P.addListener('position_changed', () => {
          movedSinceHide = true;
          if (!hidden && locationSynced()) {
            syncPosition();
            settledPano = P.getPano();
          }
          requestRender();
        }),
        P.addListener('pov_changed', () => {
          const v = P.getPov();
          const t = three.current;
          // Compare what is rendered: Google re-sets zoom without changing the view (1 ->
          // 1.0000000000000002 when click-to-go starts; 1 -> 2.1138 on a phone's first touch, where
          // both are clamped to vFov 90°).
          const view = { h: v.heading, p: v.pitch, f: t ? streetViewFocalPx(P.getZoom(), t.width, t.height) : P.getZoom() };
          const last = lastView;
          const same = !!last && Math.abs(view.h - last.h) < 1e-6 && Math.abs(view.p - last.p) < 1e-6 && Math.abs(view.f - last.f) < 1e-3;
          lastView = view;
          const now = performance.now();
          if (isMoveStep({ same, dragging: pressed.size > 0, hidden, sinceIntent: now - intentAt })) beginTransition();
          requestRender();
        }),
        P.addListener('zoom_changed', requestRender),
      );
      // The press that may become a click (click-to-go); null once it moved into a drag.
      let down: { id: number; x: number; y: number; t: number } | null = null;
      const onDown = (e: PointerEvent) => {
        pressed.add(e.pointerId);
        down = pressed.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null;
      };
      const onMove = (e: PointerEvent) => {
        const d = down;
        if (!d || d.id !== e.pointerId || isClick(e.clientX - d.x, e.clientY - d.y, 0)) return;
        down = null; // a drag: the user is looking around, so no click-to-go is coming
        intentAt = -Infinity;
      };
      const onUp = (e: PointerEvent) => {
        pressed.delete(e.pointerId);
        const d = down;
        if (!d || d.id !== e.pointerId) return;
        down = null;
        if (!(e.target instanceof HTMLCanvasElement)) return; // controls are DOM buttons
        if (isClick(e.clientX - d.x, e.clientY - d.y, performance.now() - d.t)) intentAt = performance.now();
      };
      const onCancel = (e: PointerEvent) => {
        pressed.delete(e.pointerId);
        if (down?.id === e.pointerId) down = null;
      };
      const onBlur = () => {
        pressed.clear(); // a release outside the window never reaches us
        down = null;
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') intentAt = performance.now();
      };
      // Releases are tracked on the window: a drag may end outside the panorama.
      el.addEventListener('pointerdown', onDown, true);
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
      window.addEventListener('blur', onBlur);
      el.addEventListener('keydown', onKey, true);
      return () => {
        window.clearTimeout(timer);
        cancelAnimationFrame(raf);
        stopTiles();
        el.removeEventListener('pointerdown', onDown, true);
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        window.removeEventListener('blur', onBlur);
        el.removeEventListener('keydown', onKey, true);
        setHidden(false);
      };
    };

    (async () => {
      try {
        const g = await loadMapsSdk(activeKey);
        if (cancelled) return;
        const sv = (await g.maps.importLibrary('streetView')) as GStreetViewLib;
        if (cancelled) return;
        setStatus('searching');
        const { data } = await new sv.StreetViewService().getPanorama({
          location: { lat: start.queryPos[1], lng: start.queryPos[0] },
          radius: 100,
          preference: sv.StreetViewPreference.NEAREST,
          sources: [sv.StreetViewSource.OUTDOOR],
        });
        if (cancelled) return;
        const ll = data.location?.latLng;
        if (!ll || !data.location?.pano) throw Object.assign(new Error('ZERO_RESULTS'), { code: 'ZERO_RESULTS' });
        const pos: LngLat = [ll.lng(), ll.lat()];
        host = document.createElement('div');
        panoHostRef.current?.replaceChildren(host);
        panorama = new sv.StreetViewPanorama(host, {
          pano: data.location.pano,
          pov: { heading: bearingDeg(pos, start.target), pitch: 8 },
          zoom: 1,
          visible: true,
          addressControl: false,
          fullscreenControl: false,
          enableCloseButton: false,
          motionTracking: false,
          motionTrackingControl: false,
          showRoadLabels: false,
          panControl: false,
          zoomControl: true,
          linksControl: true,
          clickToGo: true,
        });
        panoramaRef.current = panorama;
        panoPosRef.current = pos;
        stopTransitions = trackPanoramaMoves(panorama, host, data.location.pano, listeners);
        setPano({ pos, date: data.imageDate, description: data.location.description });
        if (!authFailedKeys.has(activeKey)) setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        const d = describeSvError(e);
        setStatus(authFailedKeys.has(activeKey) ? 'error' : d.kind);
        setMessage(d.message);
      }
    })();

    return () => {
      cancelled = true;
      stopTransitions();
      listeners.forEach((l) => l.remove());
      try {
        panorama?.setVisible(false);
      } catch {
        /* SDK may already be unloaded */
      }
      if (panoramaRef.current === panorama) panoramaRef.current = null;
      host?.remove();
    };
  }, [activeKey, start, attempt, requestRender]);

  // --- keyboard -------------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (keyPanel) setKeyPanel(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyPanel, onClose]);

  // --- key actions ----------------------------------------------------------------------------
  const applyKey = () => {
    const k = keyDraft.trim();
    if (!k) return;
    if (k !== customKey) authFailedKeys.delete(k);
    setCustomKey(k);
    setKeyDraft('');
    setKeyPanel(false);
    setAttempt((a) => a + 1);
  };
  const clearKey = () => {
    if (customKey && sdkKey === customKey) unloadMapsSdk();
    setCustomKey('');
    setKeyDraft('');
  };

  const outsideUrl = streetViewUrl(pano?.pos ?? start.queryPos, pano ? bearingDeg(pano.pos, start.target) : start.heading);
  const ready = status === 'ready';

  // Distances from the (nudged) panorama camera, in the plot frame, so foreshortening against
  // foreground cars is easy to judge. The anchor sits at (d + shift) from the camera, so the
  // camera sits at -(d + shift) from the plot origin.
  const dist = useMemo(() => {
    if (!pano) return null;
    const [dx, dy] = latLngOffsetMeters(pano.pos, plot.frame.origin);
    const [sx, sy] = alignmentShift(dx, dy, lateralNudge, depthNudge);
    const cam: XY = [-(dx + sx), -(dy + sy)];
    const edge = start.edgeIndex >= 0 ? plot.edges[start.edgeIndex] : undefined;
    const frontage = edge ? pointSegmentDistance(cam, edge.a, edge.b) : distanceToRings(cam, [plot.xy]);
    const floors = design?.floors ?? [];
    const towerFloors = floors.filter((f) => f.part === 'tower');
    const faceRings = (towerFloors.length ? towerFloors : floors).flatMap((f) => f.rings);
    let face: { label: string; m: number };
    if (faceRings.length) face = { label: towerFloors.length ? 'tower face' : 'building face', m: distanceToRings(cam, faceRings) };
    else {
      const c = plot.frame.toXY(plot.ref);
      face = { label: 'plot centre', m: Math.hypot(cam[0] - c[0], cam[1] - c[1]) };
    }
    return { frontage, face };
  }, [pano, plot, start.edgeIndex, design, lateralNudge, depthNudge]);
  const nudged = headingNudge !== 0 || groundNudge !== 0 || lateralNudge !== 0 || depthNudge !== DEFAULT_DEPTH_NUDGE;
  const resetNudges = () => {
    setHeadingNudge(0);
    setGroundNudge(0);
    setLateralNudge(0);
    setDepthNudge(DEFAULT_DEPTH_NUDGE);
  };
  const signed = (v: number, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}`;

  const keyPanelEl = (
    <div className="sv-keypanel sv-glass" role="group" aria-label="Google Maps API key">
      <div className="sv-row" style={{ justifyContent: 'space-between' }}>
        <strong>Use your own API key</strong>
        <span className="sv-note">
          {keySource === 'custom' ? (
            <span className="sv-ok">● Session key active</span>
          ) : keySource === 'built-in' ? (
            'Using built-in free-tier key'
          ) : (
            'No key set'
          )}
        </span>
      </div>
      <input
        className="sv-input"
        type="password"
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        placeholder="AIza… (Maps JavaScript API key)"
        aria-label="Google Maps JavaScript API key"
        value={keyDraft}
        onChange={(e) => setKeyDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') applyKey();
        }}
      />
      <div className="sv-row">
        <button className="sv-btn sv-primary" onClick={applyKey} disabled={!keyDraft.trim()}>
          Use key
        </button>
        {customKey && (
          <button className="sv-btn" onClick={clearKey}>
            Clear key
          </button>
        )}
      </div>
      <div className="sv-note">
        Held in tab memory only — never saved locally or sent to any server (it goes only to Google to load Maps). Closing or reloading the
        tab forgets it.
      </div>
    </div>
  );

  return (
    <div className="sv-root" role="dialog" aria-modal="true" aria-label="Google Street View with 3D building overlay">
      <style>{CSS}</style>
      <div ref={panoHostRef} className="sv-pano" style={{ visibility: ready ? 'visible' : 'hidden' }} />
      <canvas ref={canvasRef} className="sv-canvas" aria-hidden="true" style={{ visibility: ready ? 'visible' : 'hidden' }} />

      <div className="sv-top">
        <div className="sv-badge sv-glass">
          <span className="sv-dot" />
          <span className="sv-long">Google Street View · 3D AR Overlay</span>
          <span className="sv-short">Street View AR</span>
          {ready && dist && (
            <>
              <span className="sv-sub">
                · pano {Math.round(dist.frontage)} m from frontage · {dist.face.label} ~{Math.round(dist.face.m)} m
                {pano?.date ? ` · imagery ${pano.date}` : ''}
              </span>
              <span className="sv-sub-m">
                {Math.round(dist.frontage)} m · face ~{Math.round(dist.face.m)} m
              </span>
            </>
          )}
        </div>
        <span className="sv-spacer" />
        <button className="sv-btn" onClick={onFallbackTo3D} title="Switch to the built-in 3D eye-level view">
          <span className="sv-long">3D Eye-Level View</span>
          <span className="sv-short">3D</span>
        </button>
        <button className="sv-btn" onClick={() => setKeyPanel((v) => !v)} aria-expanded={keyPanel}>
          <span className="sv-long">API </span>Key
          <small>{keySource === 'custom' ? 'session' : keySource === 'built-in' ? 'built-in' : 'none'}</small>
        </button>
        <button className="sv-btn sv-x" onClick={onClose} aria-label="Close Street View (Esc)" title="Close (Esc)">
          ×
        </button>
      </div>

      {keyPanel && (ready || status === 'loading' || status === 'searching') && keyPanelEl}

      {!ready && (
        <div className="sv-card sv-glass" role="status" aria-live="polite">
          {status === 'loading' || status === 'searching' ? (
            <>
              <div className="sv-row">
                <div className="sv-spin" />
                <h2>{status === 'loading' ? 'Loading Google Street View…' : 'Finding the nearest street panorama…'}</h2>
              </div>
              <p>Looking within 100 m of the plot’s road frontage.</p>
            </>
          ) : (
            <>
              <h2>
                {status === 'no-key'
                  ? 'Street View needs a Google Maps key'
                  : status === 'no-pano'
                    ? 'No Street View imagery here'
                    : 'Street View couldn’t load'}
              </h2>
              <p>
                {status === 'no-key'
                  ? 'This deployment has no built-in Google Maps key. The 3D eye-level view shows the same design from the street without one.'
                  : message}
              </p>
              <button className="sv-btn sv-primary" onClick={onFallbackTo3D}>
                Switch to 3D Eye-Level View (No API key needed)
              </button>
              {status === 'no-key' || keyPanel ? (
                keyPanelEl
              ) : (
                <div className="sv-row">
                  <button className="sv-link" onClick={() => setKeyPanel(true)}>
                    Use your own API key
                  </button>
                  {status === 'error' && (
                    <button className="sv-link" onClick={() => setAttempt((a) => a + 1)}>
                      Retry
                    </button>
                  )}
                </div>
              )}
              <a className="sv-link" href={outsideUrl} target="_blank" rel="noopener noreferrer">
                Open exact spot in Google Street View ↗
              </a>
            </>
          )}
        </div>
      )}

      {ready && (
        <div className="sv-bottom sv-glass">
          <div className="sv-row">
            <div className="sv-seg" role="radiogroup" aria-label="Concept design">
              {designs.map((d, i) => (
                <button
                  key={d.id}
                  role="radio"
                  aria-checked={i === selectedDesign}
                  className={i === selectedDesign ? 'sv-on' : ''}
                  disabled={!d.feasible || !d.floors.length}
                  title={d.feasible ? `${d.name} — ${d.tagline}` : d.reason}
                  onClick={() => onSelectDesign(i)}
                >
                  {shortName(d)}
                </button>
              ))}
            </div>
            <span className="sv-spacer" />
            {envelopes && (
              <div className="sv-seg sv-env" aria-label="Envelopes">
                {(['B', 'C'] as const).map((k) => (
                  <button
                    key={k}
                    className={`${envShow[k] ? 'sv-on' : ''} sv-${k.toLowerCase()}`}
                    aria-pressed={envShow[k]}
                    disabled={!envelopes[k].available}
                    title={envelopes[k].available ? `Show envelope ${k}` : envelopes[k].reason}
                    onClick={() => setEnvShow((s) => ({ ...s, [k]: !s[k] }))}
                  >
                    Env {k}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="sv-row">
            <label className="sv-label">
              Opacity <b>{Math.round(opacity * 100)}%</b>
              <input
                className="sv-range"
                type="range"
                min={20}
                max={100}
                step={1}
                value={Math.round(opacity * 100)}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
              />
            </label>
            <span className="sv-spacer" />
            <button className="sv-link" onClick={() => setTuneOpen((v) => !v)} aria-expanded={tuneOpen}>
              {tuneOpen ? 'Hide alignment ▴' : nudged ? 'Alignment (adjusted) ▾' : 'Fine-tune alignment ▾'}
            </button>
          </div>
          {tuneOpen && (
            <div className="sv-tune">
              {(
                [
                  ['Heading', headingNudge, setHeadingNudge, -30, 30, 0.5, '°', 'Rotate the model about the camera (compass drift)'],
                  ['Ground', groundNudge, setGroundNudge, -6, 6, 0.2, ' m', 'Raise / lower the model (road grade, rig height)'],
                  [
                    'Left / Right',
                    lateralNudge,
                    setLateralNudge,
                    -15,
                    15,
                    0.5,
                    ' m',
                    'Slide the model sideways across the view (+ = right)',
                  ],
                  ['Near / Far', depthNudge, setDepthNudge, -15, 25, 0.5, ' m', 'Slide the model along the line of sight (+ = farther behind footpath)'],
                ] as const
              ).map(([label, value, set, min, max, step, unit, title]) => (
                <label key={label} className="sv-label" title={title}>
                  {label}{' '}
                  <b>
                    {signed(value)}
                    {unit}
                  </b>
                  <input
                    className="sv-range"
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={value}
                    onChange={(e) => set(Number(e.target.value))}
                  />
                </label>
              ))}
              <button className="sv-link" onClick={resetNudges} disabled={!nudged}>
                Reset
              </button>
              <span className="sv-info">
                Corrects GPS / compass drift between the panorama and the plot (common in Bangkok’s urban canyons).
              </span>
            </div>
          )}
          {!design?.floors.length && (
            <span className="sv-info sv-warn">This design has no massing to show{design?.reason ? `: ${design.reason}` : ''}.</span>
          )}
        </div>
      )}
    </div>
  );
}

export default GoogleStreetViewAR;
