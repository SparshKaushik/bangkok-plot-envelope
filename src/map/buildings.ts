// Overture buildings (PMTiles, z14) as native fill-extrusions.
// Height chain (spec §4 / research 03 §1.4): mapped height -> floors x 3.3 m -> class default.
// Buildings with no mapped height or floors are drawn flatter (charcoal on dark, pale stone on light) and flagged "estimated" in the legend.
import {
  addProtocol,
  type ExpressionSpecification,
  type FilterSpecification,
  type Map as MLMap,
  type VectorSourceSpecification,
} from 'maplibre-gl';

export const OVERTURE_RELEASE = '2026-11-18.0';
export const OVERTURE_URL = `https://tiles.overturemaps.org/${OVERTURE_RELEASE}/buildings.pmtiles`;

export const FLOOR_HEIGHT = 3.3;

export const hasMeasured: ExpressionSpecification = ['any', ['has', 'height'], ['has', 'num_floors']];

/** Class / subtype defaults for buildings with no height data (Bangkok-tuned, see build log). */
const CLASS_DEFAULTS: [string[], number][] = [
  [['house', 'detached', 'semidetached_house', 'bungalow', 'hut', 'shed', 'garage', 'garages', 'roof', 'carport'], 7],
  [['terrace', 'shophouse'], 13],
  [['apartments', 'residential', 'dormitory'], 26],
  [['commercial', 'office', 'retail', 'hotel'], 20],
  [['industrial', 'warehouse', 'factory'], 10],
  [['school', 'university', 'college', 'hospital', 'civic', 'government', 'public'], 16],
  [['temple', 'religious', 'monastery', 'church', 'mosque'], 12],
];
const SUBTYPE_DEFAULTS: [string, number][] = [
  ['residential', 10],
  ['commercial', 16],
  ['industrial', 10],
  ['education', 14],
  ['medical', 18],
];
const UNKNOWN_DEFAULT = 8;

const estimatedHeight = [
  'match',
  ['coalesce', ['get', 'class'], ''],
  ...CLASS_DEFAULTS.flatMap(([k, v]) => [k, v]),
  ['match', ['coalesce', ['get', 'subtype'], ''], ...SUBTYPE_DEFAULTS.flatMap(([k, v]) => [k, v]), UNKNOWN_DEFAULT],
] as unknown as ExpressionSpecification;

export interface HeightInfo {
  height: number;
  estimated: boolean;
  basis: string;
  source: string;
}

/** Same chain as the style expression, for the hover tooltip. */
export function heightInfo(p: Record<string, unknown>): HeightInfo {
  let source = String(p['@geometry_source'] ?? 'unknown source');
  try {
    const srcs = JSON.parse(String(p.sources ?? '[]')) as { property?: string; dataset?: string }[];
    const h = srcs.find((s) => /height|floors/.test(s.property ?? ''));
    if (h?.dataset) source = h.dataset;
  } catch {
    /* keep geometry source */
  }
  if (p.height != null && Number.isFinite(Number(p.height)))
    return { height: Number(p.height), estimated: false, basis: 'mapped height', source };
  if (p.num_floors != null && Number.isFinite(Number(p.num_floors)))
    return { height: Number(p.num_floors) * FLOOR_HEIGHT, estimated: false, basis: `${p.num_floors} floors × ${FLOOR_HEIGHT} m`, source };
  const cls = String(p.class ?? '');
  const sub = String(p.subtype ?? '');
  const c = CLASS_DEFAULTS.find(([k]) => k.includes(cls));
  if (c) return { height: c[1], estimated: true, basis: `default for class “${cls}”`, source };
  const st = SUBTYPE_DEFAULTS.find(([k]) => k === sub);
  if (st) return { height: st[1], estimated: true, basis: `default for “${sub}” buildings`, source };
  return { height: UNKNOWN_DEFAULT, estimated: true, basis: 'no height data; generic default', source };
}

export const buildingHeight: ExpressionSpecification = [
  'case',
  ['has', 'height'],
  ['to-number', ['get', 'height']],
  ['has', 'num_floors'],
  ['*', ['to-number', ['get', 'num_floors']], FLOOR_HEIGHT],
  estimatedHeight,
];

const buildingBase: ExpressionSpecification = [
  'case',
  ['has', 'min_height'],
  ['to-number', ['get', 'min_height']],
  ['has', 'min_floor'],
  ['*', ['to-number', ['get', 'min_floor']], FLOOR_HEIGHT],
  0,
];

const ATTRIBUTION = '<a href="https://overturemaps.org" target="_blank">© Overture Maps Foundation</a>';

interface TilesManifest {
  release: string;
  z: number;
  bounds: [number, number, number, number];
  tiles: string[];
}

// The manifest is ~1 KB, so it is bundled with the app instead of fetched: the tile protocol is ready
// before the first tile request, with no extra round trip. `public/tiles/` is produced by
// `npm run extract-buildings` and is not in git, so a glob (empty when the file is missing) keeps
// fresh clones, tests and CI building; they fall back to streaming the Overture archive.
const bundledManifest = Object.values(
  import.meta.glob<TilesManifest>('../../public/tiles/buildings.json', { eager: true, import: 'default' }),
)[0] as TilesManifest | undefined;

/** Decompressed z14 tiles, most recently used last, so panning back never refetches or re-inflates a tile. */
const TILE_CACHE_MAX = 60;
const tileCache = new Map<string, Uint8Array>();

function cacheGet(key: string): Uint8Array | undefined {
  const hit = tileCache.get(key);
  if (hit) {
    tileCache.delete(key);
    tileCache.set(key, hit);
  }
  return hit;
}

function cachePut(key: string, data: Uint8Array) {
  tileCache.set(key, data);
  while (tileCache.size > TILE_CACHE_MAX) tileCache.delete(tileCache.keys().next().value!);
}

let resolved: VectorSourceSpecification | null = null;

/**
 * The self-hosted ย.7-area extract (scripts/extract-buildings.mjs: one gzip file per z14 tile) when it
 * is deployed with the site, otherwise the Overture release archive (which Overture keeps ~60 days).
 * Synchronous: registers the `bkk-bldg` protocol on first call.
 */
export function resolveBuildingsSource(): VectorSourceSpecification {
  if (resolved) return resolved;
  const m = bundledManifest;
  if (m && m.release === OVERTURE_RELEASE && Array.isArray(m.tiles) && m.tiles.length > 0 && typeof DecompressionStream !== 'undefined') {
    const base = new URL(`${import.meta.env.BASE_URL}tiles/`, location.href).href;
    const have = new Set(m.tiles);
    addProtocol('bkk-bldg', async (params, abort) => {
      const [z, x, y] = params.url.slice('bkk-bldg://'.length).split('/');
      if (!have.has(`${x}/${y}`)) return { data: new Uint8Array() }; // outside the extract: empty tile, no request
      const key = `${z}/${x}/${y}`;
      // MapLibre transfers the buffer to its worker, which detaches it: always hand out a copy.
      const hit = cacheGet(key);
      if (hit) return { data: hit.slice() };
      const res = await fetch(`${base}${key}.mvt.gz.bin`, { signal: abort.signal });
      if (!res.ok || !res.body) throw new Error(`building tile ${key}: HTTP ${res.status}`);
      const raw = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      cachePut(key, raw);
      return { data: raw.slice() };
    });
    resolved = {
      type: 'vector',
      tiles: ['bkk-bldg://{z}/{x}/{y}'],
      minzoom: m.z,
      maxzoom: m.z,
      bounds: m.bounds,
      attribution: ATTRIBUTION,
    };
  } else {
    resolved = { type: 'vector', url: `pmtiles://${OVERTURE_URL}`, attribution: ATTRIBUTION };
  }
  return resolved;
}

export type MapTheme = 'dark' | 'light';

/** Context building colours per basemap theme (also used by the 3D demolition replicas). */
export const BUILDING_PALETTE = {
  dark: {
    // slate/steel by class for measured buildings, a flatter charcoal for estimated ones
    commercial: '#2c364d',
    residential: '#252d3f',
    measured: '#232938',
    estimated: '#1a1f2c',
    measuredOpacity: 0.94,
    estimatedOpacity: 0.72,
  },
  light: {
    // warm architectural stone; estimated ones paler so measured massing reads first
    commercial: '#c9c4bb',
    residential: '#c9c4bb',
    measured: '#c9c4bb',
    estimated: '#e3e0da',
    measuredOpacity: 0.92,
    estimatedOpacity: 0.75,
  },
} as const;

function measuredColor(theme: MapTheme): ExpressionSpecification {
  const c = BUILDING_PALETTE[theme];
  return [
    'match',
    ['coalesce', ['get', 'class'], ''],
    ['commercial', 'office'],
    c.commercial,
    ['residential', 'apartments'],
    c.residential,
    c.measured,
  ];
}

export const BUILDING_LAYERS = ['bldg-measured', 'bldg-estimated'] as const;

/** Layer filters for the context buildings, hiding the given building ids (e.g. demolished on site). */
export function buildingFilters(hiddenIds: readonly string[] = []): { measured: FilterSpecification; estimated: FilterSpecification } {
  const notMeasured: ExpressionSpecification = ['!', hasMeasured];
  if (!hiddenIds.length) return { measured: hasMeasured, estimated: notMeasured };
  const visible: ExpressionSpecification = ['!', ['in', ['get', 'id'], ['literal', [...hiddenIds]]]];
  return { measured: ['all', hasMeasured, visible], estimated: ['all', notMeasured, visible] };
}

/** Hide (or, with no ids, show again) context buildings by Overture id. No-op before the layers exist. */
export function setHiddenBuildings(map: MLMap, hiddenIds: readonly string[]) {
  const f = buildingFilters(hiddenIds);
  if (map.getLayer('bldg-measured')) map.setFilter('bldg-measured', f.measured);
  if (map.getLayer('bldg-estimated')) map.setFilter('bldg-estimated', f.estimated);
}

export function addOvertureBuildings(map: MLMap, source: VectorSourceSpecification, beforeId?: string, theme: MapTheme = 'dark') {
  const pal = BUILDING_PALETTE[theme];
  if (!map.getSource('overture-buildings')) map.addSource('overture-buildings', source);
  const common = {
    source: 'overture-buildings',
    'source-layer': 'building',
    minzoom: 14,
  } as const;
  map.addLayer(
    {
      id: 'bldg-measured',
      type: 'fill-extrusion',
      ...common,
      filter: hasMeasured,
      paint: {
        'fill-extrusion-color': measuredColor(theme),
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': pal.measuredOpacity,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: 'bldg-estimated',
      type: 'fill-extrusion',
      ...common,
      filter: ['!', hasMeasured],
      paint: {
        'fill-extrusion-color': pal.estimated,
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': pal.estimatedOpacity,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    beforeId,
  );
}
