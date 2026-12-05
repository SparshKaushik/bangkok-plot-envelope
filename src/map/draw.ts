// Plot drawing and editing with terra-draw. Exactly one plot polygon at a time.
import {
  TerraDraw,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
  TerraDrawRenderMode,
  ValidateNotSelfIntersecting,
  type GeoJSONStoreFeatures,
} from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import type { Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';
import { openRing } from '../geo/local';

const PLOT = '#38bdf8';
/** Vertex handles: pale centres with the plot colour as a ring, so they read on the dark basemap. */
const HANDLE = '#e0f2fe';
const HANDLE_RING = '#0b1220';

export interface PlotDraw {
  startDrawing(): void;
  /** Leave drawing mode, restoring the plot that was there before (if any). */
  cancelDrawing(): void;
  setPlot(ring: LngLat[]): void;
  clear(): void;
  destroy(): void;
}

export function createPlotDraw(map: MLMap, onChange: (ring: LngLat[] | null) => void, onModeChange?: (drawing: boolean) => void): PlotDraw {
  const validation = (f: GeoJSONStoreFeatures) => ValidateNotSelfIntersecting(f);
  const draw = new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map }),
    modes: [
      new TerraDrawPolygonMode({
        validation,
        pointerDistance: 30,
        styles: {
          fillColor: PLOT,
          fillOpacity: 0.14,
          outlineColor: PLOT,
          outlineWidth: 2.5,
          closingPointColor: HANDLE,
          closingPointOutlineColor: PLOT,
          closingPointWidth: 6,
          closingPointOutlineWidth: 2,
        },
      }),
      new TerraDrawSelectMode({
        allowManualDeselection: false,
        flags: {
          polygon: {
            feature: {
              draggable: true,
              validation,
              coordinates: { draggable: true, midpoints: true, deletable: true },
            },
          },
        },
        styles: {
          selectedPolygonColor: PLOT,
          selectedPolygonFillOpacity: 0.12,
          selectedPolygonOutlineColor: PLOT,
          selectedPolygonOutlineWidth: 2.5,
          selectionPointColor: HANDLE,
          selectionPointOutlineColor: PLOT,
          selectionPointWidth: 6,
          selectionPointOutlineWidth: 2,
          midPointColor: PLOT,
          midPointOutlineColor: HANDLE_RING,
          midPointWidth: 4,
          midPointOutlineWidth: 1,
        },
      }),
      new TerraDrawRenderMode({ modeName: 'static', styles: {} }),
    ],
  });
  draw.start();
  draw.setMode('static');

  const currentPlot = () => draw.getSnapshot().find((f) => f.geometry.type === 'Polygon' && !f.properties?.currentlyDrawing);

  const emit = () => {
    const f = currentPlot();
    if (!f) return onChange(null);
    const ring = openRing((f.geometry as GeoJSON.Polygon).coordinates[0] as LngLat[]);
    onChange(ring.length >= 3 ? ring : null);
  };

  let rafPending = false;
  draw.on('change', () => {
    if (draw.getMode() !== 'select' || rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      emit();
    });
  });

  draw.on('finish', (id, ctx) => {
    if (ctx.mode === 'polygon' && ctx.action === 'draw') {
      // keep only the new polygon
      const others = draw
        .getSnapshot()
        .filter((f) => f.id !== id)
        .map((f) => f.id!);
      if (others.length) draw.removeFeatures(others);
      draw.setMode('select');
      draw.selectFeature(id);
      onModeChange?.(false);
      emit();
    }
  });

  let before: LngLat[] | null = null;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && draw.getMode() === 'polygon') api.cancelDrawing();
  };
  window.addEventListener('keydown', onKey);

  const api: PlotDraw = {
    startDrawing() {
      const f = currentPlot();
      before = f ? openRing((f.geometry as GeoJSON.Polygon).coordinates[0] as LngLat[]) : null;
      draw.clear();
      draw.setMode('polygon');
      onModeChange?.(true);
      onChange(null);
    },
    cancelDrawing() {
      if (draw.getMode() !== 'polygon') return;
      if (before && before.length >= 3) api.setPlot(before);
      else api.clear();
      before = null;
    },
    setPlot(ring) {
      draw.clear();
      // terra-draw rejects coordinates with > 9 decimals; 7 dp is ~1 cm.
      const r7 = ring.map(([x, y]) => [Math.round(x * 1e7) / 1e7, Math.round(y * 1e7) / 1e7] as LngLat);
      const closed = [...r7, r7[0]];
      const [res] = draw.addFeatures([
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [closed] }, properties: { mode: 'polygon' } },
      ]);
      draw.setMode('select');
      if (res?.valid && res.id != null) draw.selectFeature(res.id);
      onModeChange?.(false);
      emit();
    },
    clear() {
      draw.clear();
      draw.setMode('static');
      onModeChange?.(false);
      onChange(null);
    },
    destroy() {
      window.removeEventListener('keydown', onKey);
      draw.stop();
    },
  };
  return api;
}
