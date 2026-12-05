// Static site data (baked at build time) + OSM roads read from the basemap tiles already loaded.
import type { Map as MLMap } from 'maplibre-gl';
import type { LngLat, LocalFrame, XY } from '../geo/local';
import { sanitiseBmaWidth, type RoadLine } from '../engine/roads';
import { ringToLineDistance, ringToPointDistance } from '../engine/geom';

const base = import.meta.env.BASE_URL;
const getJson = <T>(p: string): Promise<T> =>
  fetch(`${base}${p}`).then((r) => {
    if (!r.ok) throw new Error(`${p}: ${r.status}`);
    return r.json() as Promise<T>;
  });

interface BmaRoad {
  id: string;
  name: string;
  w: number | null;
  sw: number | null;
  lanes: number | null;
  c: LngLat[];
}
let roadIndex: Promise<{ cell: number; cells: string[] }> | null = null;
const cellCache = new Map<string, Promise<BmaRoad[]>>();

export async function loadBmaRoads(center: LngLat, radiusDeg = 0.004): Promise<BmaRoad[]> {
  roadIndex ??= getJson('data/roads/index.json');
  const idx = await roadIndex;
  const have = new Set(idx.cells);
  const keys = new Set<string>();
  for (const dx of [-radiusDeg, 0, radiusDeg])
    for (const dy of [-radiusDeg, 0, radiusDeg])
      keys.add(`${Math.floor((center[0] + dx) / idx.cell)}_${Math.floor((center[1] + dy) / idx.cell)}`);
  const lists = await Promise.all(
    [...keys]
      .filter((k) => have.has(k))
      .map((k) => {
        if (!cellCache.has(k)) cellCache.set(k, getJson<BmaRoad[]>(`data/roads/${k}.json`));
        return cellCache.get(k)!;
      }),
  );
  const seen = new Set<string>();
  const out: BmaRoad[] = [];
  for (const l of lists)
    for (const r of l)
      if (!seen.has(r.id + r.c[0].join())) {
        seen.add(r.id + r.c[0].join());
        out.push(r);
      }
  return out;
}

export interface Stations {
  stations: { name: string; nameTh: string; network: string; pt: LngLat }[];
  platforms: { station: string; c: LngLat[] }[];
}
let stationsP: Promise<Stations> | null = null;
export const loadStations = () => (stationsP ??= getJson<Stations>('data/stations.json'));

export interface WideningFC {
  features: { properties: { code: string; name: string; w: number }; geometry: { coordinates: LngLat[] } }[];
}
let wideningP: Promise<WideningFC> | null = null;
export const loadWidening = () => (wideningP ??= getJson<WideningFC>('data/widening-lines.geojson'));

/** True if any segment of the polyline passes through the square [-r, r]². */
function nearOrigin(c: XY[], r: number): boolean {
  for (let i = 0; i < c.length; i++) {
    const a = c[i];
    const b = c[i + 1] ?? a;
    if (Math.max(a[0], b[0]) < -r || Math.min(a[0], b[0]) > r || Math.max(a[1], b[1]) < -r || Math.min(a[1], b[1]) > r) continue;
    return true;
  }
  return false;
}

const VEHICULAR = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'minor',
  'service',
  'residential',
  'unclassified',
  'track',
  'busway',
]);

export type RoadLineLL = Omit<RoadLine, 'coords'> & { ll: LngLat[] };

export function projectRoads(frame: LocalFrame, roads: RoadLineLL[], radiusM = 200): RoadLine[] {
  const out: RoadLine[] = [];
  for (const r of roads) {
    const coords = r.ll.map(frame.toXY);
    if (!nearOrigin(coords, radiusM)) continue;
    const { ll: _ll, ...rest } = r;
    void _ll;
    out.push({ ...rest, coords });
  }
  return out;
}

/** Road candidates near a point (lng/lat): BMA register + OSM lines from the basemap tiles. */
export function roadCandidates(frame: LocalFrame, bma: BmaRoad[], map: MLMap | null, radiusM = 400): RoadLineLL[] {
  const near = (c: XY[]) => nearOrigin(c, radiusM);
  const out: RoadLineLL[] = [];
  for (const r of bma) {
    const coords = r.c.map(frame.toXY);
    if (!near(coords)) continue;
    const { width, suspect } = sanitiseBmaWidth(r.w, r.sw);
    out.push({ id: `bma:${r.id}`, name: r.name, source: 'bma', width, suspect, ll: r.c });
  }
  if (map && map.getSource('openmaptiles')) {
    for (const layer of ['transportation', 'transportation_name']) {
      let feats: ReturnType<MLMap['querySourceFeatures']> = [];
      try {
        feats = map.querySourceFeatures('openmaptiles', { sourceLayer: layer });
      } catch {
        feats = [];
      }
      feats.forEach((f, k) => {
        const p = f.properties as Record<string, string | number | undefined>;
        const cls = String(p.class ?? '');
        if (!VEHICULAR.has(cls) || p.brunnel === 'tunnel') return;
        const g = f.geometry;
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        for (const l of lines) {
          const ll = l as LngLat[];
          if (ll.length < 2 || !near(ll.map(frame.toXY))) continue;
          const name = String(p['name:en'] ?? p.name_en ?? p['name:latin'] ?? p.name ?? '');
          out.push({ id: `osm:${layer}:${f.id ?? k}`, name, source: 'osm', cls: cls === 'busway' ? 'minor' : cls, ll });
        }
      });
    }
  }
  return out;
}

export interface StationHit {
  name: string;
  distance: number; // m from plot boundary
  basis: 'platform' | 'station point';
}

export function nearestStation(frame: LocalFrame, ringXY: XY[], st: Stations): StationHit | null {
  let best: StationHit | null = null;
  const R = 3000; // ignore features > 3 km away
  for (const p of st.platforms) {
    const c = p.c.map(frame.toXY);
    if (!c.some(([x, y]) => Math.abs(x) < R && Math.abs(y) < R)) continue;
    const closed = c.length > 3 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1];
    const d = ringToLineDistance(ringXY, closed ? c.slice(0, -1) : c, closed);
    if (!best || d < best.distance) best = { name: p.station, distance: d, basis: 'platform' };
  }
  for (const s of st.stations) {
    const pt = frame.toXY(s.pt);
    if (Math.abs(pt[0]) > R || Math.abs(pt[1]) > R) continue;
    const d = ringToPointDistance(ringXY, pt);
    // Only use the station point where no platform polygon is mapped near it (it understates by up to ~100 m).
    if (!best || d < best.distance - 150) best = { name: s.name, distance: d, basis: 'station point' };
  }
  return best;
}

export function wideningHits(frame: LocalFrame, ringXY: XY[], fc: WideningFC) {
  const hits: { name: string; width: number }[] = [];
  for (const f of fc.features) {
    const c = f.geometry.coordinates.map(frame.toXY);
    if (!c.some(([x, y]) => Math.abs(x) < 1500 && Math.abs(y) < 1500)) continue;
    if (ringToLineDistance(ringXY, c, false) < Math.max(1, (f.properties.w ?? 0) / 2))
      hits.push({ name: f.properties.name, width: f.properties.w });
  }
  return hits;
}
