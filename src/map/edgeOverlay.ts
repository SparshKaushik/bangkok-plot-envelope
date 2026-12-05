// Plot edges on the map: coloured lines by edge kind + clickable HTML labels next to each edge.
import { Marker, type GeoJSONSource, type Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';

export interface EdgeLabel {
  index: number;
  a: LngLat;
  b: LngLat;
  /** where the label goes */
  at: LngLat;
  kind: 'road' | 'private' | 'water';
  text: string;
  selected: boolean;
}

// Tuned to read on the dark basemap.
const COLORS = { road: '#fb923c', private: '#94a3b8', water: '#38bdf8' };
const SELECTED = '#f8fafc';

export class EdgeOverlay {
  private markers: Marker[] = [];
  constructor(
    private map: MLMap,
    private onSelect: (i: number) => void,
  ) {
    map.addSource('plot-edges', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'plot-edges-line',
      type: 'line',
      source: 'plot-edges',
      layout: { 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['get', 'selected'], 7, ['==', ['get', 'kind'], 'road'], 5, 3],
        'line-opacity': 0.95,
      },
    });
  }

  update(edges: EdgeLabel[]) {
    const src = this.map.getSource('plot-edges') as GeoJSONSource | undefined;
    src?.setData({
      type: 'FeatureCollection',
      features: edges.map((e) => ({
        type: 'Feature',
        properties: { kind: e.kind, color: e.selected ? SELECTED : COLORS[e.kind], selected: e.selected },
        geometry: { type: 'LineString', coordinates: [e.a, e.b] },
      })),
    });
    // reuse markers
    while (this.markers.length > edges.length) this.markers.pop()!.remove();
    edges.forEach((e, i) => {
      let m = this.markers[i];
      if (!m) {
        const el = document.createElement('button');
        el.className = 'edge-label';
        m = new Marker({ element: el, anchor: 'center' }).setLngLat(e.a).addTo(this.map);
        this.markers[i] = m;
      }
      const el = m.getElement() as HTMLButtonElement;
      // classList, not className: MapLibre's own marker classes (position: absolute) must stay.
      el.classList.remove('road', 'private', 'water');
      el.classList.add(e.kind);
      el.classList.toggle('selected', e.selected);
      el.textContent = e.text;
      el.onclick = (ev) => {
        ev.stopPropagation();
        this.onSelect(e.index);
      };
      m.setLngLat(e.at);
    });
  }

  clear() {
    this.update([]);
  }
}
