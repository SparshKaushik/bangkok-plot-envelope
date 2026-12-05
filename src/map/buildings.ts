// Overture buildings (PMTiles, z14) as native fill-extrusions.
// Height chain (spec §4 / research 03 §1.4): mapped height -> floors x 3.3 m -> class default.
// Buildings with no mapped height or floors are drawn paler and flagged "estimated" in the legend.
import { addProtocol, type ExpressionSpecification, type Map as MLMap, type VectorSourceSpecification } from 'maplibre-gl';

export const OVERTURE_RELEASE = '2026-11-18.0';
export const OVERTURE_URL = `https://tiles.overturemaps.org/${OVERTURE_RELEASE}/buildings.pmtiles`;

export const FLOOR_HEIGHT = 3.3;

const hasMeasured: ExpressionSpecification = ['any', ['has', 'height'], ['has', 'num_floors']];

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

/**
 * The self-hosted ย.7-area extract (scripts/extract-buildings.mjs: one gzip file per z14 tile) when it
 * is deployed with the site, otherwise the Overture release archive (which Overture keeps ~60 days).
 */
export async function resolveBuildingsSource(): Promise<VectorSourceSpecification> {
  try {
    const base = new URL(`${import.meta.env.BASE_URL}tiles/`, location.href).href;
    const r = await fetch(base + 'buildings.json');
    if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) {
      const m = (await r.json()) as TilesManifest;
      if (m.release === OVERTURE_RELEASE && Array.isArray(m.tiles) && m.tiles.length > 0 && typeof DecompressionStream !== 'undefined') {
        const have = new Set(m.tiles);
        addProtocol('bkk-bldg', async (params, abort) => {
          const [z, x, y] = params.url.slice('bkk-bldg://'.length).split('/');
          if (!have.has(`${x}/${y}`)) return { data: new Uint8Array() }; // outside the extract: empty tile, no request
          const res = await fetch(`${base}${z}/${x}/${y}.mvt.gz.bin`, { signal: abort.signal });
          if (!res.ok || !res.body) throw new Error(`building tile ${z}/${x}/${y}: HTTP ${res.status}`);
          const raw = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
          return { data: new Uint8Array(raw) };
        });
        return {
          type: 'vector',
          tiles: ['bkk-bldg://{z}/{x}/{y}'],
          minzoom: m.z,
          maxzoom: m.z,
          bounds: m.bounds,
          attribution: ATTRIBUTION,
        };
      }
    }
  } catch {
    /* fall back to streaming */
  }
  return { type: 'vector', url: `pmtiles://${OVERTURE_URL}`, attribution: ATTRIBUTION };
}

export function addOvertureBuildings(map: MLMap, source: VectorSourceSpecification, beforeId?: string) {
  map.addSource('overture-buildings', source);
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
        'fill-extrusion-color': '#c9c4bb',
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': 0.92,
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
        'fill-extrusion-color': '#e3e0da',
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': 0.75,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    beforeId,
  );
}
