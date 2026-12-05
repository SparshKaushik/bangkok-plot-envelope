import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapView, type MapHandle } from './map/MapView';
import { buildPlot, type PlotGeom } from './geo/plot';
import type { LngLat } from './geo/local';
import { EXAMPLE_SITES, loadZones, lookupPlotZone, ZONES_2013, type ZoneLookup } from './data/zones';
import { disposeGroup, outline, prismGeometry } from './map/meshes';
import { ZoneCard } from './ui/ZoneCard';

export type BuildingType = 'condo' | 'hotel' | 'office';
const TYPES: { id: BuildingType; label: string; th: string }[] = [
  { id: 'condo', label: 'Condominium', th: 'อาคารอยู่อาศัยรวม' },
  { id: 'hotel', label: 'Hotel', th: 'โรงแรม' },
  { id: 'office', label: 'Office', th: 'อาคารสำนักงาน' },
];

const SPIKE = new URLSearchParams(location.search).has('spike');

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

export function App() {
  const mapRef = useRef<MapHandle>(null);
  const [ready, setReady] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [ring, setRing] = useState<LngLat[] | null>(null);
  const [zones, setZones] = useState<Awaited<ReturnType<typeof loadZones>> | null>(null);
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [type, setType] = useState<BuildingType>('condo');

  useEffect(() => {
    loadZones().then(setZones, (e) => setZonesError(String(e)));
  }, []);

  const plot: PlotGeom | null = useMemo(() => (ring && ring.length >= 3 ? buildPlot(ring) : null), [ring]);
  const zone: ZoneLookup | null = useMemo(
    () => (plot && zones ? lookupPlotZone(zones, plot.ref, plot.ringLngLat) : null),
    [plot, zones],
  );

  // 3D scene for the plot (block 1: plot outline + optional spike prism to test depth sharing).
  useEffect(() => {
    const three = mapRef.current?.three();
    if (!three || !ready) return;
    const group = new THREE.Group();
    if (plot) {
      three.setOrigin(plot.frame.origin);
      group.add(outline(plot.xy, 0.3, 0x1f6feb));
      if (SPIKE) {
        const mesh = new THREE.Mesh(
          prismGeometry(plot.xy, 0, 60),
          new THREE.MeshLambertMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
        );
        group.add(mesh);
      }
    }
    three.root.add(group);
    three.repaint();
    return () => {
      three.root.remove(group);
      disposeGroup(group);
      three.repaint();
    };
  }, [plot, ready]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as Record<string, unknown>;
    w.__setPlot = (r: LngLat[]) => mapRef.current?.setPlot(r);
    w.__map = () => mapRef.current?.getMap();
  }, []);

  const onPlotChange = useCallback((r: LngLat[] | null) => setRing(r), []);

  const jumpTo = (id: string) => {
    const s = EXAMPLE_SITES.find((x) => x.id === id)!;
    mapRef.current?.clearPlot();
    mapRef.current?.flyTo(s.center, s.zoom);
  };

  return (
    <div className="app">
      <MapView
        ref={mapRef}
        initialCenter={EXAMPLE_SITES[0].center}
        initialZoom={16.3}
        onPlotChange={onPlotChange}
        onDrawingChange={setDrawing}
        onReady={() => setReady(true)}
      />

      <aside className="panel">
        <header className="panel-head">
          <div className="brand">
            <span className="brand-mark" />
            <div>
              <h1>Plot Envelope</h1>
              <p>Bangkok · 2013 Comprehensive Plan · zone ย.7</p>
            </div>
          </div>
        </header>

        <section className="card">
          <div className="card-title">
            <span className="step">1</span> Site
          </div>
          {!plot && !drawing && (
            <p className="muted">Draw your plot boundary on the map. Click each corner, then click the first point to close it.</p>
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
          <div className="row">
            <button className="btn primary" disabled={!ready} onClick={() => mapRef.current?.startDrawing()}>
              {plot ? 'Redraw plot' : 'Draw plot'}
            </button>
            {plot && (
              <button className="btn" onClick={() => mapRef.current?.clearPlot()}>
                Clear
              </button>
            )}
          </div>
          {plot && <p className="muted small">Drag corners to edit · drag a midpoint to add a corner · right-click a corner to delete it.</p>}
        </section>

        <section className="card">
          <div className="card-title">
            <span className="step">2</span> Zone
          </div>
          {zonesError && <p className="error">Could not load zoning data ({zonesError}).</p>}
          {!plot && <p className="muted">The zone is looked up from the BMA land-use map once a plot is drawn.</p>}
          {plot && !zones && !zonesError && <p className="muted">Loading zoning map…</p>}
          {plot && zone && <ZoneCard zone={zone} onJump={jumpTo} />}
        </section>

        <section className="card">
          <div className="card-title">
            <span className="step">3</span> Building type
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

        <footer className="panel-foot">
          <div className="legend">
            <span className="sw measured" /> Height mapped (OSM)
            <span className="sw estimated" /> Height estimated
          </div>
          <p className="muted small">
            Not legal advice. Zone from BMA GIS; confirm with an official zone certificate. {ZONES_2013['ย.7'].nameEn} FAR/OSR from
            the 2013 statute.
          </p>
        </footer>
      </aside>
    </div>
  );
}
