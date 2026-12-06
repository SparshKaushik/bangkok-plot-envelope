// 2013 Bangkok Comprehensive Plan zones: statutory FAR/OSR table and zone lookup.
// Geometry comes from the baked BMA GIS layer; FAR/OSR always come from the statute (D12).
import type { LngLat } from '../geo/local';

export interface ZoneInfo {
  code: string; // e.g. "ย.7"
  nameTh: string;
  nameEn: string;
  colour: string; // display colour (official palette family)
  far: number | null;
  osr: number | null; // percent of GFA
}

const Y_LOW = 'ที่อยู่อาศัยหนาแน่นน้อย';
const Y_MED = 'ที่อยู่อาศัยหนาแน่นปานกลาง';
const Y_HIGH = 'ที่อยู่อาศัยหนาแน่นมาก';

/** Statutory 2013 table (กฎกระทรวงผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๕๖, ข้อ ๘ onward). */
export const ZONES_2013: Record<string, ZoneInfo> = Object.fromEntries(
  (
    [
      ['ย.1', Y_LOW, 'Low-density residential', '#f4e04d', 1, 40],
      ['ย.2', Y_LOW, 'Low-density residential', '#f4e04d', 1.5, 20],
      ['ย.3', Y_LOW, 'Low-density residential', '#f4e04d', 2.5, 12.5],
      ['ย.4', Y_LOW, 'Low-density residential', '#f4e04d', 3, 10],
      ['ย.5', Y_MED, 'Medium-density residential', '#f39c38', 4, 7.5],
      ['ย.6', Y_MED, 'Medium-density residential', '#f39c38', 4.5, 6.5],
      ['ย.7', Y_MED, 'Medium-density residential', '#f39c38', 5, 6],
      ['ย.8', Y_HIGH, 'High-density residential', '#a0522d', 6, 5],
      ['ย.9', Y_HIGH, 'High-density residential', '#a0522d', 7, 4.5],
      ['ย.10', Y_HIGH, 'High-density residential', '#a0522d', 8, 4],
      ['พ.1', 'พาณิชยกรรม', 'Commercial', '#e0413a', 5, 6],
      ['พ.2', 'พาณิชยกรรม', 'Commercial', '#e0413a', 6, 5],
      ['พ.3', 'พาณิชยกรรม', 'Commercial', '#e0413a', 7, 4.5],
      ['พ.4', 'พาณิชยกรรม', 'Commercial', '#e0413a', 8, 4],
      ['พ.5', 'พาณิชยกรรม', 'Commercial (CBD)', '#e0413a', 10, 3],
      ['อ.1', 'อุตสาหกรรม', 'Industrial', '#9b59b6', 2, 15],
      ['อ.2', 'คลังสินค้า', 'Warehousing', '#9b59b6', 1.5, 20],
      ['อ.3', 'อุตสาหกรรมเฉพาะกิจ', 'Special industrial', '#6c3483', 1, 40],
      ['ก.1', 'อนุรักษ์ชนบทและเกษตรกรรม', 'Rural & agricultural conservation', '#b9dfb0', 0.5, 100],
      ['ก.2', 'ชนบทและเกษตรกรรม', 'Rural & agricultural', '#b9dfb0', 1, 40],
      ['ก.3', 'อนุรักษ์ชนบทและเกษตรกรรม', 'Rural & agricultural conservation', '#b9dfb0', 0.5, 100],
      ['ก.4', 'ชนบทและเกษตรกรรม', 'Rural & agricultural', '#6abf69', 1, 40],
      ['ก.5', 'ชนบทและเกษตรกรรม', 'Rural & agricultural', '#6abf69', 1, 40],
      ['ศ.1', 'อนุรักษ์เพื่อส่งเสริมเอกลักษณ์ศิลปวัฒนธรรมไทย', 'Thai heritage conservation', '#a8a060', 3, 10],
      ['ศ.2', 'อนุรักษ์เพื่อส่งเสริมเอกลักษณ์ศิลปวัฒนธรรมไทย', 'Thai heritage conservation', '#a8a060', 4, 7.5],
      ['ส.', 'สถาบันราชการ สาธารณูปโภค', 'Government & utilities', '#5b8fd6', null, null],
    ] as const
  ).map(([code, nameTh, nameEn, colour, far, osr]) => [code, { code, nameTh, nameEn, colour, far, osr }]),
);

export const SUPPORTED_ZONE = 'ย.7';

/** Example plots inside ย.7 for the "jump to example" button (from research 01 §6.3). */
export const EXAMPLE_SITES: { id: string; label: string; short: string; center: LngLat; zoom: number; plot?: LngLat[] }[] = [
  {
    id: 'chaloem-r9',
    label: 'Chaloem Phrakiat R.9 Rd (vacant lot), ย.7-29',
    short: 'Chaloem Phrakiat R.9 · cap binds',
    center: [100.65276, 13.67704],
    zoom: 17,
    // Fenced vacant land (grass/banana, "no trespassing" sign; Street View Dec 2024), south side of
    // Chaloem Phrakiat R.9 Rd (BMA W 24 m). 44 m frontage, 58 m deep, ~2,560 m²; ~680 m from MRT Si Udom.
    plot: [
      [100.652585, 13.677317],
      [100.652989, 13.677276],
      [100.652934, 13.676754],
      [100.65253, 13.676795],
    ],
  },
  {
    id: 'bearing',
    label: 'Sukhumvit Rd near BTS Bearing, ย.7-28',
    short: 'Sukhumvit @ BTS Bearing · tower',
    center: [100.6023, 13.6637],
    zoom: 17,
    // 50 m frontage on Sukhumvit (trunk road), 70 m deep, ~250 m from BTS Bearing
    plot: [
      [100.602505, 13.663365],
      [100.602678, 13.663784],
      [100.602077, 13.664021],
      [100.601904, 13.663601],
    ],
  },
  {
    id: 'sam-thahan',
    label: 'Soi Sam Thahan, On Nut (vacant lot), ย.7-20',
    short: 'Soi Sam Thahan · small soi plot',
    center: [100.59646, 13.70258],
    zoom: 17.5,
    // Fenced vacant lot (overgrown, banana/papaya; Street View Nov 2025), east side of Soi Sam Thahan
    // (BMA W 6 m). 32 m frontage, 42 m deep, ~1,350 m²; ~560 m from BTS On Nut.
    plot: [
      [100.596352, 13.702364],
      [100.596216, 13.702621],
      [100.596561, 13.702796],
      [100.596697, 13.702539],
    ],
  },
];

type Ring = LngLat[];
export interface ZoneFeature {
  zone: string;
  subzone: string;
  polys: Ring[][]; // polygons -> rings (first = outer)
  bbox: [number, number, number, number];
}

const FAST_URL = `${import.meta.env.BASE_URL}data/bkk-y7-fast.geojson`; // ย.7 only, ~75 KB (scripts/split-y7.mjs)
const FULL_URL = `${import.meta.env.BASE_URL}data/bkk-landuse-2556.geojson`; // every zone, ~1.7 MB

/** Lists that hold only the ย.7 subset: a point outside them is "not ย.7", not "outside the land-use map". */
const partialLists = new WeakSet<ZoneFeature[]>();
export const isPartialZones = (zones: ZoneFeature[]) => partialLists.has(zones);

function parseZones(fc: GeoJSON.FeatureCollection): ZoneFeature[] {
  return fc.features.map((f) => {
    const g = f.geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon;
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as Ring[][];
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const p of polys)
      for (const [x, y] of p[0]) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    const props = f.properties as { zone: string; subzone: string };
    return { zone: props.zone, subzone: props.subzone, polys, bbox: [minX, minY, maxX, maxY] as [number, number, number, number] };
  });
}

const fetchZones = (url: string, what: string): Promise<ZoneFeature[]> =>
  fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`${what} ${r.status}`);
      return r.json();
    })
    .then(parseZones);

let fastPromise: Promise<ZoneFeature[]> | null = null;
let fullPromise: Promise<ZoneFeature[]> | null = null;
let fullZones: ZoneFeature[] | null = null;
const fullListeners = new Set<(zones: ZoneFeature[]) => void>();

/** The full Bangkok land-use layer (every zone). Cached; a failed download is retried on the next call. */
export function loadAllZones(): Promise<ZoneFeature[]> {
  fullPromise ??= fetchZones(FULL_URL, 'zones').then(
    (z) => {
      fullZones = z;
      for (const cb of fullListeners) cb(z);
      fullListeners.clear();
      return z;
    },
    (e) => {
      fullPromise = null;
      throw e;
    },
  );
  return fullPromise;
}

/** Alias of {@link loadAllZones}. */
export const loadFullZones = loadAllZones;

/** The full layer if it has already arrived, else null. */
export const fullZonesIfReady = (): ZoneFeature[] | null => fullZones;

/** Run `cb` once the full layer is loaded (immediately if it already is). Returns an unsubscribe function. */
export function onFullZonesReady(cb: (zones: ZoneFeature[]) => void): () => void {
  if (fullZones) {
    cb(fullZones);
    return () => {};
  }
  fullListeners.add(cb);
  return () => fullListeners.delete(cb);
}

/**
 * Fast path: resolves with the small ย.7-only layer and starts the full layer in the background.
 * {@link lookupPlotZone} switches to the full layer by itself once it has arrived; callers that looked a
 * plot up before then can re-run the lookup from {@link onFullZonesReady}. If the fast file is missing,
 * this falls back to the full layer.
 */
export function loadZones(): Promise<ZoneFeature[]> {
  fastPromise ??= (() => {
    const full = loadAllZones();
    full.catch(() => {}); // background: surfaced only if the fast file fails too
    return fetchZones(FAST_URL, 'zones (ย.7)').then(
      (z) => {
        partialLists.add(z);
        return z;
      },
      () => full,
    );
  })();
  return fastPromise;
}

function inRing(pt: LngLat, ring: Ring): boolean {
  let inside = false;
  const [x, y] = pt;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function featureContains(f: ZoneFeature, pt: LngLat): boolean {
  const [x, y] = pt;
  if (x < f.bbox[0] || x > f.bbox[2] || y < f.bbox[1] || y > f.bbox[3]) return false;
  return f.polys.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h)));
}

export function zoneAt(zones: ZoneFeature[], pt: LngLat): ZoneFeature | null {
  return zones.find((f) => featureContains(f, pt)) ?? null;
}

export interface ZoneLookup {
  zone: string | null; // code, null = outside any polygon (e.g. road reserve / river)
  subzone: string | null;
  info: ZoneInfo | null;
  supported: boolean;
  straddles: string[]; // other zone codes touched by plot sample points
  /** True when only the ย.7 subset was available and the plot is not in ย.7: its actual zone is not known yet. */
  pending?: boolean;
}

/**
 * Zone of the plot = zone at its interior reference point; samples vertices + edge midpoints for straddling.
 * Works with the full layer or the ย.7-only fast layer (and upgrades to the full layer once it is loaded).
 */
export function lookupPlotZone(zones: ZoneFeature[], ref: LngLat, ring: LngLat[]): ZoneLookup {
  if (fullZones && isPartialZones(zones)) zones = fullZones;
  const partial = isPartialZones(zones);
  const f = zoneAt(zones, ref);
  const samples: LngLat[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const m: LngLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Pull samples 3% toward the reference point so boundary-on-road plots don't false-alarm.
    for (const q of [a, m]) samples.push([q[0] + 0.03 * (ref[0] - q[0]), q[1] + 0.03 * (ref[1] - q[1])]);
  }
  const others = new Set<string>();
  for (const s of samples) {
    const g = zoneAt(zones, s);
    const key = g?.subzone ?? '(none)';
    if (key !== (f?.subzone ?? '(none)'))
      others.add(
        g ? g.subzone : partial ? `outside ${SUPPORTED_ZONE} (another zone or a road/river reserve)` : 'no zone (road/river reserve)',
      );
  }
  const info = f ? (ZONES_2013[f.zone] ?? null) : null;
  const out: ZoneLookup = {
    zone: f?.zone ?? null,
    subzone: f?.subzone ?? null,
    info,
    supported: f?.zone === SUPPORTED_ZONE,
    straddles: [...others],
  };
  if (partial && !f) out.pending = true;
  return out;
}
