// Satellite-draped 3D context buildings for the hybrid satellite basemap.
//
// Overture footprints around the map centre become real 3D models: each roof carries the Esri World
// Imagery photo of that very roof (UVs come straight from each vertex's Web Mercator position inside a
// stitched tile atlas), and the walls are crisp procedural Bangkok facades (warm plaster with recessed
// windows, light glass curtain wall, or industrial cladding) tinted from the roof photo, with vertical
// ambient occlusion and the same sun as the proposed building. Everything is merged by material: one draw
// call for all roofs plus one per facade kind. The native fill-extrusions leave these ids out
// (`texturedIds` in buildings.ts), so no building is drawn twice and nothing z-fights.
//
// Footprints come from the vector tiles MapLibre has loaded, at whatever zoom it sliced them (overzoomed
// tiles follow the camera, not the data's maxzoom). Each building is taken whole from a tile whose buffer
// holds all of it; only buildings too big for that are assembled from pieces cut at the tile seams, with the
// crossings stitched so the pieces meet without a crack.
import * as THREE from 'three';
import earcut from 'earcut';
import {
  MercatorCoordinate,
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type GeoJSONFeature,
  type Map as MLMap,
  type MapSourceDataEvent,
} from 'maplibre-gl';
import { buildingBaseHeight, FLOOR_HEIGHT, heightChain, NO_HIGHLIGHTS, type CollisionHighlights } from './buildings';

export const SAT_BUILDINGS_LAYER_ID = 'sat-buildings-layer';
const SOURCE_ID = 'overture-buildings';
const SOURCE_LAYER = 'building';

export const esriTileUrl = (z: number, x: number, y: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

export const TILE_PX = 256;
/** Tiles on each side of the centre tile: a 5 × 5 atlas (1280 × 1280 px). */
export const ATLAS_HALF_SPAN = 2;
/** Map zoom from which the atlas uses z18 imagery (~0.58 m/px in Bangkok) instead of z17 (~1.15 m/px). */
export const HI_RES_ZOOM = 15.8;
/** Below this map zoom buildings are too small for photos: the native extrusions draw them all. */
export const MIN_DRAPE_ZOOM = 15;
/** Buildings whose footprint centre is farther than this from the atlas centre stay native extrusions. */
export const DRAPE_RADIUS_M = 450;
export const MAX_DRAPED_PARTS = 1200;
/** Horizontal facade repeat (three 4 m window bays) and vertical repeat (one storey). */
export const FACADE_MODULE_M = 12;
const REFRESH_DEBOUNCE_MS = 250;
const TILE_TIMEOUT_MS = 6000;
const IMAGE_CACHE_MAX = 64;
/** Decoded building tiles kept (a z18 window touches up to 36), beyond the ones in use. */
const PART_TILE_CACHE_MAX = 96;
/** Wall brightness at the foot of the wall (vertical ambient occlusion), rising to 1 at the roof line. */
export const AO_GROUND = 0.72;

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type RGB = [number, number, number];

// ---------------------------------------------------------------------------------------------------
// Pure tile / atlas math (unit-tested)

/** Web Mercator in MapLibre's world units: x east, y south, both in [0, 1]. */
export function lngLatToMercator(lng: number, lat: number): Vec2 {
  const la = Math.max(-85.051129, Math.min(85.051129, lat));
  const x = (180 + lng) / 360;
  const y = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360))) / 360;
  return [x, y];
}

/** A block of slippy-map tiles at zoom `z` (inclusive ranges). */
export interface TileRange {
  z: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  cols: number;
  rows: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The (2·halfSpan + 1)² tiles around the tile holding `center` (clamped to the world). */
export function tileRangeForCenter(center: Vec2, z: number, halfSpan: number): TileRange {
  const n = 2 ** z;
  const [mx, my] = lngLatToMercator(center[0], center[1]);
  const cx = Math.min(n - 1, Math.max(0, Math.floor(mx * n)));
  const cy = Math.min(n - 1, Math.max(0, Math.floor(my * n)));
  const xMin = Math.max(0, cx - halfSpan);
  const xMax = Math.min(n - 1, cx + halfSpan);
  const yMin = Math.max(0, cy - halfSpan);
  const yMax = Math.min(n - 1, cy + halfSpan);
  return { z, xMin, xMax, yMin, yMax, cols: xMax - xMin + 1, rows: yMax - yMin + 1 };
}

/**
 * Texture coordinates of a mercator point in the stitched atlas of `range`. The atlas is a `CanvasTexture`
 * with `flipY`, so the north edge of row `yMin` is v = 1, the south edge of `yMax` v = 0, the west edge of
 * `xMin` u = 0 and the east edge of `xMax` u = 1.
 */
export function mercatorToAtlasUV(mx: number, my: number, range: TileRange): Vec2 {
  const n = 2 ** range.z;
  return [(mx * n - range.xMin) / range.cols, 1 - (my * n - range.yMin) / range.rows];
}

export function rangeBounds(r: TileRange): Bounds {
  const n = 2 ** r.z;
  return { minX: r.xMin / n, minY: r.yMin / n, maxX: (r.xMax + 1) / n, maxY: (r.yMax + 1) / n };
}

export const rangeKey = (r: TileRange) => `${r.z}/${r.xMin}/${r.yMin}/${r.cols}x${r.rows}`;

export const atlasZoomFor = (mapZoom: number) => (mapZoom >= HI_RES_ZOOM ? 18 : 17);

/** Mercator bounds of the slippy-map tile `z/x/y`. */
export function tileBounds(key: string): Bounds {
  const [z, x, y] = key.split('/').map(Number);
  const n = 2 ** z;
  return { minX: x / n, minY: y / n, maxX: (x + 1) / n, maxY: (y + 1) / n };
}

export const overlapArea = (a: Bounds, b: Bounds) =>
  Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)) * Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));

/**
 * The building-tile zoom to drape from, given the tiles at hand (`z/x/y` keys): the zoom whose tiles cover
 * most of `window`; on a tie the `prefer`red one (the zoom in use), else the finer one. MapLibre slices
 * overzoomed vector tiles at the map's zoom, so the tile zoom follows the camera, whatever the data's
 * maxzoom. Null when no tile overlaps the window.
 */
export function chooseTileZoom(keys: Iterable<string>, window: Bounds, prefer?: number | null): number | null {
  const cover = new Map<number, number>();
  for (const k of new Set(keys)) {
    const a = overlapArea(tileBounds(k), window);
    const z = Number(k.slice(0, k.indexOf('/')));
    if (a > 0) cover.set(z, (cover.get(z) ?? 0) + a);
  }
  const tol = (window.maxX - window.minX) * (window.maxY - window.minY) * 1e-6;
  let best: number | null = null;
  let bestArea = 0;
  for (const [z, a] of cover) {
    const better = best == null || a > bestArea + tol;
    const tie = !better && Math.abs(a - bestArea) <= tol && (z === prefer || (best !== prefer && z > best!));
    if (better || tie) {
      best = z;
      bestArea = a;
    }
  }
  return best;
}

/**
 * An open flat ring clipped to an axis-aligned box (Sutherland–Hodgman), without repeated points; empty
 * when less than a triangle is left. New vertices sit exactly on the box edge, and the two tiles on either
 * side of a seam compute the same crossing point, so the halves of a split building meet exactly.
 */
export function clipRing(ring: readonly number[], b: Bounds): number[] {
  let pts = ring;
  for (let side = 0; side < 4; side++) {
    const k = pts.length / 2;
    if (k < 3) return [];
    const yAxis = side >= 2;
    const lim = [b.minX, b.maxX, b.minY, b.maxY][side];
    const keepAbove = side % 2 === 0;
    const out: number[] = [];
    const push = (x: number, y: number) => {
      const n = out.length;
      if (n < 2 || out[n - 2] !== x || out[n - 1] !== y) out.push(x, y);
    };
    for (let i = 0; i < k; i++) {
      const j = (i + k - 1) % k;
      const ax = pts[2 * j];
      const ay = pts[2 * j + 1];
      const bx = pts[2 * i];
      const by = pts[2 * i + 1];
      const av = yAxis ? ay : ax;
      const bv = yAxis ? by : bx;
      const aIn = keepAbove ? av >= lim : av <= lim;
      const bIn = keepAbove ? bv >= lim : bv <= lim;
      if (aIn !== bIn) {
        const t = (lim - av) / (bv - av);
        if (yAxis) push(ax + t * (bx - ax), lim);
        else push(lim, ay + t * (by - ay));
      }
      if (bIn) push(bx, by);
    }
    if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
    pts = out;
  }
  return pts.length >= 6 ? [...pts] : [];
}

/** Mercator units per metre at a mercator y (MapLibre's own scale, so heights match its extrusions). */
export const mercatorPerMetre = (my: number) => new MercatorCoordinate(0.5, my, 0).meterInMercatorCoordinateUnits();

// ---------------------------------------------------------------------------------------------------
// Building parts from the Overture vector tiles

export type FacadeKind = 'plaster' | 'glass' | 'industrial';
export const FACADE_KINDS: readonly FacadeKind[] = ['plaster', 'glass', 'industrial'];

const INDUSTRIAL = new Set(['industrial', 'warehouse', 'factory', 'manufacture', 'hangar', 'storage_tank', 'silo']);
const GLASS = new Set(['commercial', 'office', 'hotel', 'retail', 'supermarket']);

/** From this height (m) every building but an industrial one gets the glass curtain wall. */
export const GLASS_FROM_M = 24;

/**
 * Facade for a building: industrial cladding for warehouses / factories, glass curtain wall for commercial,
 * office and hotel buildings and for any building from 24 m up, warm plaster for homes, shophouses and the
 * rest of the low-rise city.
 */
export function facadeKindFor(p: Record<string, unknown>, height: number): FacadeKind {
  const cls = String(p.class ?? '').toLowerCase();
  const sub = String(p.subtype ?? '').toLowerCase();
  if (INDUSTRIAL.has(cls) || (!cls && sub === 'industrial')) return 'industrial';
  if (GLASS.has(cls) || height >= GLASS_FROM_M) return 'glass';
  return 'plaster';
}

/**
 * Weight of the roof photo for a building of height `h` (m). Tall buildings lean in satellite imagery
 * (relief displacement), so the photo over their footprint shows facade and shadow rather than roof: from
 * 24 m the photo fades into a plain concrete tone, down to a 15 % hint at 60 m and above.
 */
export function roofPhotoWeight(h: number): number {
  if (h <= ROOF_PHOTO_FULL_M) return 1;
  if (h >= ROOF_PHOTO_FADED_M) return 0.15;
  return 1 - (0.85 * (h - ROOF_PHOTO_FULL_M)) / (ROOF_PHOTO_FADED_M - ROOF_PHOTO_FULL_M);
}
const ROOF_PHOTO_FULL_M = 24;
const ROOF_PHOTO_FADED_M = 60;
/** Plain roof concrete (sRGB), mixed with a little of the building's wall tint. */
const ROOF_CONCRETE: RGB = [0.7, 0.69, 0.66];

/** One polygon of an Overture building, in mercator units. */
export interface DrapePart {
  id: string;
  /** The vector tile feature's properties (for the hover tooltip). */
  props: Record<string, unknown>;
  /** Outer ring, then holes: open rings as flat `[x0, y0, x1, y1, …]` mercator coordinates. */
  rings: number[][];
  /** Bounding box of the outer ring. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Roof and underside heights (m), as the native extrusions draw them. */
  height: number;
  base: number;
  facade: FacadeKind;
  /** Id + rounded ring signature: equal for exact duplicates, different for the halves of a split building. */
  key: string;
  /**
   * The vector tile (`z/x/y`) the part was cut to, if any: the part lies inside that tile, and an edge on
   * the tile's border is a seam, where the piece from the neighbouring tile carries on.
   */
  tile?: string;
}

const q = (v: number) => Math.round(v * 4e8); // ~10 cm in mercator units

function flatArea(f: ArrayLike<number>): number {
  let a = 0;
  const n = f.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += f[2 * j] * f[2 * i + 1] - f[2 * i] * f[2 * j + 1];
  return a / 2;
}

/** Bounding box of a flat ring. */
function outerBox(o: readonly number[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < o.length; i += 2) {
    minX = Math.min(minX, o[i]);
    maxX = Math.max(maxX, o[i]);
    minY = Math.min(minY, o[i + 1]);
    maxY = Math.max(maxY, o[i + 1]);
  }
  return { minX, minY, maxX, maxY };
}

/** Mercator ring from GeoJSON lng/lat, open and without repeated points. */
function mercatorRing(ring: readonly number[][]): number[] {
  const out: number[] = [];
  for (const p of ring) {
    const [x, y] = lngLatToMercator(p[0], p[1]);
    const n = out.length;
    if (n >= 2 && out[n - 2] === x && out[n - 1] === y) continue;
    out.push(x, y);
  }
  if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
}

export function partKey(id: string, rings: readonly number[][]): string {
  const o = rings[0];
  const { minX, minY, maxX, maxY } = outerBox(o);
  return `${id}|${rings.length}|${o.length}|${q(minX)}|${q(minY)}|${q(maxX)}|${q(maxY)}|${Math.round(flatArea(o) * 1.6e17)}`;
}

/** Polygon parts of one Overture feature (GeoJSON geometry in lng/lat), appended to `out`. */
export function partsFromFeature(id: string, props: Record<string, unknown>, geometry: { type: string; coordinates?: unknown }, out: DrapePart[]) {
  let polys: number[][][][];
  if (geometry.type === 'Polygon') polys = [geometry.coordinates as number[][][]];
  else if (geometry.type === 'MultiPolygon') polys = geometry.coordinates as number[][][][];
  else return;
  const base = Math.max(0, buildingBaseHeight(props));
  const height = Math.max(heightChain(props).height, base + 0.5);
  const facade = facadeKindFor(props, height);
  for (const poly of polys) {
    const rings: number[][] = [];
    for (const ring of poly) {
      const r = mercatorRing(ring);
      if (r.length >= 6) rings.push(r);
      else if (!rings.length) break; // degenerate outer ring: drop the polygon
    }
    if (!rings.length) continue;
    out.push({ id, props, rings, ...outerBox(rings[0]), height, base, facade, key: partKey(id, rings) });
  }
}

/**
 * The part cut to the exact bounds of the tile it was read from (`z/x/y`), or null if nothing of it lies
 * inside. Vector tiles repeat geometry in a buffer around each tile, so a building near a seam comes in
 * overlapping pieces from both tiles; cut to the tiles, the pieces meet edge to edge instead.
 */
export function clipPartToTile(p: DrapePart, tile: string): DrapePart | null {
  const t = tileBounds(tile);
  if (p.minX >= t.minX && p.maxX <= t.maxX && p.minY >= t.minY && p.maxY <= t.maxY) return { ...p, tile };
  const outer = clipRing(p.rings[0], t);
  if (!outer.length || flatArea(outer) === 0) return null;
  const rings = [outer];
  for (let i = 1; i < p.rings.length; i++) {
    const hole = clipRing(p.rings[i], t);
    if (hole.length && flatArea(hole) !== 0) rings.push(hole);
  }
  return { ...p, rings, ...outerBox(outer), key: partKey(p.id, rings), tile };
}

/**
 * How far past a tile's edge (fraction of its width) a building may reach and still surely be whole in the
 * tile: MapLibre slices overzoomed vector tiles with a 128 / 4096 (3.1 %) buffer, cutting what lies beyond.
 */
export const WHOLE_MARGIN = 0.025;

/** One building as one vector tile holds it. */
export interface TileBuilding {
  id: string;
  tile: string;
  /** No part reaches near the tile's buffer edge: `whole` is the entire building. */
  complete: boolean;
  /** The parts as the tile holds them (the entire building only if `complete`). */
  whole: DrapePart[];
  /** The parts cut to the tile's exact bounds, to meet the neighbouring tiles' pieces at the seams. */
  pieces: DrapePart[];
}

export function tileBuilding(id: string, parts: readonly DrapePart[], tile: string): TileBuilding {
  const t = tileBounds(tile);
  const m = (t.maxX - t.minX) * WHOLE_MARGIN;
  const complete = parts.every((p) => p.minX > t.minX - m && p.maxX < t.maxX + m && p.minY > t.minY - m && p.maxY < t.maxY + m);
  const pieces: DrapePart[] = [];
  for (const p of parts) {
    const c = clipPartToTile(p, tile);
    if (c) pieces.push(c);
  }
  return { id, tile, complete, whole: [...parts], pieces };
}

/**
 * One set of parts per building from the tiles at hand. A building whole in some tile is taken from it
 * as is (whole copies in neighbouring tiles are identical; the tile holding its centre is preferred, so
 * the choice stays put as tiles load). Only a building too big for any one tile's buffer is assembled
 * from the pieces cut to each tile: adjacent tiles re-quantize what they cut, so those pieces can disagree
 * slightly where they meet (`buildDrapeBuffers` stitches the seams).
 */
export function assembleParts(buildings: readonly TileBuilding[]): DrapePart[] {
  const byId = new Map<string, TileBuilding[]>();
  for (const b of buildings) {
    const list = byId.get(b.id);
    if (list) list.push(b);
    else byId.set(b.id, [b]);
  }
  const out: DrapePart[] = [];
  for (const list of byId.values()) {
    let pick: TileBuilding | null = null;
    for (const b of list) {
      if (!b.complete) continue;
      const box = b.whole.reduce(
        (a, p) => ({ minX: Math.min(a.minX, p.minX), minY: Math.min(a.minY, p.minY), maxX: Math.max(a.maxX, p.maxX), maxY: Math.max(a.maxY, p.maxY) }),
        { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      );
      const t = tileBounds(b.tile);
      const cx = (box.minX + box.maxX) / 2;
      const cy = (box.minY + box.maxY) / 2;
      const home = cx >= t.minX && cx < t.maxX && cy >= t.minY && cy < t.maxY;
      if (home) {
        pick = b;
        break;
      }
      if (!pick || b.tile < pick.tile) pick = b;
    }
    if (pick) for (const p of pick.whole) out.push(p);
    else for (const b of list) for (const p of b.pieces) out.push(p);
  }
  return out;
}

/**
 * Whether the part touches a border of its tile behind which the neighbouring tile (edge or corner) is not
 * in `tiles`: the rest of the building may lie there, unseen.
 */
export function reachesMissingTile(p: DrapePart, tiles: ReadonlySet<string>): boolean {
  if (!p.tile) return false;
  const [z, x, y] = p.tile.split('/').map(Number);
  const n = 2 ** z;
  const e = 1e-6 / n;
  const dxs = [0];
  const dys = [0];
  if (p.minX <= x / n + e) dxs.push(-1);
  if (p.maxX >= (x + 1) / n - e) dxs.push(1);
  if (p.minY <= y / n + e) dys.push(-1);
  if (p.maxY >= (y + 1) / n - e) dys.push(1);
  for (const dx of dxs)
    for (const dy of dys) {
      if (!dx && !dy) continue;
      const ny = y + dy;
      if (ny < 0 || ny >= n) continue;
      if (!tiles.has(`${z}/${(x + dx + n) % n}/${ny}`)) return true;
    }
  return false;
}

/**
 * Drop exact duplicates (the same polygon returned by two tiles' query results) but keep the different
 * halves of a building that a tile seam split: they share an id but not a ring signature.
 */
export function dedupeParts(parts: readonly DrapePart[]): DrapePart[] {
  const seen = new Set<string>();
  const out: DrapePart[] = [];
  for (const p of parts) {
    if (seen.has(p.key)) continue;
    seen.add(p.key);
    out.push(p);
  }
  return out;
}

export interface SelectOptions {
  /** The atlas area (mercator): a building is draped only if every part of it lies inside. */
  bounds: Bounds;
  /** Centre and radius (mercator units) of the draped area, nearest buildings first. */
  center: Vec2;
  radius: number;
  maxParts: number;
  /**
   * The tiles the parts were read from. A building cut by the border of its tile needs the tile across
   * that border too; without it the building may be incomplete, and is left out.
   */
  tiles?: ReadonlySet<string>;
}

/**
 * The parts to drape: whole buildings (all parts of an id) inside the atlas and within the radius, nearest
 * first, up to `maxParts`. A building with any part outside (or possibly in a tile not at hand) stays a
 * native extrusion as a whole, because the native layers hide buildings by id.
 */
export function selectDrapeParts(parts: readonly DrapePart[], o: SelectOptions): DrapePart[] {
  const byId = new Map<string, DrapePart[]>();
  for (const p of dedupeParts(parts)) {
    const list = byId.get(p.id);
    if (list) list.push(p);
    else byId.set(p.id, [p]);
  }
  const b = o.bounds;
  const eps = 1e-12;
  const groups: { parts: DrapePart[]; d: number }[] = [];
  for (const list of byId.values()) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let inside = true;
    for (const p of list) {
      const out = p.minX < b.minX - eps || p.minY < b.minY - eps || p.maxX > b.maxX + eps || p.maxY > b.maxY + eps;
      if (out || (o.tiles && reachesMissingTile(p, o.tiles))) {
        inside = false;
        break;
      }
      minX = Math.min(minX, p.minX);
      minY = Math.min(minY, p.minY);
      maxX = Math.max(maxX, p.maxX);
      maxY = Math.max(maxY, p.maxY);
    }
    if (!inside) continue;
    const d = Math.hypot((minX + maxX) / 2 - o.center[0], (minY + maxY) / 2 - o.center[1]);
    if (d <= o.radius) groups.push({ parts: list, d });
  }
  groups.sort((a, c) => a.d - c.d);
  const out: DrapePart[] = [];
  for (const g of groups) {
    if (out.length + g.parts.length > o.maxParts) break;
    for (const p of g.parts) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Wall tint from the roof photo

const WARM_WHITE: RGB = [0xe6 / 255, 0xe2 / 255, 0xda / 255];

/**
 * Average colour (sRGB 0..1) of the atlas just inside the roof outlines of a building's parts, or null
 * where no imagery loaded. `pixels` is the RGBA data of the stitched atlas canvas (`range.cols · 256` wide).
 */
export function sampleRoofColour(parts: readonly DrapePart[], range: TileRange, pixels: Uint8ClampedArray | null): RGB | null {
  if (!pixels) return null;
  const n = 2 ** range.z;
  const w = range.cols * TILE_PX;
  const h = range.rows * TILE_PX;
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (const part of parts) {
    const o = part.rings[0];
    const k = o.length / 2;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < k; i++) {
      cx += o[2 * i];
      cy += o[2 * i + 1];
    }
    cx /= k;
    cy /= k;
    const sample = (mx: number, my: number) => {
      // 22 % of the way from the outline to the centre: on the roof, clear of the eaves
      const x = mx + (cx - mx) * 0.22;
      const y = my + (cy - my) * 0.22;
      const px = Math.floor((x * n - range.xMin) * TILE_PX);
      const py = Math.floor((y * n - range.yMin) * TILE_PX);
      if (px < 0 || py < 0 || px >= w || py >= h) return;
      const idx = (py * w + px) * 4;
      if (pixels[idx + 3] === 0) return;
      r += pixels[idx];
      g += pixels[idx + 1];
      b += pixels[idx + 2];
      count++;
    };
    const step = Math.max(1, Math.floor(k / 12));
    for (let i = 0; i < k; i += step) {
      const j = (i + 1) % k;
      sample(o[2 * i], o[2 * i + 1]);
      sample((o[2 * i] + o[2 * j]) / 2, (o[2 * i + 1] + o[2 * j + 1]) / 2);
    }
  }
  if (!count) return null;
  return [r / count / 255, g / count / 255, b / count / 255];
}

/**
 * Wall tint (sRGB 0..1): a 20–28 % hint of the roof photo blended into warm off-white (#e6e2da), kept light
 * and only gently coloured, so dark or green roofs never turn walls muddy.
 */
export function wallTint(sample: RGB | null, kind: FacadeKind): RGB {
  if (!sample) return [...WARM_WHITE];
  const k = kind === 'glass' ? 0.2 : 0.28;
  let c = WARM_WHITE.map((w, i) => w + (sample[i] - w) * k) as RGB;
  const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const target = Math.min(0.94, Math.max(0.8, lum));
  c = c.map((v) => v * (target / Math.max(lum, 1e-3))) as RGB;
  const hi = Math.max(...c);
  const lo = Math.min(...c);
  if (hi - lo > 0.09) {
    const t = 0.09 / (hi - lo);
    c = c.map((v) => target + (v - target) * t) as RGB;
  }
  return c.map((v) => Math.min(1, Math.max(0, v))) as RGB;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

// ---------------------------------------------------------------------------------------------------
// Geometry

/** Local metric frame of the meshes: mercator origin and mercator units per metre (x east, y north, z up). */
export interface LocalFrame {
  ox: number;
  oy: number;
  s: number;
}

/** A draped part in local metres, for picking. */
export interface PickPart {
  id: string;
  props: Record<string, unknown>;
  /** Outer ring (counter-clockwise) then holes (clockwise), flat local `[x, y, …]`. */
  rings: Float64Array[];
  base: number;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MeshBuffers {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** Walls: linear RGB vertex colours (tint × ambient occlusion). */
  color?: Float32Array;
  /** Roofs: the plain roof tone (linear RGB) and the photo's weight over it (`roofPhotoWeight`). */
  tone?: Float32Array;
  photo?: Float32Array;
  index: Uint32Array;
}

export interface DrapeBuffers {
  roof: MeshBuffers | null;
  walls: Record<FacadeKind, MeshBuffers | null>;
  picks: PickPart[];
  /** Distinct building ids in the buffers. */
  ids: string[];
}

class Acc {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  /** Walls: vertex colour; roofs: plain roof tone. */
  col: number[] = [];
  photo: number[] = [];
  idx: number[] = [];
  constructor(readonly roof: boolean) {}
  get count() {
    return this.pos.length / 3;
  }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, c: RGB, photo = 1) {
    this.pos.push(x, y, z);
    this.nrm.push(nx, ny, nz);
    this.uv.push(u, w);
    this.col.push(c[0], c[1], c[2]);
    if (this.roof) this.photo.push(photo);
  }
  build(): MeshBuffers | null {
    if (!this.idx.length) return null;
    const col = new Float32Array(this.col);
    return {
      position: new Float32Array(this.pos),
      normal: new Float32Array(this.nrm),
      uv: new Float32Array(this.uv),
      ...(this.roof ? { tone: col, photo: new Float32Array(this.photo) } : { color: col }),
      index: new Uint32Array(this.idx),
    };
  }
}

/** Seam crossings farther apart than this (m) along a shared border are not the same crossing. */
const STITCH_TOLERANCE_M = 1.5;

/**
 * Rings of seam pieces with their crossing points stitched together. Where two pieces of a building from
 * edge-neighbouring tiles share a border, each crossing of the outline over that border is moved, in both
 * pieces, to the midpoint of the two pieces' versions of it (mutually nearest, within 1.5 m), so the halves
 * meet exactly. Returns rewritten rings for the pieces that changed.
 */
export function stitchSeams(parts: readonly DrapePart[], metre: number): Map<DrapePart, number[][]> {
  const byId = new Map<string, DrapePart[]>();
  for (const p of parts) {
    if (!p.tile) continue;
    const list = byId.get(p.id);
    if (list) list.push(p);
    else byId.set(p.id, [p]);
  }
  const out = new Map<DrapePart, number[][]>();
  const ringsOf = (p: DrapePart) => {
    let r = out.get(p);
    if (!r) out.set(p, (r = p.rings.map((ring) => ring.slice())));
    return r;
  };
  const tol = STITCH_TOLERANCE_M * metre;
  for (const list of byId.values()) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const [za, xa, ya] = a.tile!.split('/').map(Number);
        const [zb, xb, yb] = b.tile!.split('/').map(Number);
        if (za !== zb) continue;
        const n = 2 ** za;
        let axis: 0 | 1;
        let lim: number;
        if (ya === yb && Math.abs(xa - xb) === 1) [axis, lim] = [0, Math.max(xa, xb) / n];
        else if (xa === xb && Math.abs(ya - yb) === 1) [axis, lim] = [1, Math.max(ya, yb) / n];
        else continue;
        const eps = 1e-6 / n;
        /** [ring, index of x, position along the border] of the piece's vertices on the border. */
        const onBorder = (p: DrapePart) => {
          const v: [number, number, number][] = [];
          p.rings.forEach((r, ri) => {
            for (let k = 0; k < r.length; k += 2) if (Math.abs(r[k + axis] - lim) < eps) v.push([ri, k, r[k + 1 - axis]]);
          });
          return v;
        };
        const va = onBorder(a);
        const vb = onBorder(b);
        const nearest = (v: number, list: [number, number, number][]) => {
          let best: [number, number, number] | null = null;
          for (const w of list) if (!best || Math.abs(w[2] - v) < Math.abs(best[2] - v)) best = w;
          return best;
        };
        for (const A of va) {
          const B = nearest(A[2], vb);
          if (!B || B[2] === A[2] || Math.abs(B[2] - A[2]) > tol || nearest(B[2], va) !== A) continue;
          const mid = (A[2] + B[2]) / 2;
          ringsOf(a)[A[0]][A[1] + 1 - axis] = mid;
          ringsOf(b)[B[0]][B[1] + 1 - axis] = mid;
        }
      }
  }
  return out;
}

function reverseFlat(f: Float64Array): Float64Array {
  const n = f.length / 2;
  const out = new Float64Array(f.length);
  for (let i = 0; i < n; i++) {
    out[2 * i] = f[2 * (n - 1 - i)];
    out[2 * i + 1] = f[2 * (n - 1 - i) + 1];
  }
  return out;
}

/**
 * Merged roof and wall buffers for the parts, in `frame`'s local metres.
 * - Roofs: earcut (holes / courtyards included) at the roof height, UVs from each vertex's mercator position
 *   in the atlas of `range`, so the photo of the roof lands exactly on it; tall buildings fade the photo
 *   into a plain concrete tone (`roofPhotoWeight`).
 * - Walls: one quad per footprint edge, per facade kind, with facade UVs in world metres (12 m per repeat,
 *   centred on each wall; one storey per repeat, counted down from the roof line so every building ends in a
 *   clean slab line) and vertex colours = wall tint × vertical ambient occlusion.
 * - Seam pieces (parts cut to their tile): crossings stitched to their neighbour's (`stitchSeams`); edges
 *   along the tile border are the inside of the split building and get no wall; a wall the seam cut in two
 *   starts its facade at the shared crossing, so the windows carry on across the cut.
 * - Parts lifted off the ground (bridges, overhangs) get an underside.
 */
export function buildDrapeBuffers(parts: readonly DrapePart[], frame: LocalFrame, range: TileRange, tintOf: (p: DrapePart) => RGB): DrapeBuffers {
  const roof = new Acc(true);
  const walls: Record<FacadeKind, Acc> = { plaster: new Acc(false), glass: new Acc(false), industrial: new Acc(false) };
  const picks: PickPart[] = [];
  const ids = new Set<string>();
  const n = 2 ** range.z;
  const aoFoot = AO_GROUND; // vertex colours are linear
  const uvAt = (x: number, y: number): Vec2 => {
    const mx = frame.ox + x * frame.s;
    const my = frame.oy - y * frame.s;
    return [(mx * n - range.xMin) / range.cols, 1 - (my * n - range.yMin) / range.rows];
  };
  const stitched = stitchSeams(parts, frame.s);

  for (const p of parts) {
    // local rings: outer counter-clockwise, holes clockwise
    const rings: Float64Array[] = [];
    const src = stitched.get(p) ?? p.rings;
    for (let r = 0; r < src.length; r++) {
      const m = src[r];
      const k = m.length / 2;
      let xy: Float64Array = new Float64Array(m.length);
      for (let i = 0; i < k; i++) {
        xy[2 * i] = (m[2 * i] - frame.ox) / frame.s;
        xy[2 * i + 1] = (frame.oy - m[2 * i + 1]) / frame.s;
      }
      const a = flatArea(xy);
      if (Math.abs(a) < 0.25) {
        if (r === 0) break;
        continue;
      }
      if (a > 0 !== (r === 0)) xy = reverseFlat(xy);
      rings.push(xy);
    }
    if (!rings.length) continue;
    const { height, base } = p;
    const tint = tintOf(p);
    const lin: RGB = [srgbToLinear(tint[0]), srgbToLinear(tint[1]), srgbToLinear(tint[2])];
    const foot: RGB = [lin[0] * aoFoot, lin[1] * aoFoot, lin[2] * aoFoot];

    // roof
    const photo = roofPhotoWeight(height);
    const tone = ROOF_CONCRETE.map((c, i) => srgbToLinear(c + (tint[i] - c) * 0.3)) as RGB;
    const flat: number[] = [];
    const holes: number[] = [];
    rings.forEach((ring, r) => {
      if (r > 0) holes.push(flat.length / 2);
      for (let i = 0; i < ring.length; i++) flat.push(ring[i]);
    });
    const tris = earcut(flat, holes.length ? holes : undefined, 2);
    const r0 = roof.count;
    for (let i = 0; i < flat.length / 2; i++) {
      const [u, v] = uvAt(flat[2 * i], flat[2 * i + 1]);
      roof.v(flat[2 * i], flat[2 * i + 1], height, 0, 0, 1, u, v, tone, photo);
    }
    const up: number[] = [];
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t];
      let b = tris[t + 1];
      let c = tris[t + 2];
      const cross =
        (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) - (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
      if (cross === 0) continue;
      if (cross < 0) [b, c] = [c, b]; // face up (counter-clockwise seen from above)
      roof.idx.push(r0 + a, r0 + b, r0 + c);
      up.push(a, b, c);
    }

    // walls
    const acc = walls[p.facade];
    const vTop = 1;
    const vFoot = 1 - (height - base) / FLOOR_HEIGHT;
    // the part's tile borders in local metres: x west / east, y north / south
    let seam: number[] | null = null;
    if (p.tile) {
      const t = tileBounds(p.tile);
      seam = [(t.minX - frame.ox) / frame.s, (t.maxX - frame.ox) / frame.s, (frame.oy - t.minY) / frame.s, (frame.oy - t.maxY) / frame.s];
    }
    /** Bit mask of the tile borders the local point lies on (0 if none). */
    const onSeam = (x: number, y: number) =>
      seam
        ? (Math.abs(x - seam[0]) < 1e-3 ? 1 : 0) |
          (Math.abs(x - seam[1]) < 1e-3 ? 2 : 0) |
          (Math.abs(y - seam[2]) < 1e-3 ? 4 : 0) |
          (Math.abs(y - seam[3]) < 1e-3 ? 8 : 0)
        : 0;
    for (const ring of rings) {
      const k = ring.length / 2;
      for (let i = 0; i < k; i++) {
        const j = (i + 1) % k;
        const ax = ring[2 * i];
        const ay = ring[2 * i + 1];
        const bx = ring[2 * j];
        const by = ring[2 * j + 1];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.02) continue;
        const sa = onSeam(ax, ay);
        const sb = onSeam(bx, by);
        if (sa & sb) continue; // along a tile border: the inside of a split building
        const nx = (by - ay) / len;
        const ny = -(bx - ax) / len;
        // centred on the wall; a wall cut by a seam starts its facade at the crossing it shares with the
        // neighbouring piece (u = 0 there in both), so the windows carry on across the cut
        let u0 = 0.5 - len / FACADE_MODULE_M / 2;
        if (sa) u0 = 0;
        else if (sb) u0 = -len / FACADE_MODULE_M;
        const u1 = u0 + len / FACADE_MODULE_M;
        const w0 = acc.count;
        acc.v(ax, ay, base, nx, ny, 0, u0, vFoot, foot);
        acc.v(bx, by, base, nx, ny, 0, u1, vFoot, foot);
        acc.v(bx, by, height, nx, ny, 0, u1, vTop, lin);
        acc.v(ax, ay, height, nx, ny, 0, u0, vTop, lin);
        acc.idx.push(w0, w0 + 1, w0 + 2, w0, w0 + 2, w0 + 3);
      }
    }

    // underside of lifted parts (seen from below / at street level)
    if (base > 0.3 && up.length) {
      const shade: RGB = [lin[0] * 0.5, lin[1] * 0.5, lin[2] * 0.5];
      const u0 = acc.count;
      for (let i = 0; i < flat.length / 2; i++) acc.v(flat[2 * i], flat[2 * i + 1], base, 0, 0, -1, 0.02, 0.02, shade);
      for (let t = 0; t < up.length; t += 3) acc.idx.push(u0 + up[t], u0 + up[t + 2], u0 + up[t + 1]);
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const o = rings[0];
    for (let i = 0; i < o.length; i += 2) {
      minX = Math.min(minX, o[i]);
      maxX = Math.max(maxX, o[i]);
      minY = Math.min(minY, o[i + 1]);
      maxY = Math.max(maxY, o[i + 1]);
    }
    picks.push({ id: p.id, props: p.props, rings, base, height, minX, minY, maxX, maxY });
    ids.add(p.id);
  }
  return {
    roof: roof.build(),
    walls: { plaster: walls.plaster.build(), glass: walls.glass.build(), industrial: walls.industrial.build() },
    picks,
    ids: [...ids],
  };
}

// ---------------------------------------------------------------------------------------------------
// Picking

function pointInRings(x: number, y: number, rings: readonly Float64Array[]): boolean {
  let inside = false;
  for (const r of rings) {
    const k = r.length / 2;
    for (let i = 0, j = k - 1; i < k; j = i++) {
      const xi = r[2 * i];
      const yi = r[2 * i + 1];
      const xj = r[2 * j];
      const yj = r[2 * j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Entry distance (in units of `d`) of the ray into the part's bounding box, or Infinity. */
function rayBox(o: Vec3, d: Vec3, p: PickPart): number {
  const lo = [p.minX, p.minY, p.base];
  const hi = [p.maxX, p.maxY, p.height];
  let t0 = 0;
  let t1 = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-12) {
      if (o[a] < lo[a] || o[a] > hi[a]) return Infinity;
      continue;
    }
    let ta = (lo[a] - o[a]) / d[a];
    let tb = (hi[a] - o[a]) / d[a];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return Infinity;
  }
  return t0;
}

/** Nearest hit (≥ 0, < `limit`) of the ray with the part's roof or walls, or `limit`. */
function rayPart(o: Vec3, d: Vec3, p: PickPart, limit: number): number {
  let best = limit;
  if (Math.abs(d[2]) > 1e-12) {
    const t = (p.height - o[2]) / d[2];
    if (t >= 0 && t < best && pointInRings(o[0] + t * d[0], o[1] + t * d[1], p.rings)) best = t;
  }
  for (const r of p.rings) {
    const k = r.length / 2;
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      const ax = r[2 * i];
      const ay = r[2 * i + 1];
      const ex = r[2 * j] - ax;
      const ey = r[2 * j + 1] - ay;
      const denom = ey * d[0] - ex * d[1];
      if (Math.abs(denom) < 1e-12) continue;
      const t = (ey * (ax - o[0]) - ex * (ay - o[1])) / denom;
      if (t < 0 || t >= best) continue;
      const z = o[2] + t * d[2];
      if (z < p.base || z > p.height) continue;
      const s = ((o[0] + t * d[0] - ax) * ex + (o[1] + t * d[1] - ay) * ey) / (ex * ex + ey * ey);
      if (s < 0 || s > 1) continue;
      best = t;
    }
  }
  return best;
}

/**
 * The camera ray through a screen point (CSS px from the canvas's top-left), in the local frame of
 * `clipToLocal` (the inverse of clip-from-local): origin on the near plane, `d` reaching the far plane.
 */
export function screenRay(clipToLocal: THREE.Matrix4, sx: number, sy: number, width: number, height: number): { o: Vec3; d: Vec3 } | null {
  if (width <= 0 || height <= 0) return null;
  const nx = (sx / width) * 2 - 1;
  const ny = 1 - (sy / height) * 2;
  const near = new THREE.Vector4(nx, ny, -1, 1).applyMatrix4(clipToLocal);
  const far = new THREE.Vector4(nx, ny, 1, 1).applyMatrix4(clipToLocal);
  if (Math.abs(near.w) < 1e-12 || Math.abs(far.w) < 1e-12) return null;
  near.divideScalar(near.w);
  far.divideScalar(far.w);
  return { o: [near.x, near.y, near.z], d: [far.x - near.x, far.y - near.y, far.z - near.z] };
}

/** The first part (roof or wall) along the ray `o + t·d`, t ≥ 0, or null. */
export function raycastParts(parts: readonly PickPart[], o: Vec3, d: Vec3): PickPart | null {
  let best: PickPart | null = null;
  let bestT = Infinity;
  for (const p of parts) {
    if (rayBox(o, d, p) >= bestT) continue;
    const t = rayPart(o, d, p, bestT);
    if (t < bestT) {
      bestT = t;
      best = p;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------
// Procedural facades (painted once per page, uploaded per activation)

const FACADE_W = 512;
const FACADE_H = 256;

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vgrad(c: CanvasRenderingContext2D, y0: number, y1: number, stops: [number, string][]) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  for (const [t, col] of stops) g.addColorStop(t, col);
  return g;
}

/** Warm Bangkok plaster storey: slab line, three recessed windows with frames and sills, an AC unit. */
function paintPlaster(c: CanvasRenderingContext2D) {
  const W = FACADE_W;
  const H = FACADE_H;
  const mx = W / FACADE_MODULE_M;
  const my = H / FLOOR_HEIGHT;
  const rand = mulberry(7);
  c.fillStyle = vgrad(c, 0, H, [
    [0, '#f7f3ec'],
    [1, '#efe9df'],
  ]);
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 2400; i++) {
    c.fillStyle = rand() < 0.5 ? 'rgba(120,104,84,0.05)' : 'rgba(255,255,255,0.07)';
    c.fillRect(rand() * W, rand() * H, 1 + rand() * 2, 1 + rand() * 2);
  }
  // slab edge at the top of the storey (the roof line for the top floor), with its shadow below
  const slab = Math.round(0.26 * my);
  c.fillStyle = '#ddd5c8';
  c.fillRect(0, 0, W, slab);
  c.fillStyle = '#f8f5ef';
  c.fillRect(0, 0, W, 3);
  c.fillStyle = vgrad(c, slab, slab + 12, [
    [0, 'rgba(92,76,60,0.3)'],
    [1, 'rgba(92,76,60,0)'],
  ]);
  c.fillRect(0, slab, W, 12);
  const bays = 3;
  const bw = W / bays;
  const winW = Math.round(1.7 * mx);
  const winTop = Math.round((FLOOR_HEIGHT - 2.3) * my);
  const winBot = Math.round((FLOOR_HEIGHT - 0.85) * my);
  const wh = winBot - winTop;
  for (let i = 0; i < bays; i++) {
    const x0 = Math.round(i * bw + (bw - winW) / 2);
    c.fillStyle = '#cec4b5'; // reveal
    c.fillRect(x0 - 4, winTop - 4, winW + 8, wh + 6);
    c.fillStyle = vgrad(c, winTop, winBot, [
      [0, '#34404c'],
      [0.35, '#556573'],
      [1, '#7e8e9b'],
    ]);
    c.fillRect(x0, winTop, winW, wh);
    c.fillStyle = '#ebe7df'; // aluminium frame, mullion, transom
    c.fillRect(x0, winTop, winW, 3);
    c.fillRect(x0, winBot - 3, winW, 3);
    c.fillRect(x0, winTop, 3, wh);
    c.fillRect(x0 + winW - 3, winTop, 3, wh);
    c.fillRect(Math.round(x0 + winW / 2 - 1.5), winTop, 3, wh);
    c.fillRect(x0, winTop + Math.round(wh * 0.3), winW, 3);
    c.fillStyle = vgrad(c, winTop, winTop + 14, [
      [0, 'rgba(18,22,28,0.5)'],
      [1, 'rgba(18,22,28,0)'],
    ]);
    c.fillRect(x0 + 3, winTop + 3, winW - 6, 14);
    c.fillStyle = '#f7f3ec'; // sill and its drip shadow
    c.fillRect(x0 - 6, winBot, winW + 12, 5);
    c.fillStyle = 'rgba(80,68,54,0.28)';
    c.fillRect(x0 - 6, winBot + 5, winW + 12, 4);
  }
  // air-conditioner condenser beside the middle window
  const acW = Math.round(0.8 * mx);
  const acH = Math.round(0.55 * my);
  const acX = Math.round(bw + (bw + winW) / 2 + 10);
  const acY = winBot - acH;
  c.fillStyle = '#dadbd7';
  c.fillRect(acX, acY, acW, acH);
  c.fillStyle = '#b8bab6';
  for (let y = acY + 5; y < acY + acH - 3; y += 5) c.fillRect(acX + 4, y, acW - 8, 2);
  c.fillStyle = 'rgba(70,60,50,0.24)';
  c.fillRect(acX, acY + acH, acW, 3);
}

/** Light blue-grey glass curtain wall: spandrel band at the slab, 1.5 m mullions, soft sky reflections. */
function paintGlass(c: CanvasRenderingContext2D) {
  const W = FACADE_W;
  const H = FACADE_H;
  const my = H / FLOOR_HEIGHT;
  const rand = mulberry(11);
  const spandrel = Math.round(0.85 * my);
  const panels = 8;
  const pw = W / panels;
  for (let i = 0; i < panels; i++) {
    const d = Math.round((rand() - 0.5) * 12);
    const tone = (r: number, g: number, b: number) => `rgb(${r + d},${g + d},${b + d})`;
    c.fillStyle = vgrad(c, spandrel, H, [
      [0, tone(64, 96, 116)],
      [0.55, tone(92, 126, 144)],
      [1, tone(124, 154, 170)],
    ]);
    c.fillRect(Math.floor(i * pw), spandrel, Math.ceil(pw), H - spandrel);
  }
  c.save();
  c.globalAlpha = 0.13;
  c.fillStyle = '#ffffff';
  for (let k = 0; k < 3; k++) {
    const x0 = rand() * W;
    for (const off of [0, -W]) {
      c.beginPath();
      c.moveTo(x0 + off, H);
      c.lineTo(x0 + off + 46, H);
      c.lineTo(x0 + off + 136, spandrel);
      c.lineTo(x0 + off + 90, spandrel);
      c.closePath();
      c.fill();
    }
  }
  c.restore();
  c.fillStyle = vgrad(c, 0, spandrel, [
    [0, '#dde2e6'],
    [1, '#c3cbd1'],
  ]);
  c.fillRect(0, 0, W, spandrel);
  c.fillStyle = '#eff3f6';
  c.fillRect(0, 0, W, 3);
  c.fillStyle = 'rgba(38,52,68,0.28)';
  c.fillRect(0, spandrel, W, 3);
  for (let i = 0; i <= panels; i++) {
    const x = Math.round(i * pw);
    c.fillStyle = '#e7ecf0';
    c.fillRect(x - 2, 0, 4, H);
    c.fillStyle = 'rgba(38,52,68,0.18)';
    c.fillRect(x + 2, spandrel, 2, H - spandrel);
  }
}

/** Clean light industrial cladding: ribbed metal panels with a cap flashing at the top. */
function paintIndustrial(c: CanvasRenderingContext2D) {
  const W = FACADE_W;
  const H = FACADE_H;
  c.fillStyle = vgrad(c, 0, H, [
    [0, '#e7e9e8'],
    [1, '#dcdfde'],
  ]);
  c.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += 16) {
    c.fillStyle = '#f4f5f4';
    c.fillRect(x, 0, 3, H);
    c.fillStyle = '#c6caca';
    c.fillRect(x + 3, 0, 2, H);
  }
  c.fillStyle = '#d2d6d6';
  c.fillRect(0, 0, W, 12);
  c.fillStyle = '#f6f7f7';
  c.fillRect(0, 0, W, 3);
  c.fillStyle = 'rgba(60,66,70,0.22)';
  c.fillRect(0, 12, W, 4);
  c.fillStyle = '#c2c6c6';
  c.fillRect(0, H - 2, W, 2);
}

const facadeCanvases = new Map<FacadeKind, HTMLCanvasElement>();

function facadeCanvas(kind: FacadeKind): HTMLCanvasElement {
  let cv = facadeCanvases.get(kind);
  if (cv) return cv;
  cv = document.createElement('canvas');
  cv.width = FACADE_W;
  cv.height = FACADE_H;
  const c = cv.getContext('2d')!;
  if (kind === 'plaster') paintPlaster(c);
  else if (kind === 'glass') paintGlass(c);
  else paintIndustrial(c);
  facadeCanvases.set(kind, cv);
  return cv;
}

// ---------------------------------------------------------------------------------------------------
// Esri tiles (module-level LRU: survives theme switches)

const imageCache = new Map<string, HTMLImageElement>();
const imageLoads = new Map<string, Promise<HTMLImageElement | null>>();

function loadTileImage(z: number, x: number, y: number): Promise<HTMLImageElement | null> {
  const key = `${z}/${x}/${y}`;
  const hit = imageCache.get(key);
  if (hit) {
    imageCache.delete(key);
    imageCache.set(key, hit);
    return Promise.resolve(hit);
  }
  const pending = imageLoads.get(key);
  if (pending) return pending;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      imageCache.set(key, img);
      while (imageCache.size > IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value!);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = esriTileUrl(z, x, y);
  }).finally(() => imageLoads.delete(key));
  imageLoads.set(key, p);
  return p;
}

/** Every tile of the range (null where it failed), or what has arrived by the timeout. */
async function loadRangeImages(range: TileRange): Promise<Map<string, HTMLImageElement | null>> {
  const out = new Map<string, HTMLImageElement | null>();
  const jobs: Promise<void>[] = [];
  for (let y = range.yMin; y <= range.yMax; y++)
    for (let x = range.xMin; x <= range.xMax; x++) {
      const key = `${x}/${y}`;
      out.set(key, null);
      jobs.push(loadTileImage(range.z, x, y).then((img) => void out.set(key, img)));
    }
  let timer = 0;
  await Promise.race([Promise.all(jobs), new Promise<void>((r) => (timer = window.setTimeout(r, TILE_TIMEOUT_MS)))]);
  clearTimeout(timer);
  return new Map(out);
}

interface Atlas {
  range: TileRange;
  key: string;
  frame: LocalFrame;
  pixels: Uint8ClampedArray | null;
  texture: THREE.CanvasTexture;
  /** Wall tints per building id, sampled once per atlas. */
  tints: Map<string, RGB>;
}

function createAtlas(range: TileRange, images: Map<string, HTMLImageElement | null>, anisotropy: number): Atlas {
  const canvas = document.createElement('canvas');
  canvas.width = range.cols * TILE_PX;
  canvas.height = range.rows * TILE_PX;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#8e8a80'; // neutral roof where a tile is missing
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [key, img] of images) {
    if (!img) continue;
    const [x, y] = key.split('/').map(Number);
    ctx.drawImage(img, (x - range.xMin) * TILE_PX, (y - range.yMin) * TILE_PX, TILE_PX, TILE_PX);
  }
  let pixels: Uint8ClampedArray | null = null;
  try {
    pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  } catch {
    pixels = null; // tainted (no CORS): walls fall back to the neutral tint
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  const b = rangeBounds(range);
  const oy = (b.minY + b.maxY) / 2;
  return {
    range,
    key: rangeKey(range),
    frame: { ox: (b.minX + b.maxX) / 2, oy, s: mercatorPerMetre(oy) },
    pixels,
    texture,
    tints: new Map(),
  };
}

// ---------------------------------------------------------------------------------------------------
// Overture tiles as MapLibre hands them over

/** Tiles remembered from `sourcedata` (cheap references; MapLibre frees their data when it drops them). */
const TILE_REF_MAX = 512;

/** The part of MapLibre's `Tile` (on `sourcedata` events) used to read one tile's features. */
interface LoadedTile {
  hasData(): boolean;
  querySourceFeatures(result: GeoJSONFeature[], params: { sourceLayer: string }): void;
}

const isLoadedTile = (t: unknown): t is LoadedTile =>
  !!t && typeof (t as LoadedTile).querySourceFeatures === 'function' && typeof (t as LoadedTile).hasData === 'function';

/** The building features of a loaded tile, or null if MapLibre no longer holds its data. */
function readTile(tile: LoadedTile): GeoJSONFeature[] | null {
  if (!tile.hasData()) return null;
  const feats: GeoJSONFeature[] = [];
  try {
    tile.querySourceFeatures(feats, { sourceLayer: SOURCE_LAYER });
  } catch {
    return null;
  }
  return feats;
}

/** The buildings of tile `key` (`z/x/y`) from its features; only those with an id (the native layers hide by id). */
function buildingsOfTile(key: string, feats: readonly GeoJSONFeature[]): TileBuilding[] {
  const out: TileBuilding[] = [];
  for (const f of feats) {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    if (p.id == null || p.id === '') continue;
    const parts: DrapePart[] = [];
    partsFromFeature(String(p.id), p, f.geometry, parts);
    if (parts.length) out.push(tileBuilding(String(p.id), parts, key));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// The layer

/**
 * Lighting: the roofs are photos that already hold Bangkok's sun, so they take most of their colour from
 * the emissive photo (true to colour, never muddy) and a little from the lights; the walls take the full sun
 * (the proposed building's satellite sun, from the south-west), a clear-sky fill and a cool rim, scaled by
 * `WALL_GAIN` so plaster reads as sunlit plaster.
 */
const ROOF_EMISSIVE = 0.55;
const HEMI = { sky: 0xf2f6ff, ground: 0x9a9384, intensity: 0.85 };
const SUN = { color: 0xfff3e2, intensity: 0.75, dir: [-0.45, -0.6, 1.3] as Vec3 };
const RIM = { color: 0xd6e6ff, intensity: 0.18, dir: [0.7, 0.8, 0.45] as Vec3 };
const WALL_GAIN = 4.0;

/**
 * Roof shader tweak: mix the atlas photo (diffuse and emissive alike) towards the per-vertex plain roof
 * tone by the per-vertex photo weight, so tall buildings' roofs fade from the displaced photo to concrete
 * within the same single draw call.
 */
function blendRoofTone(shader: { vertexShader: string; fragmentShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 roofTone;\nattribute float roofPhoto;\nvarying vec3 vRoofTone;\nvarying float vRoofPhoto;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoofTone = roofTone;\nvRoofPhoto = roofPhoto;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRoofTone;\nvarying float vRoofPhoto;')
    .replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\ndiffuseColor.rgb = mix( vRoofTone, diffuseColor.rgb, vRoofPhoto );\ntotalEmissiveRadiance = mix( vRoofTone * emissive, totalEmissiveRadiance, vRoofPhoto );',
    );
}

export interface SatelliteBuildingsOptions {
  /** The ids drawn by the layer changed: leave them out of the native extrusions. */
  onTexturedIdsChange?(ids: readonly string[]): void;
}

export interface SatelliteBuildingsStats {
  active: boolean;
  atlas: string | null;
  parts: number;
  ids: number;
  meshes: number;
  triangles: number;
  geometries: number;
  textures: number;
  cachedTiles: number;
}

/**
 * MapLibre custom layer (3D, shares the depth buffer) drawing the satellite-draped context buildings. Add it
 * after the Overture building layers and before the `three-layer`; call `deactivate()` when the basemap
 * leaves satellite (a `setStyle` swap drops custom layers without calling `onRemove`) and `dispose()` when
 * the map goes away.
 */
export class SatelliteBuildingsLayer implements CustomLayerInterface {
  readonly id = SAT_BUILDINGS_LAYER_ID;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private renderer: THREE.WebGLRenderer | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private map: MLMap | null = null;
  private model = new THREE.Matrix4();
  private mvp = new THREE.Matrix4();
  private mvpInv = new THREE.Matrix4();
  private hasFrame = false;

  private roofMat: THREE.MeshLambertMaterial | null = null;
  private wallMats: Partial<Record<FacadeKind, THREE.MeshLambertMaterial>> = {};
  private facadeTex: Partial<Record<FacadeKind, THREE.CanvasTexture>> = {};
  private meshes: THREE.Mesh[] = [];
  private atlas: Atlas | null = null;
  private candidates: DrapePart[] = [];
  private picks: PickPart[] = [];
  private textured: string[] = [];

  private demolished = new Set<string>();
  private highlights: CollisionHighlights = NO_HIGHLIGHTS;
  /** Decoded buildings per tile key `z/x/y` (tile data never changes), most recently used last. */
  private tileParts = new Map<string, TileBuilding[]>();
  /** The building tiles MapLibre announced as loaded, to decode one tile at a time when it is needed. */
  private tileRefs = new Map<string, LoadedTile>();
  /** The area being draped (the atlas, mercator), to tell which arriving tiles matter. */
  private window: Bounds | null = null;
  /** The building-tile zoom the drape was last read from (kept on a coverage tie, to avoid churn). */
  private tileZoom: number | null = null;
  private timer = 0;
  private highlightTimer = 0;
  private generation = 0;

  constructor(private opts: SatelliteBuildingsOptions = {}) {
    const hemi = new THREE.HemisphereLight(HEMI.sky, HEMI.ground, HEMI.intensity);
    hemi.position.set(0, 0, 1); // sky overhead (local z is up)
    const sun = new THREE.DirectionalLight(SUN.color, SUN.intensity);
    sun.position.set(...SUN.dir);
    const rim = new THREE.DirectionalLight(RIM.color, RIM.intensity);
    rim.position.set(...RIM.dir);
    this.scene.add(hemi, sun, rim);
  }

  // --- MapLibre lifecycle

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (this.map && this.map !== map) this.deactivate();
    this.map = map;
    // One renderer per GL context, kept across visits: three.js (r187) never frees the framebuffers and
    // placeholder textures a WebGLRenderer creates when it is built, so a renderer per visit would leak them.
    if (!this.renderer || this.gl !== gl) {
      this.releaseScene();
      this.renderer?.dispose();
      this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
      this.renderer.autoClear = false;
      this.gl = gl as WebGL2RenderingContext;
    }
    map.on('moveend', this.onMoveEnd);
    map.on('sourcedata', this.onSourceData);
    this.schedule(0);
  }

  onRemove() {
    this.deactivate();
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, options: CustomRenderMethodInput) {
    this.mvp.fromArray(options.defaultProjectionData.mainMatrix as unknown as number[]).multiply(this.model);
    this.mvpInv.copy(this.mvp).invert();
    this.hasFrame = true;
    const r = this.renderer;
    if (!r || !this.meshes.length) return;
    this.camera.projectionMatrix.copy(this.mvp);
    this.camera.projectionMatrixInverse.copy(this.mvpInv);
    r.resetState();
    r.render(this.scene, this.camera);
    r.resetState();
  }

  /**
   * Stop drawing and free the scene's GPU resources (meshes, atlas, materials, facades): the basemap left
   * satellite. The ids drawn so far are handed back to the native extrusions. The renderer stays for the
   * next visit on the same context; `dispose()` releases it.
   */
  deactivate() {
    clearTimeout(this.timer);
    clearTimeout(this.highlightTimer);
    this.timer = this.highlightTimer = 0;
    this.generation++;
    if (this.map) {
      this.map.off('moveend', this.onMoveEnd);
      this.map.off('sourcedata', this.onSourceData);
    }
    this.releaseScene();
    this.candidates = [];
    this.picks = [];
    this.tileParts.clear();
    this.tileRefs.clear();
    this.window = null;
    this.tileZoom = null;
    this.hasFrame = false;
    this.map = null;
    this.setTextured([]);
  }

  /** The map is going away: deactivate and release the renderer as well. */
  dispose() {
    this.deactivate();
    this.renderer?.dispose();
    this.renderer = null;
    this.gl = null;
  }

  // --- state from the app

  /** Demolished buildings vanish at once (the demolition replica takes their place). */
  setDemolished(ids: readonly string[]) {
    const next = new Set(ids);
    if (next.size === this.demolished.size && [...next].every((id) => this.demolished.has(id))) return;
    this.demolished = next;
    this.rebuild();
  }

  /**
   * Highlighted (on-site, nearby, hovered) buildings are left to MapLibre's collision layers. Debounced, so
   * the native highlight has been laid out by the time the draped model steps aside.
   */
  setHighlights(h: CollisionHighlights) {
    this.highlights = h;
    clearTimeout(this.highlightTimer);
    this.highlightTimer = window.setTimeout(() => {
      this.highlightTimer = 0;
      this.rebuild();
    }, REFRESH_DEBOUNCE_MS);
  }

  /** Ids currently drawn by this layer. */
  texturedIds(): readonly string[] {
    return this.textured;
  }

  /**
   * Properties of the draped building under a screen point (CSS px from the canvas's top-left corner), by
   * casting a ray through the last frame's camera against the roofs and walls; null if none.
   */
  pickBuilding(screenX: number, screenY: number, canvasWidth: number, canvasHeight: number): Record<string, unknown> | null {
    if (!this.hasFrame || !this.picks.length) return null;
    const ray = screenRay(this.mvpInv, screenX, screenY, canvasWidth, canvasHeight);
    return ray ? (raycastParts(this.picks, ray.o, ray.d)?.props ?? null) : null;
  }

  stats(): SatelliteBuildingsStats {
    const info = this.renderer?.info.memory;
    return {
      active: !!this.map,
      atlas: this.atlas?.key ?? null,
      parts: this.picks.length,
      ids: this.textured.length,
      meshes: this.meshes.length,
      triangles: this.meshes.reduce((s, m) => s + (m.geometry.index?.count ?? 0) / 3, 0),
      geometries: info?.geometries ?? 0,
      textures: info?.textures ?? 0,
      cachedTiles: this.tileParts.size,
    };
  }

  // --- refresh

  private onMoveEnd = () => this.schedule();

  private onSourceData = (e: MapSourceDataEvent) => {
    if (e.sourceId !== SOURCE_ID || !e.coord) return;
    const c = e.coord.canonical;
    const key = `${c.z}/${c.x}/${c.y}`;
    if (isLoadedTile(e.tile)) {
      this.tileRefs.delete(key);
      this.tileRefs.set(key, e.tile);
      while (this.tileRefs.size > TILE_REF_MAX) this.tileRefs.delete(this.tileRefs.keys().next().value!);
    }
    // A reload after a filter change (already decoded) or a tile away from the atlas: nothing to do.
    if (!this.tileParts.has(key) && this.window && overlapArea(tileBounds(key), this.window) > 0) this.schedule();
  };

  private schedule(delay = REFRESH_DEBOUNCE_MS) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      void this.refresh();
    }, delay);
  }

  private async refresh() {
    const map = this.map;
    const renderer = this.renderer;
    if (!map || !renderer) return;
    if (map.isMoving()) return; // `moveend` brings us back
    const gen = ++this.generation;
    const zoom = map.getZoom();
    if (zoom < MIN_DRAPE_ZOOM || !map.getSource(SOURCE_ID)) {
      this.window = null;
      this.clearDrape();
      return;
    }
    const c = map.getCenter();
    const range = tileRangeForCenter([c.lng, c.lat], atlasZoomFor(zoom), ATLAS_HALF_SPAN);
    const bounds = rangeBounds(range);
    this.window = bounds;
    let atlas = this.atlas?.key === rangeKey(range) ? this.atlas : null;
    if (!atlas) {
      const images = await loadRangeImages(range);
      if (gen !== this.generation || this.map !== map || this.renderer !== renderer) return;
      atlas = createAtlas(range, images, renderer.capabilities.getMaxAnisotropy());
    }
    const { parts, tiles } = this.partsFor(map, bounds);
    const sel = selectDrapeParts(parts, {
      bounds,
      center: [atlas.frame.ox, atlas.frame.oy],
      radius: DRAPE_RADIUS_M * atlas.frame.s,
      maxParts: MAX_DRAPED_PARTS,
      tiles,
    });
    const same = atlas === this.atlas && sel.length === this.candidates.length && sel.every((p, i) => p === this.candidates[i]);
    if (same) return;
    if (atlas !== this.atlas) {
      const old = this.atlas;
      this.atlas = atlas;
      if (this.roofMat) {
        this.roofMat.map = this.roofMat.emissiveMap = atlas.texture;
        this.roofMat.needsUpdate = true;
      }
      old?.texture.dispose();
    }
    this.candidates = sel;
    this.rebuild();
  }

  /**
   * Parts (`assembleParts`) from the building tiles over the atlas `window`, all at one tile zoom: the one
   * covering the window best (`chooseTileZoom`). A tile is decoded once (its data never changes), from
   * the tile MapLibre handed over when it loaded; if no tile was ever handed over (they loaded before the
   * layer was listening), from one `querySourceFeatures` over every loaded tile. A tile still loading is
   * picked up when its `sourcedata` event arrives; until then the buildings it may hold a piece of stay
   * native (`selectDrapeParts` with `tiles`).
   */
  private partsFor(map: MLMap, window: Bounds): { parts: DrapePart[]; tiles: Set<string> } {
    const over = (k: string) => overlapArea(tileBounds(k), window) > 0;
    const avail = new Set<string>();
    for (const k of this.tileParts.keys()) if (over(k)) avail.add(k);
    for (const [k, t] of this.tileRefs) if (!avail.has(k) && over(k) && t.hasData()) avail.add(k);
    let queried: Map<string, GeoJSONFeature[]> | null = null;
    if (!avail.size && !this.tileRefs.size) {
      queried = new Map();
      let feats: GeoJSONFeature[] = [];
      try {
        feats = map.querySourceFeatures(SOURCE_ID, { sourceLayer: SOURCE_LAYER });
      } catch {
        /* source gone mid-swap */
      }
      for (const f of feats) {
        const key = `${f._z}/${f._x}/${f._y}`;
        if (!over(key)) continue;
        const list = queried.get(key);
        if (list) list.push(f);
        else queried.set(key, [f]);
        avail.add(key);
      }
    }
    const z = chooseTileZoom(avail, window, this.tileZoom);
    const tiles = new Set<string>();
    const buildings: TileBuilding[] = [];
    if (z == null) return { parts: [], tiles };
    this.tileZoom = z;
    const prefix = `${z}/`;
    for (const k of avail) {
      if (!k.startsWith(prefix)) continue;
      let list = this.tileParts.get(k);
      if (!list) {
        const ref = this.tileRefs.get(k);
        const feats = queried?.get(k) ?? (ref ? readTile(ref) : null);
        if (!feats) continue;
        list = buildingsOfTile(k, feats);
      }
      this.tileParts.delete(k); // most recently used last
      this.tileParts.set(k, list);
      tiles.add(k);
      for (const b of list) buildings.push(b);
    }
    for (const k of this.tileParts.keys()) {
      if (this.tileParts.size <= PART_TILE_CACHE_MAX) break;
      if (!tiles.has(k)) this.tileParts.delete(k);
    }
    for (const [k, t] of this.tileRefs) if (!t.hasData()) this.tileRefs.delete(k); // MapLibre dropped it
    return { parts: assembleParts(buildings), tiles };
  }

  // --- meshes

  private ensureMaterials() {
    const r = this.renderer;
    if (!r || this.roofMat) return;
    const aniso = r.capabilities.getMaxAnisotropy();
    const offset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
    this.roofMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: ROOF_EMISSIVE,
      map: this.atlas?.texture ?? null,
      emissiveMap: this.atlas?.texture ?? null,
      ...offset,
    });
    this.roofMat.onBeforeCompile = blendRoofTone;
    for (const kind of FACADE_KINDS) {
      const t = new THREE.CanvasTexture(facadeCanvas(kind));
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = aniso;
      this.facadeTex[kind] = t;
      this.wallMats[kind] = new THREE.MeshLambertMaterial({
        color: new THREE.Color(WALL_GAIN, WALL_GAIN, WALL_GAIN),
        map: t,
        vertexColors: true,
        ...offset,
      });
    }
  }

  /** Rebuild the merged meshes from the candidates, leaving out demolished and highlighted buildings. */
  private rebuild() {
    const atlas = this.atlas;
    if (!this.map || !this.renderer || !atlas) return;
    this.ensureMaterials();
    const h = this.highlights;
    const skip = new Set<string>([...this.demolished, ...h.onSiteIds, ...h.nearbyIds]);
    if (h.hoveredId != null) skip.add(h.hoveredId);
    const parts = this.candidates.filter((p) => !skip.has(p.id));
    const byId = new Map<string, DrapePart[]>();
    for (const p of parts) {
      const list = byId.get(p.id);
      if (list) list.push(p);
      else byId.set(p.id, [p]);
    }
    const tintOf = (p: DrapePart) => {
      let t = atlas.tints.get(p.id);
      if (!t) {
        t = wallTint(sampleRoofColour(byId.get(p.id) ?? [p], atlas.range, atlas.pixels), p.facade);
        atlas.tints.set(p.id, t);
      }
      return t;
    };
    const bufs = buildDrapeBuffers(parts, atlas.frame, atlas.range, tintOf);
    this.clearMeshes();
    const add = (b: MeshBuffers | null, mat: THREE.Material | null | undefined, name: string) => {
      if (!b || !mat) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(b.normal, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2));
      if (b.color) g.setAttribute('color', new THREE.BufferAttribute(b.color, 3));
      if (b.tone) g.setAttribute('roofTone', new THREE.BufferAttribute(b.tone, 3));
      if (b.photo) g.setAttribute('roofPhoto', new THREE.BufferAttribute(b.photo, 1));
      g.setIndex(new THREE.BufferAttribute(b.index, 1));
      const m = new THREE.Mesh(g, mat);
      m.name = name;
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      this.scene.add(m);
      this.meshes.push(m);
    };
    add(bufs.roof, this.roofMat, 'sat-roofs');
    for (const kind of FACADE_KINDS) add(bufs.walls[kind], this.wallMats[kind], `sat-walls-${kind}`);
    const { ox, oy, s } = atlas.frame;
    this.model.makeTranslation(ox, oy, 0).scale(new THREE.Vector3(s, -s, s));
    this.picks = bufs.picks;
    this.setTextured(bufs.ids);
    this.map.triggerRepaint();
  }

  private clearMeshes() {
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.meshes = [];
  }

  /** Nothing to drape (zoomed out): drop meshes and atlas, give every building back to the native layers. */
  private clearDrape() {
    this.clearMeshes();
    this.atlas?.texture.dispose();
    this.atlas = null;
    if (this.roofMat) {
      this.roofMat.map = this.roofMat.emissiveMap = null;
      this.roofMat.needsUpdate = true;
    }
    this.candidates = [];
    this.picks = [];
    this.setTextured([]);
    this.map?.triggerRepaint();
  }

  private releaseScene() {
    this.clearMeshes();
    this.atlas?.texture.dispose();
    this.atlas = null;
    this.roofMat?.dispose();
    this.roofMat = null;
    for (const kind of FACADE_KINDS) {
      this.wallMats[kind]?.dispose();
      this.facadeTex[kind]?.dispose();
    }
    this.wallMats = {};
    this.facadeTex = {};
  }

  private setTextured(ids: string[]) {
    const prev = this.textured;
    if (prev.length === ids.length) {
      const had = new Set(prev);
      if (ids.every((id) => had.has(id))) return;
    }
    this.textured = ids;
    this.opts.onTexturedIdsChange?.(ids);
  }
}
