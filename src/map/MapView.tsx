import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map as MLMap } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import 'maplibre-gl/dist/maplibre-gl.css';
import { addOvertureBuildings } from './buildings';
import { createPlotDraw, type PlotDraw } from './draw';
import { ThreeLayer } from './threeLayer';
import { EdgeOverlay } from './edgeOverlay';
import type { LngLat } from '../geo/local';

maplibregl.setWorkerUrl(workerUrl);
const protocol = new Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

export interface MapHandle {
  startDrawing(): void;
  setPlot(ring: LngLat[]): void;
  clearPlot(): void;
  flyTo(center: LngLat, zoom?: number): void;
  fitPlot(ring: LngLat[]): void;
  getMap(): MLMap | null;
  three(): ThreeLayer | null;
  edges(): EdgeOverlay | null;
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
  const cb = useRef(props);
  cb.current = props;

  useImperativeHandle(ref, () => ({
    startDrawing: () => drawRef.current?.startDrawing(),
    setPlot: (ring) => drawRef.current?.setPlot(ring),
    clearPlot: () => drawRef.current?.clear(),
    flyTo: (center, zoom) => mapRef.current?.flyTo({ center, zoom: zoom ?? mapRef.current.getZoom(), pitch: 55, duration: 1600 }),
    fitPlot: (ring) => {
      const map = mapRef.current;
      if (!map) return;
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      const wide = map.getContainer().clientWidth > 1100;
      map.fitBounds(
        [
          [Math.min(...xs), Math.min(...ys)],
          [Math.max(...xs), Math.max(...ys)],
        ],
        { padding: wide ? { left: 420, right: 440, top: 140, bottom: 140 } : 60, pitch: 58, bearing: map.getBearing(), maxZoom: 17.6, duration: 1400 },
      );
    },
    getMap: () => mapRef.current,
    three: () => threeRef.current,
    edges: () => edgesRef.current,
  }));

  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current!,
      style: STYLE_URL,
      center: props.initialCenter,
      zoom: props.initialZoom,
      pitch: 55,
      bearing: -20,
      maxPitch: 80,
      canvasContextAttributes: { antialias: true },
      attributionControl: {
        compact: false,
        customAttribution: [
          'Zoning: <a href="https://cpudgiapp.bangkok.go.th" target="_blank">BMA CPUD</a> (2013 Comprehensive Plan)',
          'Building heights partly estimated',
        ],
      },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    map.on('style.load', () => {
      // Hide the basemap's flat OSM buildings; Overture replaces them.
      if (map.getLayer('building')) map.setLayoutProperty('building', 'visibility', 'none');
      // Basemap fonts have no Thai glyphs (labels render as boxes), so show Latin names only.
      for (const l of map.getStyle().layers) {
        if (l.type === 'symbol' && map.getLayoutProperty(l.id, 'text-field') != null) {
          map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name_int'], '']);
        }
      }
      const firstSymbol = map.getStyle().layers.find((l: { type: string }) => l.type === 'symbol')?.id;
      addOvertureBuildings(map, firstSymbol);
      const three = new ThreeLayer();
      threeRef.current = three;
      map.addLayer(three, firstSymbol);
      edgesRef.current = new EdgeOverlay(map, (i) => cb.current.onEdgeSelect?.(i));
      drawRef.current = createPlotDraw(
        map,
        (ring) => cb.current.onPlotChange(ring),
        (d) => cb.current.onDrawingChange(d),
      );
      cb.current.onReady?.();
    });

    return () => {
      drawRef.current?.destroy();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={container} className="map" />;
});
