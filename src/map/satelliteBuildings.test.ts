import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MercatorCoordinate } from 'maplibre-gl';
import {
  AO_GROUND,
  ATLAS_HALF_SPAN,
  assembleParts,
  atlasZoomFor,
  buildDrapeBuffers,
  chooseTileZoom,
  clipPartToTile,
  clipRing,
  dedupeParts,
  facadeKindFor,
  lngLatToMercator,
  mercatorPerMetre,
  mercatorToAtlasUV,
  overlapArea,
  partsFromFeature,
  raycastParts,
  rangeBounds,
  reachesMissingTile,
  roofPhotoWeight,
  stitchSeams,
  tileBuilding,
  SAT_BUILDINGS_LAYER_ID,
  SatelliteBuildingsLayer,
  sampleRoofColour,
  screenRay,
  selectDrapeParts,
  tileRangeForCenter,
  tileBounds,
  TILE_PX,
  wallTint,
  type DrapePart,
  type LocalFrame,
  type RGB,
  type TileRange,
  type Vec2,
} from './satelliteBuildings';

/** BTS Bearing example site. */
const SITE: Vec2 = [100.6023, 13.6637];
const M_LAT = 1 / 111320; // degrees of latitude per metre (near enough for test fixtures)
const M_LNG = M_LAT / Math.cos((SITE[1] * Math.PI) / 180);

/** Axis-aligned rectangle (counter-clockwise lng/lat ring, closed) offset (dx, dy) m from SITE. */
const rect = (dx: number, dy: number, w: number, h: number, cw = false): number[][] => {
  const [x0, y0] = [SITE[0] + dx * M_LNG, SITE[1] + dy * M_LAT];
  const [x1, y1] = [x0 + w * M_LNG, y0 + h * M_LAT];
  const r = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  if (cw) r.reverse();
  return [...r, r[0]];
};

const parts = (id: string, coordinates: number[][][], props: Record<string, unknown> = {}): DrapePart[] => {
  const out: DrapePart[] = [];
  partsFromFeature(id, { id, ...props }, { type: 'Polygon', coordinates }, out);
  return out;
};

const RANGE = tileRangeForCenter(SITE, 18, ATLAS_HALF_SPAN);
const frameOf = (r: TileRange): LocalFrame => {
  const b = rangeBounds(r);
  const oy = (b.minY + b.maxY) / 2;
  return { ox: (b.minX + b.maxX) / 2, oy, s: mercatorPerMetre(oy) };
};
const FRAME = frameOf(RANGE);
const GREY: RGB = [0.8, 0.8, 0.8];
const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

describe('tile and atlas math', () => {
  it('projects lng/lat to Web Mercator exactly like MapLibre', () => {
    for (const [lng, lat] of [SITE, [0, 0], [-122.4, 37.8], [151.2, -33.9]] as Vec2[]) {
      const mc = MercatorCoordinate.fromLngLat([lng, lat]);
      const [x, y] = lngLatToMercator(lng, lat);
      expect(x).toBeCloseTo(mc.x, 14);
      expect(y).toBeCloseTo(mc.y, 14);
    }
    expect(lngLatToMercator(-180, 85.06)).toEqual([0, expect.closeTo(0, 6)]);
    expect(lngLatToMercator(180, -85.06)[1]).toBeCloseTo(1, 6);
  });

  it('builds a 5 × 5 window of z18 tiles around the tile holding the centre', () => {
    const [mx, my] = lngLatToMercator(...SITE);
    const n = 2 ** 18;
    expect(RANGE).toMatchObject({ z: 18, cols: 5, rows: 5 });
    expect(RANGE.xMin + 2).toBe(Math.floor(mx * n));
    expect(RANGE.yMin + 2).toBe(Math.floor(my * n));
    expect(RANGE.xMax - RANGE.xMin).toBe(4);
    // ~0.58 m per pixel in Bangkok: the window spans ~750 m
    const b = rangeBounds(RANGE);
    expect((b.maxX - b.minX) / FRAME.s).toBeGreaterThan(700);
    expect((b.maxX - b.minX) / FRAME.s / (5 * TILE_PX)).toBeCloseTo(0.58, 1);
  });

  it('clamps the window at the edge of the world', () => {
    const r = tileRangeForCenter([-180, 85], 3, 2);
    expect(r).toMatchObject({ xMin: 0, yMin: 0, xMax: 2, yMax: 2, cols: 3, rows: 3 });
  });

  it('maps the atlas corners to flipY texture space: north-west (0, 1), south-east (1, 0)', () => {
    const b = rangeBounds(RANGE);
    expect(mercatorToAtlasUV(b.minX, b.minY, RANGE)).toEqual([0, 1]);
    expect(mercatorToAtlasUV(b.maxX, b.minY, RANGE)).toEqual([1, 1]);
    expect(mercatorToAtlasUV(b.minX, b.maxY, RANGE)).toEqual([0, 0]);
    expect(mercatorToAtlasUV(b.maxX, b.maxY, RANGE)).toEqual([1, 0]);
    // the north-west corner of the centre tile is two tiles in from the west and north edges
    const n = 2 ** 18;
    const [u, v] = mercatorToAtlasUV((RANGE.xMin + 2) / n, (RANGE.yMin + 2) / n, RANGE);
    expect(u).toBeCloseTo(0.4, 12);
    expect(v).toBeCloseTo(0.6, 12);
    // going north raises v, going east raises u
    const [mx, my] = lngLatToMercator(...SITE);
    const [u0, v0] = mercatorToAtlasUV(mx, my, RANGE);
    const [u1, v1] = mercatorToAtlasUV(...lngLatToMercator(SITE[0] + 10 * M_LNG, SITE[1] + 10 * M_LAT), RANGE);
    expect(u1).toBeGreaterThan(u0);
    expect(v1).toBeGreaterThan(v0);
  });

  it('uses z18 imagery from map zoom 15.8 and z17 below', () => {
    expect(atlasZoomFor(15.79)).toBe(17);
    expect(atlasZoomFor(15.8)).toBe(18);
    expect(atlasZoomFor(19)).toBe(18);
  });

  it('gives tile bounds and overlaps', () => {
    expect(tileBounds('2/1/3')).toEqual({ minX: 0.25, minY: 0.75, maxX: 0.5, maxY: 1 });
    expect(overlapArea(tileBounds('1/0/0'), { minX: 0.25, minY: 0.25, maxX: 0.75, maxY: 0.75 })).toBeCloseTo(0.0625, 12);
    expect(overlapArea(tileBounds('1/0/0'), tileBounds('1/1/0'))).toBe(0); // sharing an edge is no overlap
  });

  it('drapes from the building-tile zoom that covers the atlas best, finer or current on a tie', () => {
    // the window: the north-west quarter of tile 16/0/0, i.e. exactly tile 17/0/0
    const win = tileBounds('17/0/0');
    expect(chooseTileZoom(['16/0/0', '17/0/0'], win)).toBe(17);
    expect(chooseTileZoom(['16/0/0', '17/0/0'], win, 16)).toBe(16);
    // half covered at 18 (two of the four z18 tiles) loses to a full z16 parent
    expect(chooseTileZoom(['16/0/0', '18/0/0', '18/1/0'], win)).toBe(16);
    expect(chooseTileZoom(['18/0/0', '18/1/0', '18/0/1', '18/1/1', '16/0/0'], win)).toBe(18);
    // tiles beside the window (sharing an edge) do not count
    expect(chooseTileZoom(['17/1/0', '17/0/1'], win)).toBeNull();
    expect(chooseTileZoom([], win)).toBeNull();
  });
});

describe('tile seams', () => {
  const [mx, my] = lngLatToMercator(...SITE);
  const n = 2 ** 17;
  const tx = Math.floor(mx * n);
  const ty = Math.floor(my * n);
  const A = `17/${tx}/${ty}`;
  const B = `17/${tx + 1}/${ty}`;
  const seamX = (tx + 1) / n;
  const s = mercatorPerMetre(my);
  const midY = (ty + 0.5) / n;
  /** Lng/lat ring of the mercator box [x0, x1] × [y0, y1]. */
  const box = (x0: number, y0: number, x1: number, y1: number): number[][] => {
    const ll = (x: number, y: number) => {
      const p = new MercatorCoordinate(x, y, 0).toLngLat();
      return [p.lng, p.lat];
    };
    const r = [ll(x0, y1), ll(x1, y1), ll(x1, y0), ll(x0, y0)];
    return [...r, r[0]];
  };
  /** A 16 × 10 m building straddling the A | B seam (10 m in A, 6 m in B), as each tile's buffer holds it. */
  const straddler = parts('straddle', [box(seamX - 10 * s, midY - 5 * s, seamX + 6 * s, midY + 5 * s)], { height: 12 });
  const area = (r: readonly number[]) => {
    let a = 0;
    for (let i = 0, j = r.length / 2 - 1; i < r.length / 2; j = i++) a += r[2 * j] * r[2 * i + 1] - r[2 * i] * r[2 * j + 1];
    return Math.abs(a / 2) / (s * s);
  };

  it('clips rings to a box, with new vertices exactly on its edge', () => {
    const t = tileBounds(A);
    const d = (t.maxX - t.minX) / 10;
    const sq = [t.maxX - d, t.minY + d, t.maxX + d, t.minY + d, t.maxX + d, t.minY + 3 * d, t.maxX - d, t.minY + 3 * d];
    const cut = clipRing(sq, t);
    expect(cut).toHaveLength(8);
    const num = (a: number, b: number) => a - b;
    expect(cut.filter((_, i) => i % 2 === 0).sort(num)).toEqual([t.maxX - d, t.maxX - d, t.maxX, t.maxX]);
    const tri = [t.minX + d, t.minY + d, t.minX + 2 * d, t.minY + d, t.minX + 2 * d, t.minY + 2 * d];
    expect(clipRing(tri, t)).toEqual(tri); // inside: unchanged
    expect(clipRing([t.maxX + d, t.minY, t.maxX + 2 * d, t.minY, t.maxX + 2 * d, t.minY + d], t)).toEqual([]); // outside
    // a U open to the east, cut through both arms: still the two arms' area
    const u = [0, 0, 6, 0, 6, 2, 2, 2, 2, 4, 6, 4, 6, 6, 0, 6];
    const cutU = clipRing(u, { minX: -1, minY: -1, maxX: 4, maxY: 7 });
    let a = 0;
    for (let i = 0, j = cutU.length / 2 - 1; i < cutU.length / 2; j = i++) a += cutU[2 * j] * cutU[2 * i + 1] - cutU[2 * i] * cutU[2 * j + 1];
    expect(Math.abs(a / 2)).toBeCloseTo(2 * 6 + 2 * (2 * 2), 9); // the bar and two 2 × 2 arm stubs
  });

  it('cuts a seam-straddling building into halves that meet exactly at the seam', () => {
    expect(straddler).toHaveLength(1);
    const west = clipPartToTile(straddler[0], A)!;
    const east = clipPartToTile(straddler[0], B)!;
    expect(west.tile).toBe(A);
    expect(east.tile).toBe(B);
    expect(west.maxX).toBe(seamX);
    expect(east.minX).toBe(seamX);
    expect(area(west.rings[0])).toBeCloseTo(100, 1);
    expect(area(east.rings[0])).toBeCloseTo(60, 1);
    const seamYs = (p: DrapePart) =>
      p.rings[0]
        .map((v, i, r) => (i % 2 === 1 && r[i - 1] === seamX ? v : null))
        .filter((v) => v != null)
        .sort((a, b) => a! - b!);
    expect(seamYs(west)).toEqual(seamYs(east));
    expect(west.key).not.toBe(east.key);
    // a building wholly inside its tile is kept as is; one only in the neighbour's buffer is dropped
    const inside = parts('in', [box(seamX - 30 * s, midY, seamX - 20 * s, midY + 10 * s)])[0];
    expect(clipPartToTile(inside, A)).toEqual({ ...inside, tile: A });
    expect(clipPartToTile(inside, B)).toBeNull();
  });

  it('drapes a split building only when the tiles on both sides of the seam are at hand', () => {
    const west = clipPartToTile(straddler[0], A)!;
    const east = clipPartToTile(straddler[0], B)!;
    const inside = clipPartToTile(parts('in', [box(seamX - 30 * s, midY, seamX - 20 * s, midY + 10 * s)])[0], A)!;
    expect(reachesMissingTile(west, new Set([A]))).toBe(true);
    expect(reachesMissingTile(west, new Set([A, B]))).toBe(false);
    expect(reachesMissingTile(inside, new Set([A]))).toBe(false);
    const opts = { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, center: [seamX, midY] as Vec2, radius: 1, maxParts: 99 };
    expect(selectDrapeParts([west, east, inside], { ...opts, tiles: new Set([A, B]) }).map((p) => p.id)).toEqual(['straddle', 'straddle', 'in']);
    expect(selectDrapeParts([west, inside], { ...opts, tiles: new Set([A]) }).map((p) => p.id)).toEqual(['in']);
    // a part cut at a tile corner needs the diagonal neighbour too
    const t = tileBounds(A);
    const corner = clipPartToTile(parts('corner', [box(t.maxX - 4 * s, t.maxY - 4 * s, t.maxX + 4 * s, t.maxY + 4 * s)])[0], A)!;
    const diag = `17/${tx + 1}/${ty + 1}`;
    const below = `17/${tx}/${ty + 1}`;
    expect(reachesMissingTile(corner, new Set([A, B, below]))).toBe(true);
    expect(reachesMissingTile(corner, new Set([A, B, below, diag]))).toBe(false);
  });

  it('takes a building whole from a tile that holds all of it, else its pieces from every tile', () => {
    const wide = parts('wide', [box(seamX - 30 * s, midY - 5 * s, seamX + 30 * s, midY + 5 * s)], { height: 9 });
    const inside = parts('in', [box(seamX - 30 * s, midY, seamX - 20 * s, midY + 10 * s)]);
    const [sa, sb] = [tileBuilding('straddle', straddler, A), tileBuilding('straddle', straddler, B)];
    // 6 m past A's edge is within its buffer: whole in A; 10 m past B's edge is not
    expect(sa.complete).toBe(true);
    expect(sb.complete).toBe(false);
    expect(sb.pieces).toHaveLength(1);
    expect(tileBuilding('in', inside, A)).toMatchObject({ complete: true, pieces: [{ tile: A }] });
    expect(tileBuilding('in', inside, B)).toMatchObject({ complete: false, pieces: [] });
    const [wa, wb] = [tileBuilding('wide', wide, A), tileBuilding('wide', wide, B)];
    expect([wa.complete, wb.complete]).toEqual([false, false]);
    const got = assembleParts([sb, wa, sa, wb]);
    // the straddler once, whole (no seam); the wide building as two seam pieces
    expect(got.filter((p) => p.id === 'straddle')).toEqual(straddler);
    expect(got.filter((p) => p.id === 'wide').map((p) => p.tile)).toEqual([A, B]);
    // whole copies in two tiles: the one whose tile holds the building's centre
    const homeB = tileBuilding('straddle', straddler, B);
    const both = assembleParts([{ ...sa, tile: A }, { ...homeB, complete: true, whole: [...straddler] }]);
    expect(both).toHaveLength(1);
  });

  it('stitches seam crossings that the two tiles cut slightly differently', () => {
    const wide = parts('wide', [box(seamX - 30 * s, midY - 5 * s, seamX + 30 * s, midY + 5 * s)], { height: 9 });
    const west = clipPartToTile(wide[0], A)!;
    const east0 = clipPartToTile(wide[0], B)!;
    // the east tile's copy crosses the seam 30 cm further north at one corner
    const ring = east0.rings[0].slice();
    const k = ring.findIndex((v, i) => i % 2 === 1 && ring[i - 1] === seamX && Math.abs(v - (midY - 5 * s)) < s);
    ring[k] -= 0.3 * s;
    const east = { ...east0, rings: [ring] };
    const st = stitchSeams([west, east], s);
    const seamYs = (r: number[]) => r.filter((_, i) => i % 2 === 1 && r[i - 1] === seamX).sort((a, b) => a - b);
    expect(seamYs(st.get(west)![0])).toEqual(seamYs(st.get(east)![0]));
    expect(seamYs(st.get(west)![0])[0]).toBeCloseTo(midY - 5.15 * s, 12);
    // crossings 2 m apart are different crossings: left alone
    const far = { ...east0, rings: [east0.rings[0].map((v, i) => (i === k ? v - 2 * s : v))] };
    expect(stitchSeams([west, far], s).size).toBe(0);
    // through the buffers: one closed outline, no wall on the seam, facade continuous at the crossings
    const frame: LocalFrame = { ox: seamX, oy: midY, s };
    const bufs = buildDrapeBuffers([west, east], frame, RANGE, () => GREY);
    const seamPts = bufs.picks.map((pk) => {
      const r = pk.rings[0];
      const out: number[] = [];
      for (let i = 0; i < r.length; i += 2) if (Math.abs(r[i]) < 1e-6) out.push(+r[i + 1].toFixed(6));
      return out.sort((a, b) => a - b);
    });
    expect(seamPts[0]).toEqual(seamPts[1]);
    const w = bufs.walls.plaster!;
    for (let q = 0; q < w.position.length / 12; q++) {
      const a = q * 4;
      const xs = [w.position[3 * a], w.position[3 * (a + 1)]];
      expect(xs.every((x) => Math.abs(x) < 1e-6)).toBe(false);
      xs.forEach((x, e) => {
        if (Math.abs(x) < 1e-6) expect(w.uv[2 * (a + e)]).toBe(0);
      });
    }
  });

  it('leaves the seam without walls and carries the facade on across the cut', () => {
    const frame: LocalFrame = { ox: seamX, oy: midY, s };
    const halves = [clipPartToTile(straddler[0], A)!, clipPartToTile(straddler[0], B)!];
    const bufs = buildDrapeBuffers(halves, frame, RANGE, () => GREY);
    const w = bufs.walls.plaster!;
    // 4 outer walls, the north and south ones in two pieces; none along the seam (local x = 0)
    expect(w.position.length / 3 / 4).toBe(6);
    const quads: { x: number[]; u: number[] }[] = [];
    for (let q = 0; q < w.position.length / 12; q++) {
      const k = q * 4;
      quads.push({ x: [w.position[3 * k], w.position[3 * (k + 1)]], u: [w.uv[2 * k], w.uv[2 * (k + 1)]] });
    }
    for (const qd of quads) expect(qd.x.every((x) => Math.abs(x) < 1e-6)).toBe(false);
    // the two pieces of each long wall meet at x = 0 with the same facade u (mod one repeat)
    const atSeam = quads.filter((qd) => qd.x.some((x) => Math.abs(x) < 1e-6));
    expect(atSeam).toHaveLength(4);
    const uAtSeam = atSeam.map((qd) => qd.u[qd.x.findIndex((x) => Math.abs(x) < 1e-6)]);
    const frac = (v: number) => v - Math.floor(v);
    const pairs = [...uAtSeam].sort((a, b) => frac(a) - frac(b));
    expect(frac(pairs[0])).toBeCloseTo(frac(pairs[1]), 4);
    expect(frac(pairs[2])).toBeCloseTo(frac(pairs[3]), 4);
    // one building, two pickable halves
    expect(bufs.ids).toEqual(['straddle']);
    expect(bufs.picks).toHaveLength(2);
  });
});

describe('building parts', () => {
  it('reads polygons with holes and multipolygons, with the native height chain and base', () => {
    const court = parts('court', [rect(0, 0, 30, 30), rect(10, 10, 10, 10, true)], { num_floors: 6 });
    expect(court).toHaveLength(1);
    expect(court[0].rings).toHaveLength(2);
    expect(court[0].rings[0]).toHaveLength(8); // open ring, 4 vertices
    expect(court[0].height).toBeCloseTo(19.8, 6);
    expect(court[0].base).toBe(0);
    const multi: DrapePart[] = [];
    partsFromFeature('m', { id: 'm', min_height: 4, height: 12 }, { type: 'MultiPolygon', coordinates: [[rect(0, 0, 5, 5)], [rect(10, 0, 5, 5)]] }, multi);
    expect(multi.map((p) => [p.id, p.base, p.height])).toEqual([
      ['m', 4, 12],
      ['m', 4, 12],
    ]);
    // base above the roof: kept as a thin slab instead of an inverted box
    expect(parts('slab', [rect(0, 0, 5, 5)], { min_height: 20, height: 10 })[0]).toMatchObject({ base: 20, height: 20.5 });
    // degenerate outer ring or non-polygon: nothing
    expect(parts('deg', [[SITE, SITE, SITE]])).toEqual([]);
    const none: DrapePart[] = [];
    partsFromFeature('pt', {}, { type: 'Point', coordinates: SITE }, none);
    expect(none).toEqual([]);
  });

  it('dedupes exact duplicates but keeps the two halves of a building split by a tile seam', () => {
    const a = parts('a', [rect(0, 0, 10, 10)]);
    const again = parts('a', [rect(0, 0, 10, 10)]);
    const west = parts('split', [rect(20, 0, 10, 10)]);
    const east = parts('split', [rect(28, 0, 10, 10)]);
    const out = dedupeParts([...a, ...again, ...west, ...east]);
    expect(out.map((p) => p.id)).toEqual(['a', 'split', 'split']);
  });

  it('picks facades: industrial cladding, glass for commercial and anything from 24 m, plaster otherwise', () => {
    expect(facadeKindFor({ class: 'warehouse' }, 10)).toBe('industrial');
    expect(facadeKindFor({ class: 'warehouse' }, 30)).toBe('industrial');
    expect(facadeKindFor({ subtype: 'industrial' }, 10)).toBe('industrial');
    expect(facadeKindFor({ class: 'office' }, 12)).toBe('glass');
    expect(facadeKindFor({ class: 'hotel' }, 60)).toBe('glass');
    expect(facadeKindFor({}, 30)).toBe('glass');
    expect(facadeKindFor({ class: 'apartments' }, 80)).toBe('glass');
    expect(facadeKindFor({ class: 'apartments' }, 23.9)).toBe('plaster');
    expect(facadeKindFor({ class: 'shophouse' }, 13)).toBe('plaster');
    expect(facadeKindFor({}, 8)).toBe('plaster');
  });

  it('fades the roof photo on tall buildings, whose footprint the leaning imagery misses', () => {
    expect(roofPhotoWeight(8)).toBe(1);
    expect(roofPhotoWeight(24)).toBe(1);
    expect(roofPhotoWeight(42)).toBeCloseTo(0.575, 6);
    expect(roofPhotoWeight(60)).toBe(0.15);
    expect(roofPhotoWeight(200)).toBe(0.15);
  });
});

describe('selectDrapeParts', () => {
  const b = rangeBounds(RANGE);
  const centre: Vec2 = [FRAME.ox, FRAME.oy];
  const opts = { bounds: b, center: centre, radius: 450 * FRAME.s, maxParts: 1200 };
  /** Rectangle offset from the atlas centre (not SITE) in metres. */
  const atCentre = (id: string, dx: number, dy: number, w = 10, h = 10) => {
    const ll = new MercatorCoordinate(FRAME.ox + dx * FRAME.s, FRAME.oy - dy * FRAME.s, 0).toLngLat();
    const ring = [
      [ll.lng, ll.lat],
      [ll.lng + w * M_LNG, ll.lat],
      [ll.lng + w * M_LNG, ll.lat + h * M_LAT],
      [ll.lng, ll.lat + h * M_LAT],
      [ll.lng, ll.lat],
    ];
    return parts(id, [ring]);
  };

  it('keeps whole buildings inside the atlas and the radius, nearest first', () => {
    const near = atCentre('near', 5, 5);
    const mid = atCentre('mid', 100, 0);
    const far = atCentre('far', 0, 460); // past the atlas' north edge (~373 m)
    const corner = atCentre('corner', 340, 340); // inside the atlas, but ~488 m out: beyond the 450 m radius
    const halfOut = [...atCentre('edge', 0, 0), ...atCentre('edge', 0, 380)]; // one part past the atlas' north edge
    const sel = selectDrapeParts([...far, ...corner, ...mid, ...halfOut, ...near, ...near], opts);
    expect(sel.map((p) => p.id)).toEqual(['near', 'mid']);
    expect(selectDrapeParts(corner, { ...opts, radius: 500 * FRAME.s }).map((p) => p.id)).toEqual(['corner']);
  });

  it('keeps both halves of a seam-split building and caps the part count by distance', () => {
    const split = [...atCentre('split', 30, 0), ...atCentre('split', 38, 0)];
    const others = [atCentre('a', 0, 0), atCentre('b', 0, 60), atCentre('c', 0, 120)].flat();
    expect(selectDrapeParts([...others, ...split], opts).map((p) => p.id)).toEqual(['a', 'split', 'split', 'b', 'c']);
    expect(selectDrapeParts([...others, ...split], { ...opts, maxParts: 3 }).map((p) => p.id)).toEqual(['a', 'split', 'split']);
  });
});

describe('wall tint', () => {
  it('is warm off-white without imagery and stays light and only gently coloured', () => {
    expect(wallTint(null, 'plaster')).toEqual([0xe6 / 255, 0xe2 / 255, 0xda / 255]);
    for (const sample of [
      [0.05, 0.05, 0.05],
      [0.1, 0.55, 0.12],
      [0.9, 0.2, 0.1],
      [1, 1, 1],
    ] as RGB[]) {
      for (const kind of ['plaster', 'glass', 'industrial'] as const) {
        const c = wallTint(sample, kind);
        const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        expect(lum).toBeGreaterThanOrEqual(0.79);
        expect(lum).toBeLessThanOrEqual(0.95);
        expect(Math.max(...c) - Math.min(...c)).toBeLessThanOrEqual(0.0901);
      }
    }
    // a red roof warms the wall a little, a blue-grey one cools it
    const warm = wallTint([0.75, 0.35, 0.25], 'plaster');
    const cool = wallTint([0.45, 0.55, 0.7], 'plaster');
    expect(warm[0] - warm[2]).toBeGreaterThan(cool[0] - cool[2]);
  });

  it('averages the atlas just inside the roof outline, skipping missing imagery', () => {
    const [p] = parts('p', [rect(0, 0, 20, 14)]);
    const w = RANGE.cols * TILE_PX;
    const h = RANGE.rows * TILE_PX;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < px.length; i += 4) px.set([200, 100, 50, 255], i);
    const c = sampleRoofColour([p], RANGE, px)!;
    expect(c[0]).toBeCloseTo(200 / 255, 6);
    expect(c[1]).toBeCloseTo(100 / 255, 6);
    expect(c[2]).toBeCloseTo(50 / 255, 6);
    expect(sampleRoofColour([p], RANGE, new Uint8ClampedArray(w * h * 4))).toBeNull();
    expect(sampleRoofColour([p], RANGE, null)).toBeNull();
    // a building's parts are averaged together: one tint for the halves of a split building
    const [q] = parts('q', [rect(40, 0, 20, 14)]);
    const half = new Uint8ClampedArray(w * h * 4);
    const qx = Math.floor((q.minX * 2 ** RANGE.z - RANGE.xMin) * TILE_PX) - 4; // everything east of p is blue
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) half.set(x < qx ? [200, 0, 0, 255] : [0, 0, 200, 255], (y * w + x) * 4);
    const both = sampleRoofColour([p, q], RANGE, half)!;
    expect(both[0]).toBeCloseTo(both[2], 1);
    expect(both[0]).toBeGreaterThan(0.3);
  });
});

describe('buildDrapeBuffers', () => {
  const court = parts('court', [rect(0, 0, 30, 24), rect(10, 8, 10, 8, true)], { num_floors: 5 })[0];
  const box = parts('box', [rect(-40, 0, 12, 12, true)], { height: 9 })[0]; // clockwise input ring
  const lifted = parts('bridge', [rect(60, 0, 20, 4)], { min_height: 6, height: 10, class: 'office' })[0];
  const bufs = buildDrapeBuffers([court, box, lifted], FRAME, RANGE, () => GREY);

  it('drapes each roof vertex at its own place in the atlas, facing up', () => {
    const roof = bufs.roof!;
    // court: 4 outer + 4 hole vertices, first; the UV equals the vertex's mercator position in the atlas
    const o = court.rings[0];
    for (let i = 0; i < 4; i++) {
      const [u, v] = mercatorToAtlasUV(o[2 * i], o[2 * i + 1], RANGE);
      expect(roof.uv[2 * i]).toBeCloseTo(u, 7);
      expect(roof.uv[2 * i + 1]).toBeCloseTo(v, 7);
      expect(roof.position[3 * i + 2]).toBeCloseTo(court.height, 5);
    }
    for (let i = 0; i < roof.uv.length; i++) {
      expect(roof.uv[i]).toBeGreaterThan(0);
      expect(roof.uv[i]).toBeLessThan(1);
    }
    for (let i = 0; i < roof.normal.length; i += 3) expect([roof.normal[i], roof.normal[i + 1], roof.normal[i + 2]]).toEqual([0, 0, 1]);
    // low buildings show the photo only; every roof vertex carries a light plain tone for the tall-roof fade
    expect([...roof.photo!]).toEqual(Array(roof.position.length / 3).fill(1));
    expect(roof.tone!.length).toBe(roof.position.length);
    for (const c of roof.tone!) expect(c).toBeGreaterThan(srgbToLinear(0.68));
    const tall = buildDrapeBuffers(parts('tall', [rect(0, 0, 20, 20)], { height: 90 }), FRAME, RANGE, () => GREY).roof!;
    expect([...tall.photo!]).toEqual([0.15, 0.15, 0.15, 0.15].map(Math.fround));
    // every triangle counter-clockwise from above (front face up), none covering the courtyard
    const P = (k: number) => [roof.position[3 * k], roof.position[3 * k + 1]];
    let area = 0;
    for (let t = 0; t < roof.index.length; t += 3) {
      const [a, b, c] = [P(roof.index[t]), P(roof.index[t + 1]), P(roof.index[t + 2])];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      expect(cross).toBeGreaterThan(0);
      area += cross / 2;
    }
    // court 30 × 24 − 10 × 8 hole, box 12 × 12, bridge 20 × 4 (local metres differ from the fixture's
    // equirectangular metres by < 0.5 %)
    expect(area).toBeCloseTo(30 * 24 - 80 + 144 + 80, -1);
  });

  it('wraps the outline and the courtyard in outward-facing facade walls with vertical AO', () => {
    const walls = bufs.walls.plaster!;
    // court: 4 outer + 4 courtyard walls; box: 4 walls; 4 vertices each
    expect(walls.position.length / 3).toBe(12 * 4);
    const aoFoot = AO_GROUND; // linear vertex colours
    const top = srgbToLinear(0.8);
    for (let q = 0; q < 12; q++) {
      const k = q * 4;
      const z = (i: number) => walls.position[3 * (k + i) + 2];
      const col = (i: number) => walls.color![3 * (k + i)];
      expect(col(0)).toBeCloseTo(top * aoFoot, 6); // foot of the wall: darker
      expect(col(2)).toBeCloseTo(top, 6); // roof line: full brightness
      expect(z(2) - z(0)).toBeGreaterThan(8);
      // v counts storeys down from the roof line: 1 at the top
      expect(walls.uv[2 * (k + 2) + 1]).toBe(1);
    }
    // the court's walls: outer ones face away from the centre, courtyard ones face into the courtyard
    const c = (() => {
      const r = bufs.picks[0].rings[0];
      return [(r[0] + r[4]) / 2, (r[1] + r[5]) / 2];
    })();
    for (let q = 0; q < 8; q++) {
      const k = q * 4;
      const mid = [(walls.position[3 * k] + walls.position[3 * (k + 1)]) / 2, (walls.position[3 * k + 1] + walls.position[3 * (k + 1) + 1]) / 2];
      const n = [walls.normal[3 * k], walls.normal[3 * k + 1]];
      const out = (mid[0] - c[0]) * n[0] + (mid[1] - c[1]) * n[1];
      if (q < 4) expect(out).toBeGreaterThan(0);
      else expect(out).toBeLessThan(0);
    }
  });

  it('puts lifted parts on their own facade with an underside, and lists every id', () => {
    const glass = bufs.walls.glass!;
    const zs = [];
    for (let i = 2; i < glass.position.length; i += 3) zs.push(glass.position[i]);
    expect(Math.min(...zs)).toBeCloseTo(6, 5);
    expect(Math.max(...zs)).toBeCloseTo(10, 5);
    const down = [];
    for (let i = 2; i < glass.normal.length; i += 3) if (glass.normal[i] === -1) down.push(i);
    expect(down.length).toBe(4); // 4 underside vertices
    expect(bufs.walls.industrial).toBeNull();
    expect(bufs.ids.sort()).toEqual(['box', 'bridge', 'court']);
    expect(bufs.picks).toHaveLength(3);
  });
});

describe('picking', () => {
  const tower = parts('tower', [rect(0, 0, 20, 20)], { height: 60 })[0];
  const low = parts('low', [rect(40, 0, 20, 20)], { height: 8 })[0];
  const court = parts('court', [rect(-80, 0, 30, 30), rect(-70, 10, 10, 10, true)], { height: 12 })[0];
  const { picks } = buildDrapeBuffers([tower, low, court], FRAME, RANGE, () => GREY);
  const centreOf = (id: string) => {
    const p = picks.find((q) => q.id === id)!;
    return [(p.minX + p.maxX) / 2, (p.minY + p.maxY) / 2];
  };

  it('hits roofs from above, walls from the side, the nearest building first, and misses courtyards', () => {
    const [tx, ty] = centreOf('tower');
    expect(raycastParts(picks, [tx, ty, 500], [0, 0, -1])?.id).toBe('tower');
    const [lx, ly] = centreOf('low');
    expect(raycastParts(picks, [lx, ly, 500], [0, 0, -1])?.id).toBe('low');
    // from far east at 5 m: the low block's east wall comes first; at 30 m it is cleared and the tower is hit
    expect(raycastParts(picks, [2000, ly, 5], [-1, 0, 0])?.id).toBe('low');
    expect(raycastParts(picks, [2000, ty, 30], [-1, 0, 0])?.id).toBe('tower');
    expect(raycastParts(picks, [2000, ty, 61], [-1, 0, 0])).toBeNull();
    const [cx, cy] = centreOf('court');
    expect(raycastParts(picks, [cx, cy, 500], [0, 0, -1])).toBeNull(); // straight down into the courtyard
    expect(raycastParts(picks, [cx - 12, cy, 500], [0, 0, -1])?.id).toBe('court');
    expect(raycastParts(picks, [tx, ty, 500], [0, 0, 1])).toBeNull(); // looking away
  });

  it('casts the ray through a screen point with the inverse camera matrix', () => {
    const [tx, ty] = centreOf('tower');
    const cam = new THREE.PerspectiveCamera(40, 1.5, 1, 5000);
    cam.up.set(0, 0, 1);
    cam.position.set(tx, ty - 300, 260);
    cam.lookAt(tx, ty, 30);
    cam.updateMatrixWorld();
    const clip = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const inv = clip.clone().invert();
    const centre = screenRay(inv, 600, 400, 1200, 800)!;
    expect(raycastParts(picks, centre.o, centre.d)?.id).toBe('tower');
    // the top-left corner looks at the sky above everything
    const corner = screenRay(inv, 0, 0, 1200, 800)!;
    expect(raycastParts(picks, corner.o, corner.d)).toBeNull();
    expect(screenRay(inv, 1, 1, 0, 800)).toBeNull();
  });
});

describe('SatelliteBuildingsLayer', () => {
  it('is a 3D custom layer that picks nothing before it has drawn, and deactivates and disposes cleanly before use', () => {
    const onIds = vi.fn();
    const layer = new SatelliteBuildingsLayer({ onTexturedIdsChange: onIds });
    expect(layer.id).toBe(SAT_BUILDINGS_LAYER_ID);
    expect(layer.type).toBe('custom');
    expect(layer.renderingMode).toBe('3d');
    expect(layer.pickBuilding(10, 10, 100, 100)).toBeNull();
    layer.setDemolished(['x']);
    layer.deactivate();
    layer.deactivate();
    layer.dispose();
    layer.dispose();
    expect(onIds).not.toHaveBeenCalled();
    expect(layer.texturedIds()).toEqual([]);
    expect(layer.stats()).toMatchObject({ active: false, meshes: 0, parts: 0, atlas: null });
  });
});
