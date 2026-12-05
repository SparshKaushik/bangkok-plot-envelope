import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map as MLMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import { addOvertureBuildings, heightInfo, resolveBuildingsSource } from './buildings';
import { createPlotDraw, type PlotDraw } from './draw';
import { ThreeLayer } from './threeLayer';
import { EdgeOverlay } from './edgeOverlay';
import type { LngLat } from '../geo/local';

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

const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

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
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const drawRef = useRef<PlotDraw | null>(null);
  const threeRef = useRef<ThreeLayer | null>(null);
  const edgesRef = useRef<EdgeOverlay | null>(null);
  const drawingRef = useRef(false);
  const aerialRef = useRef<SavedCamera | null>(null);
  const cb = useRef(props);
  cb.current = props;

  useImperativeHandle(ref, () => ({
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
  }));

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
        style: STYLE_URL,
        center: props.initialCenter,
        zoom: props.initialZoom,
        pitch: 55,
        bearing: -20,
        maxPitch: 85,
        // Turn around the point under the pointer, bearing following the horizontal drag (the default
        // 'circular' turn around the centre flips direction below the centre), and never snap to north.
        dragRotate: { around: 'pointer' },
        bearingSnap: 0,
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
    map.on('style.load', () => {
      styleLoaded = true;
      setNetError(null);
      // Hide the basemap's flat OSM buildings; Overture replaces them.
      if (map.getLayer('building')) map.setLayoutProperty('building', 'visibility', 'none');
      // Basemap fonts have no Thai glyphs (labels render as boxes), so show English names only (name:latin falls back to Thai on some Bangkok sois).
      for (const l of map.getStyle().layers) {
        if (l.type === 'symbol' && map.getLayoutProperty(l.id, 'text-field') != null) {
          map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], '']);
        }
      }
      const firstSymbol = map.getStyle().layers.find((l: { type: string }) => l.type === 'symbol')?.id;
      addOvertureBuildings(map, buildingsSource, firstSymbol);
      const three = new ThreeLayer();
      threeRef.current = three;
      map.addLayer(three, firstSymbol);
      edgesRef.current = new EdgeOverlay(map, (i) => cb.current.onEdgeSelect?.(i));
      drawRef.current = createPlotDraw(
        map,
        (ring) => cb.current.onPlotChange(ring),
        (d) => {
          drawingRef.current = d;
          if (d) hover.remove();
          cb.current.onDrawingChange(d);
        },
      );
      // Hover a context building to see where its height comes from.
      const hover = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'bldg-pop', offset: 12, maxWidth: '260px' });
      let hoverId: unknown = null;
      for (const layer of ['bldg-measured', 'bldg-estimated']) {
        map.on('mousemove', layer, (e) => {
          if (drawingRef.current || map.isMoving()) return;
          const f = e.features?.[0];
          if (!f) return;
          if (f.properties.id !== hoverId) {
            hoverId = f.properties.id;
            const h = heightInfo(f.properties);
            const name = f.properties['@name'] ? `<b>${escapeHtml(String(f.properties['@name']))}</b><br>` : '';
            hover.setHTML(
              `${name}<span class="hp-h">${h.estimated ? '≈ ' : ''}${h.height.toFixed(0)} m</span> ` +
                `<span class="hp-tag ${h.estimated ? 'est' : 'map'}">${h.estimated ? 'estimated' : 'mapped'}</span>` +
                `<div class="hp-b">${escapeHtml(h.basis)} · ${h.estimated ? 'footprint' : 'data'}: ${escapeHtml(h.source)}</div>`,
            );
          }
          hover.setLngLat(e.lngLat).addTo(map);
        });
        map.on('mouseleave', layer, () => {
          hoverId = null;
          hover.remove();
        });
      }
      map.on('movestart', () => hover.remove());
      cb.current.onReady?.();
    });

    return () => {
      drawRef.current?.destroy();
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
