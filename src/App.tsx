import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapView, type MapHandle } from './map/MapView';
import { buildPlot, type PlotGeom } from './geo/plot';
import type { LngLat } from './geo/local';
import { EXAMPLE_SITES, loadZones, lookupPlotZone, type ZoneLookup } from './data/zones';
import { disposeGroup, outline } from './map/meshes';
import { ZoneCard } from './ui/ZoneCard';
import { EdgesCard, type EdgeRow } from './ui/EdgesCard';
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
import { analyseSite } from './engine/analysis';
import { buildEnvelope, type Envelope } from './engine/envelope';
import { envelopeObject } from './map/envelopeMesh';
import { EnvelopeCard } from './ui/EnvelopeCard';
import { DesignsCard } from './ui/DesignsCard';
import { generateDesigns, type Design } from './engine/designs';
import { designObject } from './map/designMesh';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type Toggles } from './engine/types';
import { readUrlState, writeUrlState } from './urlState';
import { useMedia } from './ui/useMedia';
import { MapLegend } from './ui/MapLegend';

const INITIAL = readUrlState();

const TYPES: { id: BuildingType; label: string; th: string }[] = [
  { id: 'condo', label: 'Condominium', th: 'อาคารอยู่อาศัยรวม' },
  { id: 'hotel', label: 'Hotel', th: 'โรงแรม' },
  { id: 'office', label: 'Office', th: 'อาคารสำนักงาน' },
];

export const ENV_STYLE = {
  B: { color: 0x12b886, opacity: 0.22, edgeColor: 0x0b7a5a },
  C: { color: 0x7048e8, opacity: 0.16, edgeColor: 0x5235b8 },
};

/** Plots above this (m²) get a "very large plot" note. */
const LARGE_PLOT = 50_000;
/** Farthest plot vertex from the local origin (m), to widen road searches for big plots. */
const plotReach = (p: PlotGeom) => Math.max(...p.xy.map(([x, y]) => Math.hypot(x, y)));

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

export function App() {
  const mapRef = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [ring, setRing] = useState<LngLat[] | null>(null);
  const [zones, setZones] = useState<Awaited<ReturnType<typeof loadZones>> | null>(null);
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [type, setType] = useState<BuildingType>(INITIAL.t ?? 'condo');
  const [toggles, setToggles] = useState<Toggles>({ ...DEFAULT_TOGGLES, ...(INITIAL.g ?? {}) });
  const [overrides, setOverrides] = useState<Record<number, Partial<EdgeSpec>>>(INITIAL.o ?? {});
  const pendingOverrides = useRef<Record<number, Partial<EdgeSpec>> | null>(INITIAL.o ?? null);
  const [selectedEdge, setSelectedEdge] = useState<number | null>(null);
  const [roadLL, setRoadLL] = useState<RoadLineLL[]>([]);
  const [stations, setStations] = useState<Stations | null>(null);
  const [widening, setWidening] = useState<WideningFC | null>(null);
  const [tab, setTab] = useState<'rules' | 'assume'>('rules');
  const [show, setShow] = useState<{ B: boolean; C: boolean }>({ B: true, C: true });
  const [selDesign, setSelDesign] = useState(INITIAL.d ?? 0);
  const [showMassing, setShowMassing] = useState(true);
  const narrow = useMedia('(max-width: 1179px)');
  const [view, setView] = useState<'setup' | 'results'>('setup');
  const sheetRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (sheetRef.current) sheetRef.current.scrollTop = 0;
  }, [view]);

  useEffect(() => {
    loadZones().then(setZones, (e) => setZonesError(String(e)));
    loadStations().then(setStations, () => setStations(null));
    loadWidening().then(setWidening, () => setWidening(null));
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
      if (e.sourceId === 'openmaptiles' && (e.tile || e.isSourceLoaded)) bump();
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
      setRoadsPending(!!map && !map.isSourceLoaded('openmaptiles'));
      setRoadLL((prev) => {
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

  // Designs are heavier (tens of clipper ops per floor count): envelopes update every frame while
  // dragging, designs follow ~90 ms after the plot settles.
  const [designs, setDesigns] = useState<Design[]>([]);
  useEffect(() => {
    if (!analysis || !siteInput || !envelopes) {
      setDesigns([]);
      return;
    }
    const t = setTimeout(() => {
      const t0 = performance.now();
      setDesigns(generateDesigns(siteInput, analysis, envelopes.B, envelopes.C));
      if (import.meta.env.DEV) console.debug(`designs ${(performance.now() - t0).toFixed(1)} ms`);
    }, 90);
    return () => clearTimeout(t);
  }, [analysis, siteInput, envelopes]);
  const design = designs[selDesign] ?? null;

  // Edge overlay on the map.
  useEffect(() => {
    const ov = mapRef.current?.edges();
    if (!ov || !ready) return;
    if (!plot || drawing) return ov.clear();
    ov.update(
      plot.edges.map((e, i) => {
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
          // label 5 m outside the edge midpoint, clear of the massing
          at: plot.frame.toLngLat([(e.a[0] + e.b[0]) / 2 + 5 * e.normal[0], (e.a[1] + e.b[1]) / 2 + 5 * e.normal[1]]),
          kind: s.kind,
          text,
          selected: selectedEdge === i,
        };
      }),
    );
  }, [plot, rows, selectedEdge, ready, drawing]);

  // 3D scene: plot outline + envelopes.
  useEffect(() => {
    const three = mapRef.current?.three();
    if (!three || !ready) return;
    const group = new THREE.Group();
    if (plot) {
      three.setOrigin(plot.frame.origin);
      group.add(outline(plot.xy, 0.3, 0x1f6feb));
      if (envelopes && !drawing) {
        if (showMassing && design?.floors.length) group.add(designObject(design, type));
        const massing = showMassing && !!design?.floors.length;
        const fade = (st: typeof ENV_STYLE.B, k: 'B' | 'C') => (massing ? { ...st, opacity: design!.regime === k ? 0.1 : 0.05 } : st);
        if (show.B && envelopes.B.available) group.add(envelopeObject(envelopes.B, fade(ENV_STYLE.B, 'B')));
        if (show.C && envelopes.C.available) group.add(envelopeObject(envelopes.C, fade(ENV_STYLE.C, 'C')));
      }
    }
    three.root.add(group);
    three.repaint();
    return () => {
      three.root.remove(group);
      disposeGroup(group);
      three.repaint();
    };
  }, [plot, ready, envelopes, show, drawing, design, showMassing, type]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as Record<string, unknown>;
    w.__setPlot = (r: LngLat[]) => mapRef.current?.setPlot(r);
    w.__map = () => mapRef.current?.getMap();
  }, []);
  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__debug = { roadLL, auto, analysis, plot, siteInput };

  const onPlotChange = useCallback((r: LngLat[] | null) => setRing(r), []);

  const loadPlot = useCallback((r: LngLat[]) => {
    mapRef.current?.setPlot(r);
    mapRef.current?.fitPlot(r);
  }, []);

  // Restore a shared link once the map is ready.
  useEffect(() => {
    if (ready && INITIAL.p) loadPlot(INITIAL.p);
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

  const jumpTo = (id: string) => {
    const s = EXAMPLE_SITES.find((x) => x.id === id)!;
    setOverrides({});
    if (s.plot) loadPlot(s.plot);
    else {
      mapRef.current?.clearPlot();
      mapRef.current?.flyTo(s.center, s.zoom);
    }
  };

  const stationText = station
    ? `${station.name} ${fmt(station.distance)} m (${station.basis})`
    : stations
      ? 'none within 3 km'
      : 'loading…';

  const hasResults = !!(analysis && envelopes);
  const header = (
    <header className="panel-head">
      <div className="brand">
        <span className="brand-mark" />
        <div>
          <h1>Plot Envelope</h1>
          <p>Bangkok · 2013 Comprehensive Plan · zone ย.7</p>
        </div>
      </div>
    </header>
  );
  const setupPane = (
    <>
      <section className="card">
        <div className="card-title">
          <span className="step">1</span> Site
        </div>
        {!plot && !drawing && (
          <>
            <p className="muted">Draw your plot boundary on the map: click each corner, then click the first point to close it.</p>
            <div className="examples">
              <span>Or open an example:</span>
              {EXAMPLE_SITES.map((x) => (
                <button key={x.id} className="btn small" disabled={!ready} onClick={() => jumpTo(x.id)}>
                  {x.short}
                </button>
              ))}
            </div>
          </>
        )}
        {drawing && <p className="hint">Click to add corners · click the first point to finish · Esc to cancel</p>}
        {plot && (
          <div className="kpis">
            <div className="kpi">
              <span className="kpi-v">{fmt(plot.area)} m²</span>
              <span className="kpi-l">site area · {fmt(plot.area / 1600, 2)} rai</span>
            </div>
            <div className="kpi">
              <span className="kpi-v">{fmt(plot.perimeter)} m</span>
              <span className="kpi-l">perimeter · {plot.edges.length} edges</span>
            </div>
          </div>
        )}
        {plot && plot.area > LARGE_PLOT && (
          <div className="warn">
            This is a very large plot ({fmt(plot.area / 10000, 1)} ha). The tool treats it as one plot with one building; land this size
            usually includes public roads and needs a subdivision or master plan.
          </div>
        )}
        <div className="row">
          {drawing ? (
            <button className="btn" onClick={() => mapRef.current?.cancelDrawing()}>
              Cancel drawing
            </button>
          ) : (
            <button className="btn primary" disabled={!ready} onClick={() => mapRef.current?.startDrawing()}>
              {plot ? 'Redraw plot' : 'Draw plot'}
            </button>
          )}
          {plot && !drawing && (
            <>
              <button className="btn" onClick={() => mapRef.current?.clearPlot()}>
                Clear
              </button>
              <button
                className="btn icon"
                title="Zoom to plot"
                aria-label="Zoom to plot"
                onClick={() => mapRef.current?.fitPlot(plot.ringLngLat)}
              >
                ⤢
              </button>
              <button className="btn" onClick={copyLink}>
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </>
          )}
        </div>
        {plot && <p className="muted small">Drag corners to edit · drag a midpoint to add a corner · right-click a corner to delete it.</p>}
      </section>

      <section className="card">
        <div className="card-title">
          <span className="step">2</span> Zone & location
        </div>
        {zonesError && <p className="error">Could not load zoning data ({zonesError}).</p>}
        {!plot && <p className="muted">The zone is looked up from the BMA land-use map once a plot is drawn.</p>}
        {plot && !zones && !zonesError && <p className="muted">Loading zoning map…</p>}
        {plot && zone && <ZoneCard zone={zone} onJump={jumpTo} />}
        {plot && zone?.supported && (
          <div className="facts">
            <div>
              <span>Nearest station</span>
              <b>{station ? `${station.name} · ${fmt(station.distance)} m` : stations ? 'none within 3 km' : '…'}</b>
            </div>
            {wHits.length > 0 && (
              <div className="warn">
                A planned road-widening line ({wHits.map((h) => `${h.name}, ${h.width} m`).join('; ')}) touches this plot. Land inside it
                may be taken; set the effective road width on the edge if needed.
              </div>
            )}
          </div>
        )}
      </section>

      {plot && zone?.supported && (
        <section className="card">
          <div className="card-title">
            <span className="step">3</span> Plot edges & roads
          </div>
          <p className="muted small">
            {roadsPending ? <span className="pending">Detecting roads from map tiles… </span> : null}
            Roads are detected from the BMA road register and OSM. Click an edge to correct it.
          </p>
          <EdgesCard
            edges={plot.edges}
            rows={rows}
            selected={selectedEdge}
            onSelect={setSelectedEdge}
            onChange={(i, p) => setOverrides((o) => ({ ...o, [i]: { ...o[i], ...p } }))}
            onReset={(i) =>
              setOverrides((o) => {
                const n = { ...o };
                delete n[i];
                return n;
              })
            }
          />
        </section>
      )}

      <section className="card">
        <div className="card-title">
          <span className="step">{plot && zone?.supported ? 4 : 3}</span> Building type
        </div>
        <div className="seg">
          {TYPES.map((t) => (
            <button key={t.id} className={type === t.id ? 'on' : ''} onClick={() => setType(t.id)}>
              <span>{t.label}</span>
              <small lang="th">{t.th}</small>
            </button>
          ))}
        </div>
      </section>

      {narrow && hasResults && (
        <div className="card">
          <button className="btn primary wide" onClick={() => setView('results')}>
            See envelope & designs →
          </button>
        </div>
      )}
      <footer className="panel-foot">
        <p className="muted small">
          Not legal advice. Zone from BMA GIS; confirm with an official zone certificate (หนังสือรับรองการใช้ประโยชน์ที่ดิน). FAR/OSR from
          the 2013 statute.
        </p>
      </footer>
    </>
  );
  const resultsPane = hasResults ? (
    <>
      <section className="card">
        <div className="card-title">
          <span className="step">A</span> Allowed envelope
        </div>
        <EnvelopeCard envelopes={envelopes} analysis={analysis} show={show} onShow={setShow} />
      </section>
      <section className="card">
        <div className="card-title row-between">
          <span>
            <span className="step">B</span> Concept designs
          </span>
          <label className="check inline">
            <input type="checkbox" checked={showMassing} onChange={(e) => setShowMassing(e.target.checked)} /> show in 3D
          </label>
        </div>
        <DesignsCard designs={designs} type={type} selected={Math.min(selDesign, designs.length - 1)} onSelect={setSelDesign} />
      </section>
      <section className="card">
        <div className="tabs">
          <button className={tab === 'rules' ? 'on' : ''} onClick={() => setTab('rules')}>
            Rules that apply
          </button>
          <button className={tab === 'assume' ? 'on' : ''} onClick={() => setTab('assume')}>
            Assumptions
          </button>
        </div>
        {tab === 'rules' ? (
          <RulesCard rules={analysis.rules} />
        ) : (
          <AssumptionsCard t={toggles} onChange={(p) => setToggles((t) => ({ ...t, ...p }))} stationText={stationText} />
        )}
      </section>
    </>
  ) : null;

  return (
    <div className={`app${narrow ? ' narrow' : ''}`}>
      <MapView
        ref={mapRef}
        initialCenter={EXAMPLE_SITES[0].center}
        initialZoom={16.3}
        onPlotChange={onPlotChange}
        onDrawingChange={setDrawing}
        onReady={() => setReady(true)}
        onEdgeSelect={(i) => setSelectedEdge(i)}
      />

      <MapLegend show={show} envelopes={envelopes} massing={showMassing && designs.length > 0} type={type} hasPlot={!!plot} />

      {narrow ? (
        <aside className="panel sheet" ref={sheetRef}>
          <div className="sheet-head">
            {header}
            <div className="tabs view-tabs">
              <button className={view === 'setup' ? 'on' : ''} onClick={() => setView('setup')}>
                Site & inputs
              </button>
              <button className={view === 'results' ? 'on' : ''} disabled={!hasResults} onClick={() => setView('results')}>
                Envelope & designs
              </button>
            </div>
          </div>
          {view === 'results' && resultsPane ? resultsPane : setupPane}
        </aside>
      ) : (
        <>
          <aside className="panel">
            {header}
            {setupPane}
          </aside>
          {resultsPane && <aside className="panel right">{resultsPane}</aside>}
        </>
      )}
    </div>
  );
}
