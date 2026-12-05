// Plot edges on the map: coloured lines by edge kind + clickable HTML labels at midpoints.
import { Marker, type GeoJSONSource, type Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';

export interface EdgeLabel {
  index: number;
  a: LngLat;
  b: LngLat;
  kind: 'road' | 'private' | 'water';
  text: string;
  selected: boolean;
}

const COLORS = { road: '#e8590c', private: '#868e96', water: '#1c7ed6' };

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
        'line-opacity': 0.9,
      },
    });
  }

  update(edges: EdgeLabel[]) {
    const src = this.map.getSource('plot-edges') as GeoJSONSource | undefined;
    src?.setData({
      type: 'FeatureCollection',
      features: edges.map((e) => ({
        type: 'Feature',
        properties: { kind: e.kind, color: COLORS[e.kind], selected: e.selected },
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
      el.className = `edge-label ${e.kind}${e.selected ? ' selected' : ''}`;
      el.textContent = e.text;
      el.onclick = (ev) => {
        ev.stopPropagation();
        this.onSelect(e.index);
      };
      m.setLngLat([(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]);
    });
  }

  clear() {
    this.update([]);
  }
}
