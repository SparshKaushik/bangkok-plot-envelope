import { Suspense, lazy, useCallback, type ComponentType, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapView, type MapHandle } from './map/MapView';
import { buildPlot, type PlotGeom } from './geo/plot';
import type { LngLat } from './geo/local';
import { EXAMPLE_SITES, SUPPORTED_ZONE, loadZones, lookupPlotZone, onFullZonesReady, type ZoneLookup } from './data/zones';
import { disposeGroup, outline } from './map/meshes';
import { RulesCard } from './ui/RulesCard';
import { AssumptionsCard } from './ui/AssumptionsCard';
import {
  loadBmaRoads,
  loadStations,
  loadWidening,
  nearestStation,
  projectRoads,
  roadCandidates,
  wideningHits,
  type RoadLineLL,
  type StationHit,
  type Stations,
  type WideningFC,
} from './data/sitedata';
import { matchEdge } from './engine/roads';
import { analyseSite, type SiteAnalysis } from './engine/analysis';
import { buildEnvelope, type Envelope } from './engine/envelope';
import { envelopeObject } from './map/envelopeMesh';
import { EnvelopeCard } from './ui/EnvelopeCard';
import { DesignBreakdown, checkScore, designBadge } from './ui/DesignsCard';
import { generateDesigns, type Design } from './engine/designs';
import { generateCustomDesign } from './engine/customDesign';
import type { CustomBuildingSpec } from './engine/customSpec';
import type { DesignFeedback, SiteBriefContext } from './ai/client';
import type { AiProviderId } from './ai/models';
import { useCustomAiStore } from './store/customAiStore';
import { AiKeysDialog } from './ui/AiKeysDialog';
import { ArchitectBot } from './ui/ArchitectBot';
import { designObject } from './map/designMesh';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput, type Toggles } from './engine/types';
import { readUrlState, writeUrlState } from './urlState';
import { useMedia } from './ui/useMedia';
import { MapLegend } from './ui/MapLegend';
import { EdgePopover, type EdgeRow } from './ui/EdgePopover';
import { SitePopover, LARGE_PLOT } from './ui/SitePopover';
import { ZoneNotice, exampleChip } from './ui/ZoneCard';
import { DesignDock, PlotMenu, type PlotActions } from './ui/DesignDock';
import { Modal, DISCLAIMER } from './ui/Modal';
import { Button } from '@/components/ui/button';
import { StreetViewBar } from './ui/StreetViewBar';
import { StreetMenu } from './ui/StreetMenu';
import { CollisionBanner } from './ui/CollisionBanner';
import type { CollisionReport } from './map/collision';
import {
  fitPlot,
  flyStreet,
  googleStreetViewUrl,
  resetLimits,
  restoreCamera,
  saveCamera,
  streetEdges,
  streetShot,
  type CameraState,
} from './ui/camera';
import { fmt, useDismiss } from './ui/hooks';
import {
  IconCheck,
  IconChevron,
  IconGear,
  IconMoon,
  IconPen,
  IconPin,
  IconRules,
  IconSatellite,
  IconShare,
  IconSparkles,
  IconSun,
} from './ui/icons';

const INITIAL = readUrlState();
const GoogleStreetViewAR = lazy(() => import('./map/GoogleStreetViewAR').then((m) => ({ default: m.GoogleStreetViewAR })));
// The AI Custom Studio (popover, zod schema, thinking orb) loads on first open, or on hover of ✨ Custom; the Vercel AI SDK client loads
// later still, only when the builder clicks Generate. Neither is in the initial bundle.
const loadStudio = () => import('./ui/CustomStudioModal');
const CustomStudioModal = lazy(() => loadStudio().then((m) => ({ default: m.CustomStudioModal })));
const preloadStudio = () => void loadStudio().catch(() => {});
const NO_KEYS: Record<AiProviderId, string> = { anthropic: '', google: '' };

const TYPES: { id: BuildingType; label: string; short: string; th: string }[] = [
  { id: 'condo', label: 'Condominium', short: 'Condo', th: 'อาคารอยู่อาศัยรวม' },
  { id: 'mixed', label: 'Condo over shops', short: '+Shops', th: 'อาคารอยู่อาศัยรวมและพาณิชยกรรม' },
  { id: 'dorm', label: 'Serviced apt / Dorm', short: 'Dorm', th: 'หอพัก / อพาร์ตเมนต์' },
  { id: 'hotel', label: 'Hotel', short: 'Hotel', th: 'โรงแรม' },
  { id: 'office', label: 'Office', short: 'Office', th: 'อาคารสำนักงาน' },
];

export const ENV_STYLE = {
  B: { color: 0x10b981, opacity: 0.2, edgeColor: 0x34d399 },
  C: { color: 0x8b5cf6, opacity: 0.15, edgeColor: 0xa78bfa },
};
const PLOT_OUTLINE = 0x38bdf8;

/** Farthest plot vertex from the local origin (m), to widen road searches for big plots. */
const plotReach = (p: PlotGeom) => Math.max(...p.xy.map(([x, y]) => Math.hypot(x, y)));

type Pop = 'site' | 'legend' | 'custom' | null;
type ModalId = 'rules' | 'assume' | 'breakdown' | 'ai-keys' | null;
/** Basemap theme: dark / light vector maps, or Esri World Imagery with labels (satellite hybrid). */
export type Theme = 'dark' | 'light' | 'satellite';

const THEME_KEY = 'bkk-theme';
const THEMES: { id: Theme; label: string; icon: ComponentType }[] = [
  { id: 'dark', label: 'Dark map', icon: IconMoon },
  { id: 'light', label: 'Light map', icon: IconSun },
  { id: 'satellite', label: 'Satellite hybrid', icon: IconSatellite },
];
/** Dark unless the viewer picked another basemap before (storage may be blocked: fall back to dark). */
function initialTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'satellite' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

/** Demolition spinner fallback in case the map never reports completion. */
const DEMOLISH_TIMEOUT_MS = 6000;

/** The inputs the standard designs were last computed from; the custom design reuses them so both share one frame. */
interface DesignCtx {
  input: SiteInput;
  analysis: SiteAnalysis;
  env: { B: Envelope; C: Envelope };
}

/** A custom design the engine could not shape on this plot: a blocked card in plain words (the error goes to the console). */
function blockedCustom(spec: CustomBuildingSpec): Design {
  return {
    id: 'custom',
    name: spec.name,
    tagline: spec.tagline,
    regime: 'B',
    feasible: false,
    reason: 'This custom design couldn’t be shaped to fit this plot. Try another silhouette, or one of the instant ideas.',
    floors: [],
    totals: null,
    checks: [],
    notes: [],
    customSpec: spec,
    unitLabel: spec.program.unitLabel,
  };
}
const withIds = (s: ReadonlySet<string>, ids: string[]) => new Set([...s, ...ids]);
const withoutIds = (s: ReadonlySet<string>, ids: string[]) => {
  if (!ids.some((id) => s.has(id))) return s as Set<string>;
  const n = new Set(s);
  ids.forEach((id) => n.delete(id));
  return n;
};

export function App() {
  const mapRef = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [ring, setRing] = useState<LngLat[] | null>(null);
  const [zones, setZones] = useState<Awaited<ReturnType<typeof loadZones>> | null>(null);
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [type, setType] = useState<BuildingType>(() => {
    if (INITIAL.t) return INITIAL.t;
    const st = useCustomAiStore.getState();
    return st.customActive && st.customSpec ? st.customSpec.legalBasis : 'condo';
  });
  const [toggles, setToggles] = useState<Toggles>({ ...DEFAULT_TOGGLES, ...(INITIAL.g ?? {}) });
  const [overrides, setOverrides] = useState<Record<number, Partial<EdgeSpec>>>(INITIAL.o ?? {});
  const pendingOverrides = useRef<Record<number, Partial<EdgeSpec>> | null>(INITIAL.o ?? null);
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [roadLL, setRoadLL] = useState<RoadLineLL[]>([]);
  const [stations, setStations] = useState<Stations | null>(null);
  const [widening, setWidening] = useState<WideningFC | null>(null);
  const [show, setShow] = useState<{ B: boolean; C: boolean }>({ B: true, C: true });
  const [selDesign, setSelDesign] = useState(INITIAL.d ?? 0);
  const [showMassing, setShowMassing] = useState(true);
  const phone = useMedia('(max-width: 720px)');

  // HUD state: one popover and one modal at a time.
  const [pop, setPop] = useState<Pop>(null);
  const [modal, setModal] = useState<ModalId>(null);
  const [rulesTab, setRulesTab] = useState<'rules' | 'env'>('rules');
  const [street, setStreet] = useState<{ edge: number; saved: CameraState } | null>(null);
  const [googleSV, setGoogleSV] = useState(false);
  const [collisions, setCollisions] = useState<CollisionReport>({ onSite: [], nearby: [] });
  const [demolishedIds, setDemolishedIds] = useState<Set<string>>(() => new Set());
  const [demolishingIds, setDemolishingIds] = useState<Set<string>>(() => new Set());
  const [hoveredBuildingId, setHoveredBuildingId] = useState<string | null>(null);

  // Custom AI state (chats, custom building spec, model choice) is persisted locally via Zustand (`bkk-custom-ai-v1`).
  // API keys stay strictly in React memory below — never persisted to localStorage, sessionStorage, cookies or the URL.
  const customSpec = useCustomAiStore((s) => s.customSpec);
  const customActive = useCustomAiStore((s) => s.customActive);
  const customSelected = useCustomAiStore((s) => s.customSelected);
  const aiModelId = useCustomAiStore((s) => s.modelId);
  const applyCustomStore = useCustomAiStore((s) => s.applyCustomSpec);
  const deactivateCustomStore = useCustomAiStore((s) => s.deactivateCustom);
  const setCustomSelected = useCustomAiStore((s) => s.setCustomSelected);
  const setAiModelId = useCustomAiStore((s) => s.setModelId);
  const [apiKeys, setApiKeys] = useState<Record<AiProviderId, string>>(NO_KEYS);

  // Theme: <html data-theme> drives the CSS variables (satellite keeps the dark glass HUD, crisp over aerial
  // photos); the `bkk-theme` event carries the full basemap choice so the map restyles itself.
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme === 'satellite' ? 'dark' : theme;
    document.documentElement.dataset.basemap = theme;
    window.dispatchEvent(new CustomEvent('bkk-theme', { detail: theme }));
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* private mode: theme just won't persist */
    }
  }, [theme]);

  useEffect(() => {
    loadZones().then(setZones, (e) => setZonesError(String(e)));
    const unsubFull = onFullZonesReady((full) => setZones(full));
    loadStations().then(setStations, () => setStations(null));
    loadWidening().then(setWidening, () => setWidening(null));
    return unsubFull;
  }, []);

  const plot: PlotGeom | null = useMemo(() => (ring && ring.length >= 3 ? buildPlot(ring) : null), [ring]);
  const zone: ZoneLookup | null = useMemo(() => (plot && zones ? lookupPlotZone(zones, plot.ref, plot.ringLngLat) : null), [plot, zones]);

  // Reset per-edge overrides when the number of edges changes (indices no longer line up).
  const edgeCount = plot?.edges.length ?? 0;
  useEffect(() => {
    if (pendingOverrides.current && edgeCount > 0) {
      setOverrides(pendingOverrides.current);
      pendingOverrides.current = null;
    } else setOverrides({});
    setSelectedEdge(null);
  }, [edgeCount]);

  // Road candidates (BMA register cells + OSM lines from loaded basemap tiles). Refreshed when the plot
  // moves and whenever basemap tiles arrive (they may load after the plot is drawn). Not tied to 'idle':
  // on a slow GPU the map can take seconds to go idle.
  const [tilesTick, setTilesTick] = useState(0);
  const [roadsPending, setRoadsPending] = useState(true);
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !ready) return;
    let timer = 0;
    const bump = () => {
      if (!timer) timer = window.setTimeout(() => ((timer = 0), setTilesTick((t) => t + 1)), 400);
    };
    const onData = (e: { sourceId?: string; tile?: unknown; isSourceLoaded?: boolean }) => {
      if ((e.sourceId === 'openmaptiles' || e.sourceId === 'overture-buildings') && (e.tile || e.isSourceLoaded)) bump();
    };
    map.on('sourcedata', onData);
    map.on('moveend', bump);
    return () => {
      clearTimeout(timer);
      map.off('sourcedata', onData);
      map.off('moveend', bump);
    };
  }, [ready]);
  const plotRef = useRef<PlotGeom | null>(null);
  plotRef.current = plot;
  const plotKey = plot ? `${plot.frame.origin[0].toFixed(4)},${plot.frame.origin[1].toFixed(4)}` : '';
  const roadPlotKeyRef = useRef('');
  useEffect(() => {
    const pl = plotRef.current;
    if (!pl) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const map = mapRef.current?.getMap() ?? null;
      let bma: Awaited<ReturnType<typeof loadBmaRoads>> = [];
      try {
        bma = await loadBmaRoads(pl.frame.origin);
      } catch {
        bma = [];
      }
      if (cancelled) return;
      const next = roadCandidates(pl.frame, bma, map, 400 + plotReach(pl));
      const tilesLoading = !!map && !map.isSourceLoaded('openmaptiles');
      setRoadsPending(tilesLoading);
      setRoadLL((prev) => {
        // Keep already-detected OSM roads for the same plot while a theme switch reloads basemap tiles.
        const samePlot = roadPlotKeyRef.current === plotKey;
        if (samePlot && tilesLoading && prev.some((r) => r.source === 'osm') && !next.some((r) => r.source === 'osm')) return prev;
        roadPlotKeyRef.current = plotKey;
        const key = (rs: RoadLineLL[]) =>
          rs
            .map((r) => `${r.source}:${r.ll[0][0].toFixed(6)},${r.ll[0][1].toFixed(6)}:${r.ll.length}`)
            .sort()
            .join('|');
        return key(prev) === key(next) ? prev : next;
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [plotKey, tilesTick]);

  // Auto-detected edge specs.
  const auto = useMemo(() => {
    if (!plot) return [];
    const roads = projectRoads(plot.frame, roadLL, 200 + plotReach(plot));
    return plot.edges.map((e) => {
      const m = matchEdge(e.a, e.b, e.normal, roads);
      if (!m) return { spec: { kind: 'private' } as EdgeSpec, widthSource: null, suspect: false };
      return {
        spec: {
          kind: 'road',
          roadWidth: m.width,
          roadName: m.name || undefined,
          isPublic: m.isPublic,
          roadKey: m.key,
          roadNameTh: m.nameTh,
        } as EdgeSpec,
        widthSource: m.widthSource,
        suspect: m.suspect,
      };
    });
  }, [plot, roadLL]);

  const rows: EdgeRow[] = useMemo(
    () =>
      auto.map((a, i) => {
        const o = overrides[i];
        if (!o) return { spec: a.spec, widthSource: a.widthSource, suspect: a.suspect, auto: true };
        const spec: EdgeSpec = { ...a.spec, ...o };
        if (spec.kind === 'road') {
          spec.roadWidth ??= 8;
          spec.isPublic ??= false;
          spec.roadKey = spec.roadName || spec.roadKey || `edge-${i}`;
        }
        if (spec.kind === 'water') spec.waterWidth ??= 5;
        return {
          spec,
          widthSource: o.roadWidth != null ? 'user' : spec.kind === 'road' ? (a.widthSource ?? 'user') : null,
          suspect: a.suspect,
          auto: false,
        };
      }),
    [auto, overrides],
  );

  const station: StationHit | null = useMemo(
    () => (plot && stations ? nearestStation(plot.frame, plot.xy, stations) : null),
    [plot, stations],
  );
  const wHits = useMemo(() => (plot && widening ? wideningHits(plot.frame, plot.xy, widening) : []), [plot, widening]);

  const analysis = useMemo(() => {
    if (!plot || !zone?.supported || rows.length !== plot.edges.length) return null;
    return analyseSite({
      plot: plot.xy,
      edges: rows.map((r) => r.spec),
      zone: zone.zone!,
      stationDistance: station?.distance ?? null,
      stationName: station?.name,
      type,
      toggles,
    });
  }, [plot, zone, rows, station, type, toggles]);

  const siteInput = useMemo(
    () =>
      analysis && plot
        ? {
            plot: plot.xy,
            edges: rows.map((r) => r.spec),
            zone: zone!.zone!,
            stationDistance: station?.distance ?? null,
            type,
            toggles,
          }
        : null,
    [analysis, plot, rows, zone, station, type, toggles],
  );
  const envelopes: { B: Envelope; C: Envelope } | null = useMemo(() => {
    if (!analysis || !siteInput) return null;
    const t0 = performance.now();
    const r = { B: buildEnvelope(siteInput, analysis, 'B'), C: buildEnvelope(siteInput, analysis, 'C') };
    if (import.meta.env.DEV) console.debug(`envelopes ${(performance.now() - t0).toFixed(1)} ms`);
    return r;
  }, [analysis, siteInput]);

  // Designs are heavier (tens of clipper ops per floor count). They are computed before paint whenever the
  // input changes discretely (plot loaded or redrawn, corner added/removed, roads, type, assumptions). While a
  // corner is being dragged (same edge count, new plot geometry) they trail the last move by twice their own
  // cost (60–400 ms), so a slow giant plot never runs back to back with the drag.
  const [designs, setDesigns] = useState<Design[]>([]);
  // the plot the designs were computed on: its frame origin moves with every drag, the massing stays put
  const [designsFor, setDesignsFor] = useState<PlotGeom | null>(null);
  const [designCtx, setDesignCtx] = useState<DesignCtx | null>(null);
  const designsNow = useRef(true); // set by loadPlot: the next computation runs synchronously
  const designMs = useRef(0);
  const prevPlot = useRef<{ plot: PlotGeom | null; edges: number }>({ plot: null, edges: 0 });
  useLayoutEffect(() => {
    const prev = prevPlot.current;
    prevPlot.current = { plot, edges: edgeCount };
    if (!analysis || !siteInput || !envelopes) {
      setDesigns([]);
      setDesignsFor(null);
      setDesignCtx(null);
      return;
    }
    const run = () => {
      const t0 = performance.now();
      setDesigns(generateDesigns(siteInput, analysis, envelopes.B, envelopes.C));
      setDesignsFor(plot);
      setDesignCtx({ input: siteInput, analysis, env: envelopes });
      designMs.current = performance.now() - t0;
      if (import.meta.env.DEV) console.debug(`designs ${designMs.current.toFixed(1)} ms`);
    };
    const dragging = !designsNow.current && !!prev.plot && prev.plot !== plot && prev.edges === edgeCount;
    designsNow.current = false;
    if (!dragging) return run();
    const t = setTimeout(run, Math.min(400, Math.max(60, 2 * designMs.current)));
    return () => clearTimeout(t);
  }, [analysis, siteInput, envelopes, plot, edgeCount]);

  // The custom concept, computed on the same inputs (and plot frame) as the standard designs, so live tweaks rebuild only
  // this one design. Skipped while the context still belongs to the previous building type (a render before the designs
  // effect catches up with a new legal basis).
  const customDesign = useMemo(() => {
    if (!customActive || !customSpec || !designCtx || designCtx.input.type !== customSpec.legalBasis) return null;
    const t0 = performance.now();
    try {
      return generateCustomDesign(designCtx.input, designCtx.analysis, designCtx.env.B, designCtx.env.C, customSpec);
    } catch (e) {
      console.error('Custom design failed', e);
      return blockedCustom(customSpec);
    } finally {
      if (import.meta.env.DEV) console.debug(`custom design ${(performance.now() - t0).toFixed(1)} ms`);
    }
  }, [customActive, customSpec, designCtx]);
  const allDesigns = useMemo(() => (customDesign ? [...designs, customDesign] : designs), [designs, customDesign]);
  const selIndex = customSelected && customDesign ? designs.length : Math.min(selDesign, designs.length - 1);
  // While the custom card is selected (on a matching legal basis) but its design is still computing, hold massing briefly;
  // if a shared URL or type switch changed `type` away from `customSpec.legalBasis`, show the standard design instead of null.
  const customMatchesType = !!customSpec && type === customSpec.legalBasis;
  const design = customActive && customSelected && customMatchesType && !customDesign ? null : (allDesigns[selIndex] ?? null);

  // If a shared URL loaded with explicit plot/type (`#s=`) whose type differs from persisted custom state, deactivate custom so the shared scene shows cleanly.
  useEffect(() => {
    if ((INITIAL.p || INITIAL.t) && customActive && customSpec && INITIAL.t && INITIAL.t !== customSpec.legalBasis) {
      deactivateCustomStore();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On a plot switch or a freshly drawn plot, open on the feasible design with the most counted GFA (the
  // previous index may be N/A here, e.g. a tower on a 6 m soi). Stays armed while roads/tiles finish
  // loading after flyTo, and disarms as soon as the viewer explicitly picks a design.
  const autoSelectBestRef = useRef(false);
  useEffect(() => {
    if (!designs.length) return;
    if (!autoSelectBestRef.current && selDesign < designs.length) return;
    const best = designs
      .map((d, i) => ({ d, i }))
      .filter(({ d }) => d.feasible && d.floors.length > 0)
      .sort((a, b) => (b.d.totals?.gfa ?? 0) - (a.d.totals?.gfa ?? 0))[0];
    setSelDesign(best ? best.i : 0);
  }, [designs, selDesign]);
  const allDesignsRef = useRef(allDesigns);
  allDesignsRef.current = allDesigns;
  /** Select a card by its index in `allDesigns` (dock, Street View AR, breakdown tabs). */
  const selectDesign = useCallback((i: number) => {
    autoSelectBestRef.current = false;
    if (allDesignsRef.current[i]?.id === 'custom') return setCustomSelected(true);
    setCustomSelected(false);
    setSelDesign(i);
  }, []);

  // Where each edge's label sits (5 m outside the edge midpoint, clear of the massing).
  const edgeAnchors: LngLat[] = useMemo(
    () =>
      plot
        ? plot.edges.map((e) => plot.frame.toLngLat([(e.a[0] + e.b[0]) / 2 + 5 * e.normal[0], (e.a[1] + e.b[1]) / 2 + 5 * e.normal[1]]))
        : [],
    [plot],
  );

  // Edge overlay on the map.
  useEffect(() => {
    const ov = mapRef.current?.edges();
    if (!ov || !ready) return;
    if (!plot || drawing) return ov.clear();
    ov.update(
      plot.edges.map((_, i) => {
        const s = rows[i]?.spec ?? { kind: 'private' };
        const text =
          s.kind === 'road'
            ? `${i + 1} · ${s.isPublic ? '' : 'private '}road ${fmt(s.roadWidth ?? 0, 1)} m`
            : s.kind === 'water'
              ? `${i + 1} · water`
              : `${i + 1}`;
        return {
          index: i,
          a: plot.ringLngLat[i],
          b: plot.ringLngLat[(i + 1) % plot.ringLngLat.length],
          at: edgeAnchors[i],
          kind: s.kind,
          text,
          selected: selectedEdge === i,
        };
      }),
    );
  }, [plot, rows, selectedEdge, ready, drawing, edgeAnchors]);

  // Scan Overture buildings overlapping or bordering the plot for collision warnings & demolition simulation.
  // The scan queries rendered features, so it trails corner drags and tile bursts by 150 ms instead of running
  // on every pointer move.
  useEffect(() => {
    if (!plot || !ready || drawing) {
      setCollisions((c) => (c.onSite.length || c.nearby.length ? { onSite: [], nearby: [] } : c));
      return;
    }
    const t = setTimeout(() => {
      const report = mapRef.current?.scanCollisions(plot);
      if (report) setCollisions(report);
    }, 150);
    return () => clearTimeout(t);
  }, [plot, ready, tilesTick, drawing]);

  // Per-building demolition. `demolishedIds` outlives plot edits: after dragging a corner over more buildings the
  // earlier ones stay demolished and only the newly covered ones show as standing collisions.
  const demoOwner = useRef(new Map<string, number>()); // building id → demolish call whose spinner it shows
  const demoSeq = useRef(0);
  const resetDemolition = useCallback(() => {
    mapRef.current?.restoreBuildings();
    demoOwner.current.clear();
    setDemolishedIds(new Set());
    setDemolishingIds(new Set());
    setHoveredBuildingId(null);
  }, []);
  const standingOnSite = useMemo(() => collisions.onSite.filter((b) => !demolishedIds.has(b.id)), [collisions.onSite, demolishedIds]);

  // 3D scene: plot outline + envelopes (cheap: rebuilt with the plot) and the selected design's massing (the
  // expensive part: built once per design, in the frame the design was computed in, and shifted into the current
  // plot frame, so dragging a corner never rebuilds it frame by frame).
  const massingOn = showMassing && !!envelopes && !drawing && !!design?.floors.length && !!designsFor;
  const massingRef = useRef<THREE.Group | null>(null);
  const placeMassing = useCallback(() => {
    const g = massingRef.current;
    const p = plotRef.current;
    if (!g || !p || !designsFor) return;
    const [dx, dy] = p.frame.toXY(designsFor.frame.origin);
    g.position.set(dx, dy, 0);
  }, [designsFor]);
  useEffect(() => {
    const three = mapRef.current?.three();
    if (!three || !ready || !massingOn || !design || !designsFor) return;
    const t0 = performance.now();
    const group = new THREE.Group();
    group.add(designObject(design, type, designsFor.xy));
    if (import.meta.env.DEV) console.debug(`design mesh ${(performance.now() - t0).toFixed(1)} ms`);
    massingRef.current = group;
    placeMassing();
    three.root.add(group);
    three.repaint();
    return () => {
      massingRef.current = null;
      three.root.remove(group);
      disposeGroup(group);
      three.repaint();
    };
  }, [ready, massingOn, design, designsFor, type, placeMassing]);
  useEffect(() => {
    placeMassing();
    mapRef.current?.three()?.repaint();
  }, [plot, placeMassing]);

  useEffect(() => {
    const three = mapRef.current?.three();
    if (!three || !ready) return;
    const group = new THREE.Group();
    if (plot) {
      three.setOrigin(plot.frame.origin);
      group.add(outline(plot.xy, 0.3, PLOT_OUTLINE));
      if (envelopes && !drawing) {
        const massing = showMassing && !!design?.floors.length;
        const fade = (st: typeof ENV_STYLE.B, k: 'B' | 'C') => (massing ? { ...st, opacity: design!.regime === k ? 0.1 : 0.05 } : st);
        // When massing is visible, clip the soaring 2:1 high-rise prism cleanly above the building with an open-sky rim.
        const capC = massing && envelopes.C.maxHeight > 70 ? { visualCapZ: Math.max((design?.totals?.highest ?? 45) + 20, 70) } : undefined;
        if (show.B && envelopes.B.available) group.add(envelopeObject(envelopes.B, fade(ENV_STYLE.B, 'B')));
        if (show.C && envelopes.C.available) group.add(envelopeObject(envelopes.C, fade(ENV_STYLE.C, 'C'), capC));
      }
    }
    three.root.add(group);
    three.repaint();
    return () => {
      three.root.remove(group);
      disposeGroup(group);
      three.repaint();
    };
  }, [plot, ready, envelopes, show, drawing, design, showMassing]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as Record<string, unknown>;
    w.__setPlot = (r: LngLat[]) => mapRef.current?.setPlot(r);
    w.__map = () => mapRef.current?.getMap();
  }, []);
  if (import.meta.env.DEV)
    (window as unknown as Record<string, unknown>).__debug = { roadLL, auto, analysis, plot, siteInput, designs, customDesign };

  const onPlotChange = useCallback((r: LngLat[] | null) => setRing(r), []);

  const fitView = useCallback((r: LngLat[], duration?: number) => {
    const map = mapRef.current?.getMap();
    if (map) fitPlot(map, r, { dock: true, duration });
  }, []);

  const loadPlot = useCallback(
    (r: LngLat[], keepDesign = false) => {
      designsNow.current = true;
      if (!keepDesign) autoSelectBestRef.current = true;
      mapRef.current?.setPlot(r);
      fitView(r);
    },
    [fitView],
  );

  // Restore a shared link once the map is ready.
  useEffect(() => {
    if (ready && INITIAL.p) loadPlot(INITIAL.p, INITIAL.d != null);
  }, [ready, loadPlot]);

  // Keep the URL in sync (debounced).
  useEffect(() => {
    const t = setTimeout(() => {
      const g: Partial<Toggles> = {};
      (Object.keys(toggles) as (keyof Toggles)[]).forEach((k) => {
        if (toggles[k] !== DEFAULT_TOGGLES[k]) (g as Record<string, unknown>)[k] = toggles[k];
      });
      writeUrlState({ p: ring ?? undefined, t: type, o: overrides, g, d: selDesign });
    }, 300);
    return () => clearTimeout(t);
  }, [ring, type, overrides, toggles, selDesign]);

  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      window.prompt('Copy this link:', location.href);
    }
  };

  const closeAll = () => {
    setPop(null);
    setModal(null);
    setSelectedEdge(null);
  };

  // --- AI Custom Studio
  /** Put a custom concept on the map and select its card; its legal basis becomes the building type (rules, envelopes). */
  const applyCustom = useCallback(
    (spec: CustomBuildingSpec) => {
      applyCustomStore(spec);
      setType(spec.legalBasis);
    },
    [applyCustomStore],
  );
  /** Back to the standard concepts; the custom one stays saved for ✨ Custom to resume. */
  const removeCustom = useCallback(() => {
    deactivateCustomStore();
  }, [deactivateCustomStore]);
  const pickType = (t: BuildingType) => {
    setType(t);
    removeCustom();
  };
  const toggleStudio = () => {
    setSelectedEdge(null);
    setPop((p) => (p === 'custom' ? null : 'custom'));
  };
  const setApiKey = useCallback((p: AiProviderId, key: string) => setApiKeys((k) => ({ ...k, [p]: key })), []);
  const evaluateCustomSpec = useCallback(
    (spec: CustomBuildingSpec): DesignFeedback | null => {
      if (!plot || !zone?.zone || !zone.supported) return null;
      const input: SiteInput = {
        plot: plot.xy,
        edges: rows.map((r) => r.spec),
        zone: zone.zone,
        stationDistance: station?.distance ?? null,
        type: spec.legalBasis,
        toggles,
      };
      const an = analyseSite(input);
      const envB = buildEnvelope(input, an, 'B');
      const envC = buildEnvelope(input, an, 'C');
      const d = generateCustomDesign(input, an, envB, envC, spec);
      return {
        feasible: d.feasible,
        regime: d.regime,
        reason: d.reason,
        floors: d.floors.length,
        gfaM2: Math.round(d.totals?.gfa ?? 0),
        heightM: Math.round((d.totals?.highest ?? 0) * 10) / 10,
        units: d.totals?.units ?? 0,
        unitLabel: d.unitLabel ?? spec.program.unitLabel,
        farUsed: Math.round((d.totals?.far ?? 0) * 100) / 100,
        osrPct: d.totals && plot.area > 0 ? Math.round((d.totals.openSpace / plot.area) * 1000) / 10 : 0,
        failedChecks: d.checks.filter((c) => c.status === 'fail').map((c) => `${c.label}: ${c.value} (limit ${c.limit})`),
        warnings: d.notes.filter((n) => n.startsWith('WARNING') || n.includes('dropped') || n.includes('trimmed')),
      };
    },
    [plot, zone, rows, station, toggles],
  );

  const jumpTo = (id: string) => {
    const s = EXAMPLE_SITES.find((x) => x.id === id)!;
    closeAll();
    resetDemolition();
    setOverrides({});
    autoSelectBestRef.current = true;
    if (s.plot) loadPlot(s.plot);
    else {
      mapRef.current?.clearPlot();
      mapRef.current?.flyTo(s.center, s.zoom);
    }
  };

  // --- street view (Google Street View AR + zero-key 3D pedestrian fallback)
  const svEdges = useMemo(() => (plot ? streetEdges(plot, rows) : []), [plot, rows]);
  const roadEdgeIndices = useMemo(() => rows.map((r, i) => (r.spec.kind === 'road' ? i : -1)).filter((i) => i >= 0), [rows]);
  const roadWidths = useMemo(() => {
    const out: Record<number, number> = {};
    rows.forEach((r, i) => {
      if (r.spec.kind === 'road' && r.spec.roadWidth != null) out[i] = r.spec.roadWidth;
    });
    return out;
  }, [rows]);

  const handleDemolish = useCallback(
    (ids: string[]) => {
      const targets = collisions.onSite.filter((b) => ids.includes(b.id) && !demolishedIds.has(b.id));
      if (!targets.length) return;
      const tIds = targets.map((b) => b.id);
      const tok = ++demoSeq.current;
      tIds.forEach((id) => demoOwner.current.set(id, tok));
      setDemolishedIds((s) => withIds(s, tIds));
      setDemolishingIds((s) => withIds(s, tIds));
      let timer = 0;
      const finish = () => {
        clearTimeout(timer);
        const mine = tIds.filter((id) => demoOwner.current.get(id) === tok);
        mine.forEach((id) => demoOwner.current.delete(id));
        if (mine.length) setDemolishingIds((s) => withoutIds(s, mine));
      };
      timer = window.setTimeout(finish, Math.min(8000, Math.max(DEMOLISH_TIMEOUT_MS, targets.length * 250 + 4000)));
      mapRef.current?.demolishBuildings(targets, finish);
    },
    [collisions.onSite, demolishedIds],
  );

  const handleRestore = useCallback(
    (ids?: string[]) => {
      if (!ids) return resetDemolition();
      mapRef.current?.restoreBuildings(ids);
      ids.forEach((id) => demoOwner.current.delete(id));
      setDemolishedIds((s) => withoutIds(s, ids));
      setDemolishingIds((s) => withoutIds(s, ids));
    },
    [resetDemolition],
  );

  const showCollisionCard = !!plot && !street && !googleSV && (collisions.onSite.length > 0 || collisions.nearby.length > 0);
  // Map highlights: standing on-site buildings, close neighbours, and the one hovered in the card.
  const nearbyIds = useMemo(() => collisions.nearby.map((b) => b.id), [collisions.nearby]);
  const highlightKey = `${standingOnSite.map((b) => b.id).join(',')}|${nearbyIds.join(',')}|${showCollisionCard ? (hoveredBuildingId ?? '') : ''}`;
  useEffect(() => {
    if (!ready) return;
    mapRef.current?.setCollisionHighlights({
      onSiteIds: standingOnSite.map((b) => b.id),
      nearbyIds,
      hoveredId: showCollisionCard ? hoveredBuildingId : null,
    });
    // Keyed on the id lists (not array identity) so tile refreshes that find the same buildings don't re-send.
  }, [ready, highlightKey]);

  const enterStreet = (edge = svEdges[0]) => {
    const map = mapRef.current?.getMap();
    if (!map || !plot || edge == null) return;
    closeAll();
    setGoogleSV(false);
    const saved = street?.saved ?? saveCamera(map);
    flyStreet(map, plot, edge);
    setStreet({ edge, saved });
  };
  const openGoogleStreetView = () => {
    if (!plot) return;
    closeAll();
    if (street) exitStreet();
    setGoogleSV(true);
  };
  const streetRef = useRef(street);
  streetRef.current = street;
  const exitStreet = useCallback(() => {
    const map = mapRef.current?.getMap();
    const s = streetRef.current;
    if (s && map) restoreCamera(map, s.saved);
    setStreet(null);
  }, []);
  // Leave street view if the plot goes away, is redrawn, or loses that edge.
  useEffect(() => {
    if (!plot) resetDemolition();
    if (!plot || drawing) setGoogleSV(false);
    if (!street) return;
    if (!plot || drawing || street.edge >= plot.edges.length) {
      const map = mapRef.current?.getMap();
      if (map) resetLimits(map, street.saved);
      setStreet(null);
    }
  }, [plot, drawing, street]);

  const startDrawing = () => {
    closeAll();
    autoSelectBestRef.current = true; // the new plot opens on its best design
    setGoogleSV(false);
    if (street) exitStreet();
    mapRef.current?.startDrawing();
  };
  const plotActions: PlotActions = {
    redraw: startDrawing,
    fit: () => plot && fitView(plot.ringLngLat),
    clear: () => {
      closeAll();
      mapRef.current?.clearPlot();
    },
    example: jumpTo,
  };

  /** Open the edge editor; pan if its label is off screen. */
  const openEdge = (i: number) => {
    setPop(null);
    setSelectedEdge(i);
    const map = mapRef.current?.getMap();
    const at = edgeAnchors[i];
    if (!map || !at) return;
    const p = map.project(at);
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    if (p.x < 160 || p.x > w - 160 || p.y < 200 || p.y > h - 200) map.easeTo({ center: at, duration: 600 });
  };

  // Esc closes the top-most layer: modal → popover → edge editor → street view. (Drawing and Google Street View AR handle their own Esc.)
  // Radix layers (shadcn Dialogs, the model / Street / Plot popovers) dismiss themselves on a capture-phase listener and
  // mark the event handled, so one Esc closes only the innermost layer: model popover → AI keys dialog → Custom AI.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || drawing || googleSV) return;
      if (modal) setModal(null);
      else if (pop) setPop(null);
      else if (selectedEdge != null) setSelectedEdge(null);
      else if (street) exitStreet();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing, googleSV, modal, pop, selectedEdge, street, exitStreet]);

  // Camera shortcuts: Q / E turn 30° left / right. Not while typing, in a modal or in Google Street View.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || modal || googleSV) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const key = e.key.toLowerCase();
      if (key !== 'q' && key !== 'e') return;
      const map = mapRef.current?.getMap();
      if (!map) return;
      map.easeTo({ bearing: map.getBearing() + (key === 'q' ? -30 : 30), duration: 350 });
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [googleSV, modal]);

  // Popovers close on outside click (their trigger buttons count as inside).
  const siteRef = useRef<HTMLDivElement>(null);
  const siteBtn = useRef<HTMLButtonElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const legendBtn = useRef<HTMLButtonElement>(null);
  const closePop = useCallback(() => setPop(null), []);
  useDismiss(pop === 'site', closePop, [siteRef, siteBtn]);
  useDismiss(pop === 'legend', closePop, [legendRef, legendBtn]);
  const togglePop = (p: Exclude<Pop, null>) => {
    setSelectedEdge(null);
    setPop((cur) => (cur === p ? null : p));
  };

  const stationText = station
    ? `${station.name} ${fmt(station.distance)} m (${station.basis})`
    : stations
      ? 'none within 3 km'
      : 'loading…';

  const supported = !!zone?.supported;
  const hasResults = !!(analysis && envelopes);
  // Plain-language site facts sent with an AI prompt, so the model shapes the concept around this plot's real rules.
  const siteBrief: SiteBriefContext | null = useMemo(() => {
    if (!plot || !zone?.zone || !analysis || !envelopes) return null;
    const roads = analysis.roads
      .map(
        (r) =>
          `${r.name || 'Unnamed road'} (${r.isPublic ? 'public' : 'private'}, ${fmt(r.width, 1)} m wide, ${fmt(r.frontage)} m frontage)`,
      )
      .join('; ');
    return {
      areaM2: Math.round(plot.area),
      zone: zone.zone,
      roadsSummary: roads || 'No road frontage detected (access over private land)',
      stationSummary: station
        ? `${station.name}, ${fmt(station.distance)} m from the plot (${station.basis})`
        : 'No rail station within 3 km',
      farCap: analysis.far,
      midRiseAvailable: envelopes.B.available,
      highRiseAvailable: envelopes.C.available,
      highRiseReason: envelopes.C.available ? undefined : envelopes.C.reason,
    };
  }, [plot, zone, analysis, envelopes, station]);
  const score = design ? checkScore(design.checks) : null;
  const assumptionsChanged = (Object.keys(DEFAULT_TOGGLES) as (keyof Toggles)[]).some((k) => toggles[k] !== DEFAULT_TOGGLES[k]);
  const siteWarnings =
    !!plot && (wHits.length > 0 || plot.area > LARGE_PLOT || (zone?.straddles.length ?? 0) > 0 || (supported && roadsPending));
  const typeInfo = TYPES.find((t) => t.id === type)!;
  // Google Maps Street View link for the road the 3D view would face (the current one while in street view).
  const facingEdge = street?.edge ?? svEdges[0];
  const mapsUrl = useMemo(() => {
    if (!plot || facingEdge == null || facingEdge >= plot.edges.length) return null;
    const shot = streetShot(plot, facingEdge);
    return googleStreetViewUrl(shot.eye, shot.heading);
  }, [plot, facingEdge]);
  const edgeOpen = plot && selectedEdge != null && rows[selectedEdge] && !drawing && !street ? selectedEdge : null;

  const zonePill = plot ? (
    <button
      ref={siteBtn}
      className={`pill zone-pill${pop === 'site' ? ' on' : ''}${zone && !supported ? ' unsupported' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={pop === 'site'}
      title="Site, zone & edges"
      onClick={() => togglePop('site')}
    >
      <i className="zone-dot" style={{ background: zone?.info?.colour ?? '#64748b' }} />
      <b lang="th">{zone ? (zone.zone ?? 'No zone') : zonesError ? 'Zone ?' : '…'}</b>
      <span className="sep">·</span>
      <span className="num">{fmt(plot.area)} m²</span>
      {siteWarnings && <i className="warn-dot" aria-label="Has notes" />}
      <IconChevron dir={pop === 'site' ? 'up' : 'down'} />
    </button>
  ) : null;

  return (
    <div
      className={`app${phone ? ' phone' : ''}${drawing ? ' is-drawing' : ''}${street ? ' is-street' : ''}${showCollisionCard && !drawing ? ' has-collisions' : ''}`}
    >
      <MapView
        ref={mapRef}
        theme={theme}
        initialCenter={EXAMPLE_SITES[0].center}
        initialZoom={16.3}
        onPlotChange={onPlotChange}
        onDrawingChange={setDrawing}
        onReady={() => setReady(true)}
        onEdgeSelect={(i) => {
          if (street) return;
          setPop(null);
          setSelectedEdge(i);
        }}
      />

      {drawing ? (
        <div className="draw-banner glass" role="status">
          <IconPen />
          <span>
            <b>Click corners to draw your plot</b>
            <span className="db-sub"> · Click first point to close · Esc to cancel</span>
          </span>
          <Button size="sm" onClick={() => mapRef.current?.cancelDrawing()}>
            Cancel
          </Button>
        </div>
      ) : (
        <>
          {/* Top-left: brand, site pill, building type; cards hang below */}
          <div className="hud-left">
            <div className="hud-row">
              <div className={`pill brand${plot ? ' compact' : ''}`} title="Plot Envelope · Bangkok 2013 Comprehensive Plan">
                <span className="brand-mark" aria-hidden="true">
                  PE
                </span>
                {!plot && (
                  <span className="brand-text">
                    <b>Plot Envelope</b>
                    <small>Bangkok · zone {SUPPORTED_ZONE}</small>
                  </span>
                )}
                {plot && <h1 className="sr-only">Plot Envelope</h1>}
              </div>
              {zonePill}
              <div className="type-group">
                <div className={`pill seg-pill type-seg${customActive ? ' basis' : ''}`} role="radiogroup" aria-label="Building type">
                  {TYPES.map((t) => (
                    <button
                      key={t.id}
                      role="radio"
                      aria-checked={type === t.id}
                      className={type === t.id ? 'on' : ''}
                      title={
                        customActive && type === t.id
                          ? `Your custom design follows ${t.label} rules · click for the standard ${t.short} concepts`
                          : `${t.label} · ${t.th}`
                      }
                      aria-label={t.label}
                      onClick={() => pickType(t.id)}
                    >
                      {t.short}
                    </button>
                  ))}
                </div>
                <button
                  className={`pill custom-pill${customActive || pop === 'custom' ? ' on' : ''}`}
                  aria-haspopup="dialog"
                  aria-expanded={pop === 'custom'}
                  aria-label={
                    customActive && customSpec
                      ? `Custom AI assistant: ${customSpec.name} is on the map`
                      : customSpec
                        ? `Custom AI assistant: ${customSpec.name} is saved`
                        : 'Custom AI assistant'
                  }
                  title={
                    customActive && customSpec
                      ? `Custom design: ${customSpec.name} · click to refine with AI`
                      : 'Describe a custom building or refine live with AI'
                  }
                  onPointerEnter={preloadStudio}
                  onFocus={preloadStudio}
                  onClick={toggleStudio}
                >
                  <ArchitectBot size={22} />
                  <span>Custom</span>
                  {/* active: the name on wide screens, a glowing dot elsewhere; saved but off the map: an amber dot */}
                  {customSpec && <i className={`custom-dot${customActive ? ' on' : ''}`} aria-hidden="true" />}
                  {customActive && customSpec && <span className="custom-name">{customSpec.name}</span>}
                </button>
              </div>
            </div>

            {pop === 'site' && plot && (
              <SitePopover
                ref={siteRef}
                plot={plot}
                zone={zone}
                zonesError={zonesError}
                station={station}
                stationsLoaded={!!stations}
                widening={wHits}
                rows={rows}
                roadsPending={roadsPending}
                selectedEdge={selectedEdge}
                onEdge={openEdge}
                onRedraw={startDrawing}
                onClear={plotActions.clear}
                onFit={() => {
                  setPop(null);
                  plotActions.fit();
                }}
              />
            )}

            {pop === 'custom' && !drawing && (
              <Suspense
                fallback={
                  <div className="float-card glass custom-pop cp-loading" role="status">
                    <ArchitectBot size={26} track={false} /> Opening Custom AI…
                  </div>
                }
              >
                <CustomStudioModal
                  spec={customSpec}
                  active={customActive}
                  design={customDesign}
                  plotStatus={!plot ? 'none' : !supported ? 'unsupported' : 'ready'}
                  site={siteBrief}
                  modelId={aiModelId}
                  apiKeys={apiKeys}
                  onModelChange={setAiModelId}
                  onOpenKeys={() => setModal('ai-keys')}
                  onApply={applyCustom}
                  evaluateSpec={evaluateCustomSpec}
                  onRemove={removeCustom}
                  onClose={() => setPop(null)}
                />
              </Suspense>
            )}

            {!plot && !street && pop !== 'custom' && (
              <section className="float-card glass welcome">
                <h2>Check what you can build in Bangkok</h2>
                <p className="muted">
                  Pick a sample site below or trace your own land in zone {SUPPORTED_ZONE} to see the allowed building size, height limit,
                  parking, and 3D concept options right away.
                </p>
                <ol className="welcome-steps">
                  <li>Pick a sample site below, or click <b>Draw your land</b></li>
                  <li>Choose a building type at the top (<b>Condo</b>, <b>+Shops</b>, <b>Dorm</b>, <b>Hotel</b>, <b>Office</b>)</li>
                  <li>Click any orange road badge on the map to adjust road width</li>
                </ol>
                {zonesError && <p className="error">Could not load zoning data ({zonesError}).</p>}
                <div className="welcome-actions">
                  <Button variant="default" disabled={!ready} onClick={startDrawing}>
                    <IconPen /> Draw your land
                  </Button>
                </div>
                <div className="chip-row">
                  <span className="muted small">Try a site</span>
                  {EXAMPLE_SITES.map((x) => (
                    <button key={x.id} className="chip" disabled={!ready} title={x.label} onClick={() => jumpTo(x.id)}>
                      <IconPin /> {exampleChip(x.id)}
                    </button>
                  ))}
                </div>
                <p className="fine">{DISCLAIMER}</p>
              </section>
            )}

            {plot && zone && !supported && pop !== 'site' && !street && <ZoneNotice zone={zone} onJump={jumpTo} />}
          </div>

          {/* Top-right toolbar */}
          <div className="hud-right" role="toolbar" aria-label="View and tools">
            <div className="pill layers" role="group" aria-label="Layers">
              <button
                className={`layer${show.B && envelopes?.B.available ? ' on' : ''}`}
                aria-pressed={show.B}
                disabled={!envelopes?.B.available}
                title="Mid-rise height limit (Envelope B · under 23 m)"
                onClick={() => setShow((s) => ({ ...s, B: !s.B }))}
              >
                <i className="dot B" /> Mid
              </button>
              <button
                className={`layer${show.C && envelopes?.C.available ? ' on' : ''}`}
                aria-pressed={show.C}
                disabled={!envelopes?.C.available}
                title={
                  envelopes?.C.available
                    ? 'High-rise height limit (Envelope C · 2:1 road slope)'
                    : `High-rise not allowed here: ${envelopes?.C.reason ?? 'needs ≥ 10 m public road'}`
                }
                onClick={() => setShow((s) => ({ ...s, C: !s.C }))}
              >
                <i className="dot C" /> High
              </button>
              <button
                className={`layer${showMassing && allDesigns.length ? ' on' : ''}`}
                aria-pressed={showMassing}
                disabled={!allDesigns.length}
                title="Show or hide the 3D building model"
                onClick={() => setShowMassing((v) => !v)}
              >
                3D
              </button>
              <button
                ref={legendBtn}
                className={`layer legend-btn${pop === 'legend' ? ' on' : ''}`}
                aria-expanded={pop === 'legend'}
                aria-label="Map guide & legend"
                title="Map guide & colours"
                onClick={() => togglePop('legend')}
              >
                ?
              </button>
            </div>

            <StreetMenu
              disabled={!plot || !ready}
              active={!!street || googleSV}
              mapsUrl={mapsUrl}
              onGoogleAR={openGoogleStreetView}
              onEyeLevel={() => enterStreet(street?.edge ?? svEdges[0])}
              onExit={() => (googleSV ? setGoogleSV(false) : exitStreet())}
            />

            {supported && hasResults && (
              <button
                className={`pill tool rules-btn${score ? ` ${score.tone}` : ''}`}
                title="Rules that apply & envelopes"
                aria-label={score ? `Rules: ${score.pass} of ${score.total} checks pass` : 'Rules that apply & envelopes'}
                onClick={() => {
                  setPop(null);
                  setModal('rules');
                }}
              >
                <IconRules />
                <span className="tool-label">Rules</span>
                {score && (
                  <span className={`score ${score.tone}`}>
                    <span className="score-frac">
                      {score.pass}/{score.total}{' '}
                    </span>
                    {score.tone === 'ok' ? '✓' : '!'}
                  </span>
                )}
              </button>
            )}

            <button
              className="pill tool icon-only"
              aria-label={`Assumptions${assumptionsChanged ? ' (changed from defaults)' : ''}`}
              title={assumptionsChanged ? 'Assumptions · changed from the conservative defaults' : 'Assumptions'}
              onClick={() => {
                setPop(null);
                setModal('assume');
              }}
            >
              <IconGear />
              {assumptionsChanged && <i className="warn-dot" />}
            </button>

            <button
              className={`pill tool${copied ? ' ok' : ''}`}
              onClick={copyLink}
              title="Copy a link to this plot, roads and settings (standard designs)"
            >
              {copied ? <IconCheck /> : <IconShare />}
              <span className="tool-label">{copied ? 'Copied' : 'Share'}</span>
            </button>

            <div className="pill seg-pill theme-seg" role="radiogroup" aria-label="Basemap">
              {THEMES.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  role="radio"
                  aria-checked={theme === id}
                  aria-label={label}
                  title={label}
                  className={`ts-${id}${theme === id ? ' on' : ''}`}
                  onClick={() => setTheme(id)}
                >
                  <Icon />
                </button>
              ))}
            </div>

            {pop === 'legend' && (
              <div ref={legendRef} className="float-card glass legend-pop" role="dialog" aria-label="Map legend">
                <MapLegend
                  theme={theme}
                  show={show}
                  envelopes={envelopes}
                  massing={showMassing && allDesigns.length > 0}
                  type={type}
                  hasPlot={!!plot}
                />
              </div>
            )}
          </div>

          {/* Bottom-left, beside the scale bar: how to drive the camera (desktop pointers only; phones get it in the legend) */}
          <div className="cam-hints" aria-label="Camera controls">
            <span>
              <kbd>Drag</kbd> pan
            </span>
            <span>
              <kbd>Option/Alt</kbd>+drag or <kbd>Right-drag</kbd> rotate &amp; tilt
            </span>
            <span>
              <kbd>Q</kbd>/<kbd>E</kbd> turn
            </span>
          </div>

          {/* Bottom: design dock, or street-view bar */}
          {street && plot ? (
            <StreetViewBar
              plot={plot}
              rows={rows}
              edges={svEdges}
              edge={street.edge}
              onEdge={(i) => enterStreet(i)}
              onGoogleAR={openGoogleStreetView}
              onExit={exitStreet}
            />
          ) : (
            plot &&
            supported &&
            (allDesigns.length > 0 ? (
              <DesignDock
                designs={allDesigns}
                type={type}
                selected={selIndex}
                onSelect={selectDesign}
                onBreakdown={() => {
                  setPop(null);
                  setModal('breakdown');
                }}
                onEditRoad={() => openEdge(svEdges[0] ?? 0)}
                plotActions={plotActions}
              />
            ) : (
              <div className="dock glass dock-loading" role="status">
                <span className="spinner" aria-hidden="true" /> Computing envelope & concept designs…
                <PlotMenu actions={plotActions} up />
              </div>
            ))
          )}
          {plot && zone && !supported && !street && (
            <div className="dock-mini">
              <PlotMenu actions={plotActions} up className="bg-card glass-blur elev-glass-sm" />
            </div>
          )}

          {showCollisionCard && (
            <CollisionBanner
              onSite={collisions.onSite}
              nearby={collisions.nearby}
              demolishedIds={demolishedIds}
              demolishingIds={demolishingIds}
              hoveredId={hoveredBuildingId}
              onDemolish={handleDemolish}
              onRestore={handleRestore}
              onHoverBuilding={setHoveredBuildingId}
            />
          )}

          {edgeOpen != null && plot && (
            <EdgePopover
              key={edgeOpen}
              map={mapRef.current?.getMap() ?? null}
              at={edgeAnchors[edgeOpen]}
              away={plot.ref}
              index={edgeOpen}
              count={plot.edges.length}
              edge={plot.edges[edgeOpen]}
              row={rows[edgeOpen]}
              sheet={phone}
              onNavigate={openEdge}
              onChange={(p) => setOverrides((o) => ({ ...o, [edgeOpen]: { ...o[edgeOpen], ...p } }))}
              onReset={() =>
                setOverrides((o) => {
                  const n = { ...o };
                  delete n[edgeOpen];
                  return n;
                })
              }
              onClose={() => setSelectedEdge(null)}
            />
          )}
        </>
      )}

      <Modal<'rules' | 'env'>
        open={modal === 'rules' && !!analysis && !!envelopes}
        title="Rules & envelopes"
        subtitle={
          <>
            Zone <span lang="th">{zone?.zone}</span> · {typeInfo.label} <span lang="th">({typeInfo.th})</span>
          </>
        }
        onClose={() => setModal(null)}
        tabs={{
          value: rulesTab,
          onChange: setRulesTab,
          items: [
            { id: 'rules', label: 'Rules that apply' },
            { id: 'env', label: 'Envelopes B vs C' },
          ],
        }}
        footer={<p className="fine">{DISCLAIMER}</p>}
      >
        {analysis &&
          envelopes &&
          (rulesTab === 'rules' ? (
            <RulesCard rules={analysis.rules} />
          ) : (
            <EnvelopeCard envelopes={envelopes} analysis={analysis} show={show} onShow={setShow} />
          ))}
      </Modal>

      <Modal
        open={modal === 'assume'}
        title="Assumptions"
        subtitle="Conservative by default · each toggle names the clause it relaxes"
        onClose={() => setModal(null)}
        footer={
          <>
            <p className="fine">{DISCLAIMER}</p>
            <Button size="sm" disabled={!assumptionsChanged} onClick={() => setToggles({ ...DEFAULT_TOGGLES })}>
              Reset to defaults
            </Button>
          </>
        }
      >
        <AssumptionsCard t={toggles} onChange={(p) => setToggles((t) => ({ ...t, ...p }))} stationText={stationText} type={type} />
      </Modal>

      {design && (
        <Modal<Design['id']>
          open={modal === 'breakdown'}
          wide
          title={design.name}
          subtitle={
            <>
              {design.id === 'custom' && (
                <span className="sub-ai">
                  <IconSparkles size={13} /> Custom design ·{' '}
                </span>
              )}
              <span className={`pill-badge ${designBadge(design).tone}`} title={designBadge(design).title}>
                {designBadge(design).text}
              </span>{' '}
              {typeInfo.label}
              {design.id === 'custom' ? ' rules' : ''} · {plot ? `${fmt(plot.area)} m² site` : ''}
            </>
          }
          onClose={() => setModal(null)}
          tabs={{
            value: design.id,
            onChange: (id) => selectDesign(allDesigns.findIndex((d) => d.id === id)),
            className: '[&_svg]:text-ai',
            items: allDesigns.map((d) => ({
              id: d.id,
              label: (
                <>
                  {d.id === 'custom' && <IconSparkles size={12} />}
                  {d.name} <i className={`tab-dot ${designBadge(d).tone}`} />
                </>
              ),
            })),
          }}
          footer={<p className="fine">{DISCLAIMER}</p>}
        >
          <DesignBreakdown key={design.id} design={design} type={type} />
        </Modal>
      )}
      <AiKeysDialog
        open={modal === 'ai-keys'}
        modelId={aiModelId}
        apiKeys={apiKeys}
        onApiKeyChange={setApiKey}
        onClose={() => setModal(null)}
      />
      {googleSV && plot && (
        <Suspense fallback={null}>
          <GoogleStreetViewAR
            plot={plot}
            roadEdgeIndices={roadEdgeIndices}
            roadWidths={roadWidths}
            designs={allDesigns}
            selectedDesign={Math.max(0, selIndex)}
            onSelectDesign={selectDesign}
            type={type}
            envelopes={envelopes}
            showEnvelopes={show}
            onFallbackTo3D={() => {
              setGoogleSV(false);
              enterStreet();
            }}
            onClose={() => setGoogleSV(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
