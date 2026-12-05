// Concept-design massing as procedural architecture: textured facades (canvas textures with lit evening
// windows, cached per building type and floor use), slab bands and fins, roof parapets, plant overrun,
// rooftop amenities, podium green roofs and the site's planted ground with low-poly trees.
//
// Everything stays on or inside the legal floor outlines the engine produced: the glazing is recessed
// behind the slab edge instead of slab edges projecting out, and roof items stay under the 1.5 m
// parapet / plant allowance the 2:1 check already includes. Shared textures and materials carry
// `userData.shared` so disposeGroup (meshes.ts) leaves them alive for the next rebuild.
import * as THREE from 'three';
import earcut from 'earcut';
import { differenceD, EndType, FillRule, inflatePathsD, intersectD, JoinType, type PathsD } from 'clipper2-ts';
import type { Design, Floor, FloorUse } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import { fromPath, pathsArea, toPath } from '../engine/envelope';
import { pointInRing, signedArea, type XY } from '../geo/local';

const PREC = 3;
/** Facade texture: one tile is TILE_W metres wide and STOREYS storeys tall (ground floor: one storey). */
const TILE_W = 12;
const STOREYS = 4;
const TEX = 512;
const SLAB = 0.32; // slab edge band at the top of each floor
const RECESS = 0.28; // glazing set back behind the slab edge
const FIN_W = 0.2;
const PARAPET_H = 1.05;
const PARAPET_T = 0.22;
const PLANT_H = 1.45; // core / plant overrun, under the 1.5 m allowance above the roof deck
const FIRE_ROAD = 6;

// ---------------------------------------------------------------------------------------------------
// Procedural facade textures

interface FacadeSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  storeys: number;
}

type FacadeKind = BuildingType | 'parking' | 'ground';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

interface Painter {
  c: CanvasRenderingContext2D; // albedo
  r: CanvasRenderingContext2D; // roughness (grey)
  e: CanvasRenderingContext2D; // emissive
}

/** Fill the same rectangle in all three layers: albedo colour, roughness 0..1, emissive colour. */
function rect(p: Painter, x: number, y: number, w: number, h: number, color: string | CanvasGradient, rough: number, glow = '#000') {
  p.c.fillStyle = color;
  p.c.fillRect(x, y, w, h);
  const g = Math.round(rough * 255);
  p.r.fillStyle = `rgb(${g},${g},${g})`;
  p.r.fillRect(x, y, w, h);
  p.e.fillStyle = glow;
  p.e.fillRect(x, y, w, h);
}

function vgrad(ctx: CanvasRenderingContext2D, y0: number, y1: number, top: string, bottom: string): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  return g;
}

const WARM = ['#ffb565', '#ffc77e', '#ffd49a', '#f7a85a'];

function paintCondo(p: Painter, rand: () => number, rowH: number) {
  rect(p, 0, 0, TEX, TEX, '#9a9183', 0.86);
  const bays = 3;
  const bw = TEX / bays;
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    // stone band texture: faint horizontal joint
    rect(p, 0, y0 + rowH - 3, TEX, 2, '#8a8174', 0.9);
    for (let b = 0; b < bays; b++) {
      const x = b * bw + 13;
      const w = bw - 26;
      const wy = y0 + 9;
      const wh = rowH - 15;
      const lit = rand() < 0.4;
      const glow = WARM[Math.floor(rand() * WARM.length)];
      rect(p, x - 3, wy - 3, w + 6, wh + 6, '#4a463f', 0.6); // reveal
      rect(p, x, wy, w, wh, lit ? vgrad(p.c, wy, wy + wh, '#7a6146', '#4d3f30') : vgrad(p.c, wy, wy + wh, '#2b3a49', '#1a232d'), 0.1);
      if (lit) {
        p.e.fillStyle = vgrad(p.e, wy, wy + wh, glow, '#6b4a26');
        p.e.fillRect(x, wy, w, wh);
      }
      // mullion
      rect(p, x + w * 0.62, wy, 3, wh, '#3b3a37', 0.45);
      // glass balcony balustrade over the lower third
      const by = wy + wh * 0.64;
      p.c.fillStyle = 'rgba(150,180,200,0.32)';
      p.c.fillRect(x - 3, by, w + 6, wh - (by - wy));
      p.e.fillStyle = 'rgba(0,0,0,0.35)';
      p.e.fillRect(x - 3, by, w + 6, wh - (by - wy));
      rect(p, x - 3, by - 2, w + 6, 3, '#d8d0c2', 0.35, lit ? '#3a2a18' : '#000'); // handrail
    }
  }
}

function paintHotel(p: Painter, rand: () => number, rowH: number) {
  rect(p, 0, 0, TEX, TEX, '#a88f6a', 0.55);
  const bays = 6;
  const bw = TEX / bays;
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    const sp = Math.round(rowH * 0.2); // bronze spandrel at the floor line
    rect(p, 0, y0 + rowH - sp, TEX, sp, vgrad(p.c, y0 + rowH - sp, y0 + rowH, '#8c7352', '#6e5a40'), 0.4);
    for (let b = 0; b < bays; b++) {
      const x = b * bw + 5;
      const w = bw - 10;
      const wy = y0 + 4;
      const wh = rowH - sp - 6;
      const r = rand();
      const lit = r < 0.55;
      const curtain = r < 0.2;
      rect(p, x, wy, w, wh, lit ? vgrad(p.c, wy, wy + wh, '#80654a', '#4f3e2c') : vgrad(p.c, wy, wy + wh, '#26313d', '#161e27'), 0.08);
      if (lit) {
        p.e.fillStyle = curtain ? vgrad(p.e, wy, wy + wh, '#c98552', '#5a3519') : vgrad(p.e, wy, wy + wh, '#ffcf91', '#8a5a2b');
        p.e.fillRect(x, wy, w, wh);
      }
      rect(p, x + w / 2 - 1, wy, 2, wh, '#3a332a', 0.4); // centre mullion
    }
    // champagne pilasters
    for (let b = 0; b <= bays; b++) rect(p, b * bw - 4, y0, 8, rowH, '#c2aa82', 0.35);
  }
}

function paintOffice(p: Painter, rand: () => number, rowH: number) {
  rect(p, 0, 0, TEX, TEX, '#1b2737', 0.1);
  const panels = 8;
  const pw = TEX / panels;
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    const sp = Math.round(rowH * 0.17);
    const floorLit = rand() < 0.75;
    const wy = y0 + 2;
    const wh = rowH - sp - 2;
    for (let i = 0; i < panels; i++) {
      const lit = floorLit && rand() < 0.8;
      const x = i * pw;
      rect(p, x, wy, pw, wh, lit ? vgrad(p.c, wy, wy + wh, '#4d5d73', '#2a3546') : vgrad(p.c, wy, wy + wh, '#24344a', '#151f2c'), 0.07);
      if (lit) {
        p.e.fillStyle = vgrad(p.e, wy, wy + wh, rand() < 0.5 ? '#e2ecff' : '#c9dbff', '#4a5a78');
        p.e.fillRect(x, wy, pw, wh);
      }
    }
    // dark steel-blue spandrel with a transom line
    rect(p, 0, y0 + rowH - sp, TEX, sp, vgrad(p.c, y0 + rowH - sp, y0 + rowH, '#2a3a52', '#1d2a3d'), 0.3);
    rect(p, 0, y0 + rowH - sp - 2, TEX, 3, '#93a3b6', 0.25);
  }
  // crisp vertical aluminium mullions
  for (let i = 0; i <= panels; i++) rect(p, i * pw - 2, 0, 4, TEX, '#98a7b9', 0.22);
}

function paintParking(p: Painter, _rand: () => number, rowH: number) {
  rect(p, 0, 0, TEX, TEX, '#14171c', 0.9, '#0b0d10');
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    const up = Math.round(rowH * 0.14); // upstand at the floor line
    for (let y = y0 + 4; y < y0 + rowH - up - 4; y += 10) {
      rect(p, 0, y, TEX, 6, vgrad(p.c, y, y + 6, '#8b929c', '#3e434b'), 0.55); // louvre slat, lit top edge
      rect(p, 0, y + 6, TEX, 1, '#0d0f12', 0.9);
    }
    rect(p, 0, y0 + rowH - up, TEX, up, '#5d626a', 0.85);
  }
  for (let x = 0; x <= TEX; x += TEX / 3) rect(p, x - 6, 0, 12, TEX, '#60656d', 0.85); // columns
}

function paintGround(p: Painter, rand: () => number) {
  // one tall storey over the whole canvas: double-height lobby glazing
  rect(p, 0, 0, TEX, TEX, '#23262c', 0.5);
  const canopy = 46;
  rect(p, 0, 0, TEX, canopy, vgrad(p.c, 0, canopy, '#30343b', '#1c1f24'), 0.7);
  const panes = 6;
  const pw = TEX / panes;
  const wy = canopy + 8;
  const wh = TEX - wy - 10;
  for (let i = 0; i < panes; i++) {
    const x = i * pw + 4;
    const bright = rand() < 0.8;
    rect(p, x, wy, pw - 8, wh, vgrad(p.c, wy, wy + wh, '#7a6044', '#3c3024'), 0.08);
    p.e.fillStyle = vgrad(p.e, wy, wy + wh, bright ? '#ffd9a0' : '#c58a4e', bright ? '#7a4d22' : '#3d2410');
    p.e.fillRect(x, wy, pw - 8, wh);
  }
  for (let i = 0; i <= panes; i++) rect(p, i * pw - 4, canopy, 8, TEX - canopy, '#3a3e45', 0.3); // mullions
  rect(p, 0, wy + wh * 0.58, TEX, 5, '#3a3e45', 0.3); // transom
  rect(p, 0, TEX - 10, TEX, 10, '#55504a', 0.8); // base
}

const facadeCache = new Map<string, FacadeSet>();

function facadeKind(type: BuildingType, use: FloorUse): FacadeKind {
  return use === 'main' ? type : use;
}

function facade(kind: FacadeKind): FacadeSet {
  const hit = facadeCache.get(kind);
  if (hit) return hit;
  const layer = () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = TEX;
    return cv;
  };
  const cv = [layer(), layer(), layer()];
  const p: Painter = { c: cv[0].getContext('2d')!, r: cv[1].getContext('2d')!, e: cv[2].getContext('2d')! };
  const rand = rng(hashStr(kind));
  const rowH = TEX / STOREYS;
  if (kind === 'condo') paintCondo(p, rand, rowH);
  else if (kind === 'hotel') paintHotel(p, rand, rowH);
  else if (kind === 'office') paintOffice(p, rand, rowH);
  else if (kind === 'parking') paintParking(p, rand, rowH);
  else paintGround(p, rand);
  const tex = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.userData.shared = true;
    return t;
  };
  const set: FacadeSet = {
    map: tex(cv[0], true),
    roughnessMap: tex(cv[1], false),
    emissiveMap: tex(cv[2], true),
    storeys: kind === 'ground' ? 1 : STOREYS,
  };
  facadeCache.set(kind, set);
  return set;
}

let helipadTex: THREE.CanvasTexture | null = null;
function helipadTexture(): THREE.CanvasTexture {
  if (helipadTex) return helipadTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#262c36';
  c.fillRect(0, 0, 256, 256);
  c.strokeStyle = '#e8edf3';
  c.lineWidth = 6;
  c.strokeRect(10, 10, 236, 236);
  c.strokeStyle = '#f2c94c';
  c.lineWidth = 8;
  c.beginPath();
  c.arc(128, 128, 84, 0, Math.PI * 2);
  c.stroke();
  c.fillStyle = '#e8edf3';
  c.fillRect(92, 76, 18, 104);
  c.fillRect(146, 76, 18, 104);
  c.fillRect(110, 120, 36, 16);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.shared = true;
  helipadTex = t;
  return t;
}

// ---------------------------------------------------------------------------------------------------
// Shared materials (cached; never disposed by disposeGroup)

const materialCache = new Map<string, THREE.Material>();

function shared<T extends THREE.Material>(key: string, make: () => T): T {
  let m = materialCache.get(key) as T | undefined;
  if (!m) {
    m = make();
    m.userData.shared = true;
    materialCache.set(key, m);
  }
  return m;
}

const LOOK: Record<FacadeKind, { metalness: number; glow: number }> = {
  condo: { metalness: 0.05, glow: 1.0 },
  hotel: { metalness: 0.2, glow: 1.1 },
  office: { metalness: 0.3, glow: 0.95 },
  parking: { metalness: 0.1, glow: 0.6 },
  ground: { metalness: 0.15, glow: 1.15 },
};

function facadeMaterial(kind: FacadeKind): THREE.MeshStandardMaterial {
  return shared(`facade:${kind}`, () => {
    const f = facade(kind);
    return new THREE.MeshStandardMaterial({
      map: f.map,
      roughnessMap: f.roughnessMap,
      emissiveMap: f.emissiveMap,
      emissive: 0xffffff,
      emissiveIntensity: LOOK[kind].glow,
      metalness: LOOK[kind].metalness,
      roughness: 1,
      side: THREE.DoubleSide,
    });
  });
}

const SLAB_COLOR: Record<BuildingType, number> = { condo: 0xbdb3a2, hotel: 0xcbb690, office: 0x5f6f86 };

const plain = (key: string, color: number, roughness = 0.85, extra: THREE.MeshStandardMaterialParameters = {}) =>
  shared(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, side: THREE.DoubleSide, ...extra }));

const MAT = {
  slab: (t: BuildingType) => plain(`slab:${t}`, SLAB_COLOR[t], 0.75),
  roof: () => plain('roof', 0x3b414c, 0.95),
  terrace: () => plain('terrace', 0x7b5c3e, 0.8),
  green: () => plain('green', 0x2e5a3d, 0.95, { emissive: 0x0c2416 }),
  glass: () =>
    shared(
      'balustrade',
      () =>
        new THREE.MeshStandardMaterial({
          color: 0x9ec3da,
          roughness: 0.1,
          metalness: 0.1,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
    ),
  coping: () => plain('coping', 0xd9d2c4, 0.6),
  water: () =>
    plain('water', 0x22d3c5, 0.05, { emissive: 0x0fb5b0, emissiveIntensity: 0.75, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -1 }),
  deck: () => plain('deck', 0x8a6440, 0.75),
  helipad: () => shared('helipad', () => new THREE.MeshStandardMaterial({ map: helipadTexture(), roughness: 0.8, metalness: 0.05 })),
  planted: () => plain('planted', 0x1d3a2b, 1, { emissive: 0x07140d }),
  fireRoad: () => plain('fireroad', 0x2b313c, 0.95),
  canopy: () => plain('canopy', 0x2f6a45, 0.9, { flatShading: true, emissive: 0x0a1d12 }),
  trunk: () => plain('trunk', 0x5a4632, 0.9),
};

// ---------------------------------------------------------------------------------------------------
// Geometry helpers

class Buf {
  pos: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  /** Quad a-b-c-d (counter-clockwise seen from the front). */
  quad(a: number[], b: number[], c: number[], d: number[], uv?: [number, number, number, number]) {
    const o = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    const [u0, v0, u1, v1] = uv ?? [0, 0, 1, 1];
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }

  /** Horizontal cap at height z (outer ring + holes), UVs in metres / `uvScale`. */
  cap(outer: XY[], holes: XY[][], z: number, uvScale = 1, uvOrigin: XY = [0, 0], uvAxis: XY = [1, 0]) {
    const flat: number[] = [];
    const holeIdx: number[] = [];
    const all = [outer, ...holes];
    all.forEach((r, i) => {
      if (i > 0) holeIdx.push(flat.length / 2);
      for (const p of r) flat.push(p[0], p[1]);
    });
    const tris = earcut(flat, holeIdx.length ? holeIdx : undefined);
    const o = this.pos.length / 3;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i];
      const y = flat[i + 1];
      this.pos.push(x, y, z);
      const dx = x - uvOrigin[0];
      const dy = y - uvOrigin[1];
      this.uv.push((dx * uvAxis[0] + dy * uvAxis[1]) / uvScale + 0.5, (-dx * uvAxis[1] + dy * uvAxis[0]) / uvScale + 0.5);
    }
    for (let i = 0; i < tris.length; i += 3) this.idx.push(o + tris[i], o + tris[i + 1], o + tris[i + 2]);
  }

  /** A box between `ring` (4 corners) at z0..z1: top + sides. */
  box(ring: XY[], z0: number, z1: number) {
    this.cap(ring, [], z1);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]);
    }
  }

  get empty() {
    return this.idx.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

const ccw = (r: XY[]): XY[] => (signedArea(r) < 0 ? [...r].reverse() : r);
const ringKey = (rs: XY[][]) => rs.map((r) => r.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(';')).join('|');
const toPaths = (rs: XY[][]): PathsD => rs.map((r) => toPath(r));

/** Group clipper output into outer rings with their holes (by containment depth, not orientation). */
function polygons(ps: PathsD): { outer: XY[]; holes: XY[][] }[] {
  const rings = ps.map(fromPath).filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 0.01);
  const contains = (i: number, j: number) => i !== j && pointInRing(rings[j][0], rings[i]) && Math.abs(signedArea(rings[i])) > Math.abs(signedArea(rings[j]));
  const depth = rings.map((_, j) => rings.reduce((n, _r, i) => n + (contains(i, j) ? 1 : 0), 0));
  const out: { outer: XY[]; holes: XY[][] }[] = [];
  const outerOf = new Map<number, number>();
  rings.forEach((r, i) => {
    if (depth[i] % 2 === 0) {
      outerOf.set(i, out.length);
      out.push({ outer: ccw(r), holes: [] });
    }
  });
  rings.forEach((r, j) => {
    if (depth[j] % 2 === 0) return;
    // the smallest containing outer
    let best = -1;
    rings.forEach((_q, i) => {
      if (outerOf.has(i) && contains(i, j) && (best < 0 || Math.abs(signedArea(rings[i])) < Math.abs(signedArea(rings[best])))) best = i;
    });
    if (best >= 0) out[outerOf.get(best)!].holes.push(ccw(r).reverse());
  });
  return out;
}

function inside(pt: XY, polys: { outer: XY[]; holes: XY[][] }[]): boolean {
  return polys.some((p) => pointInRing(pt, p.outer) && !p.holes.some((h) => pointInRing(pt, h)));
}

const inset = (ps: PathsD, d: number, join = JoinType.Miter) => (ps.length ? inflatePathsD(ps, -d, join, EndType.Polygon, 2, PREC) : ps);
const minus = (a: PathsD, b: PathsD) => (a.length && b.length ? differenceD(a, b, FillRule.NonZero, PREC) : a);
/** Morphological opening: drops parts narrower than 2·w. */
const opened = (ps: PathsD, w: number) => {
  const shrunk = inset(ps, w);
  return shrunk.length ? inflatePathsD(shrunk, w, JoinType.Miter, EndType.Polygon, 2, PREC) : shrunk;
};

/** Facade walls along each edge of `ring`, u = cumulative metres / TILE_W so any polygon tiles without stretch. */
function walls(buf: Buf, ring: XY[], z0: number, z1: number, v0: number, v1: number) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) continue;
    buf.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], [s / TILE_W, v0, (s + L) / TILE_W, v1]);
    s += L;
  }
}

/** Vertical fins between the slab edge and the recessed glazing: near each corner and every ~6 m on long walls. */
function fins(buf: Buf, ring: XY[], z0: number, z1: number) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 8) continue;
    const tx = (b[0] - a[0]) / L;
    const ty = (b[1] - a[1]) / L;
    const nx = ty; // outward (right of a→b on a CCW ring)
    const ny = -tx;
    const n = Math.max(1, Math.round(L / 6));
    const at = [0.4, ...Array.from({ length: n - 1 }, (_, k) => ((k + 1) * L) / n), L - 0.4];
    for (const t of at) {
      const cx = a[0] + tx * t;
      const cy = a[1] + ty * t;
      const h = FIN_W / 2;
      const o1: XY = [cx - tx * h, cy - ty * h];
      const o2: XY = [cx + tx * h, cy + ty * h];
      const i1: XY = [o1[0] - nx * RECESS, o1[1] - ny * RECESS];
      const i2: XY = [o2[0] - nx * RECESS, o2[1] - ny * RECESS];
      buf.quad([o1[0], o1[1], z0], [o2[0], o2[1], z0], [o2[0], o2[1], z1], [o1[0], o1[1], z1]);
      buf.quad([i1[0], i1[1], z0], [o1[0], o1[1], z0], [o1[0], o1[1], z1], [i1[0], i1[1], z1]);
      buf.quad([o2[0], o2[1], z0], [i2[0], i2[1], z0], [i2[0], i2[1], z1], [o2[0], o2[1], z1]);
    }
  }
}

/** A low wall along the edges of `region` that lie on the floor's outer boundary (not against the floor above). */
function parapets(buf: Buf, region: XY[], floor: PathsD, z: number, h: number, t: number) {
  const fp = polygons(floor);
  for (let i = 0; i < region.length; i++) {
    const a = region[i];
    const b = region[(i + 1) % region.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.3) continue;
    const nx = (b[1] - a[1]) / L;
    const ny = -(b[0] - a[0]) / L;
    const m: XY = [(a[0] + b[0]) / 2 + nx * 0.08, (a[1] + b[1]) / 2 + ny * 0.08];
    if (inside(m, fp)) continue; // edge borders more building, not the outside
    const ai: XY = [a[0] - nx * t, a[1] - ny * t];
    const bi: XY = [b[0] - nx * t, b[1] - ny * t];
    buf.quad([a[0], a[1], z], [b[0], b[1], z], [b[0], b[1], z + h], [a[0], a[1], z + h]);
    buf.quad([bi[0], bi[1], z], [ai[0], ai[1], z], [ai[0], ai[1], z + h], [bi[0], bi[1], z + h]);
    buf.quad([a[0], a[1], z + h], [b[0], b[1], z + h], [bi[0], bi[1], z + h], [ai[0], ai[1], z + h]);
  }
}

// Roof layout: rectangles aligned with the roof's longest edge, placed where they fit entirely inside.
interface Frame {
  o: XY;
  ux: XY;
  uy: XY;
}

function frameOf(ring: XY[]): Frame {
  let best = 0;
  let ux: XY = [1, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > best) {
      best = L;
      ux = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    }
  }
  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  return { o: [cx, cy], ux, uy: [-ux[1], ux[0]] };
}

const toWorld = (f: Frame, x: number, y: number): XY => [f.o[0] + f.ux[0] * x + f.uy[0] * y, f.o[1] + f.ux[1] * x + f.uy[1] * y];
const rectAt = (f: Frame, cx: number, cy: number, l: number, w: number): XY[] => [
  toWorld(f, cx - l / 2, cy - w / 2),
  toWorld(f, cx + l / 2, cy - w / 2),
  toWorld(f, cx + l / 2, cy + w / 2),
  toWorld(f, cx - l / 2, cy + w / 2),
];

function fits(r: XY[], allowed: PathsD): boolean {
  return pathsArea(differenceD([toPath(r)], allowed, FillRule.NonZero, PREC)) < 0.02;
}

interface Placed {
  ring: XY[];
  cx: number;
  cy: number;
}

/** First rectangle l × w (frame axes) that fits in `allowed`, trying centres in `score` order. */
function place(allowed: PathsD, f: Frame, l: number, w: number, score: (x: number, y: number) => number): Placed | null {
  if (!allowed.length) return null;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of allowed)
    for (const q of p) {
      const dx = q.x - f.o[0];
      const dy = q.y - f.o[1];
      const x = dx * f.ux[0] + dy * f.ux[1];
      const y = dx * f.uy[0] + dy * f.uy[1];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const ax = x0 + l / 2;
  const bx = x1 - l / 2;
  const ay = y0 + w / 2;
  const by = y1 - w / 2;
  if (bx < ax || by < ay) return null;
  const nx = Math.min(12, Math.max(1, Math.ceil((bx - ax) / 1.5)));
  const ny = Math.min(8, Math.max(1, Math.ceil((by - ay) / 1.5)));
  const cands: [number, number][] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) cands.push([ax + ((bx - ax) * i) / nx, ay + ((by - ay) * j) / ny]);
  cands.sort((p, q) => score(p[0], p[1]) - score(q[0], q[1]));
  for (const [cx, cy] of cands.slice(0, 60)) {
    const ring = rectAt(f, cx, cy, l, w);
    if (fits(ring, allowed)) return { ring, cx, cy };
  }
  return null;
}

/** Try `place` with the size shrinking towards a minimum. */
function placeShrinking(allowed: PathsD, f: Frame, l: number, w: number, minL: number, minW: number, score: (x: number, y: number) => number) {
  for (let k = 0; k < 4; k++) {
    const r = place(allowed, f, Math.max(minL, l), Math.max(minW, w), score);
    if (r) return r;
    if (l <= minL && w <= minW) break;
    l *= 0.75;
    w *= 0.8;
  }
  return null;
}

const grow = (r: XY[], d: number): PathsD => inflatePathsD([toPath(r)], d, JoinType.Miter, EndType.Polygon, 2, PREC);

// ---------------------------------------------------------------------------------------------------

function siteRing(d: Design, plot?: XY[]): XY[] | null {
  if (plot && plot.length >= 3) return plot;
  const s = (d as unknown as { site?: unknown }).site;
  if (Array.isArray(s) && s.length >= 3 && Array.isArray(s[0])) return s as XY[];
  return null;
}

function trees(group: THREE.Group, planted: PathsD) {
  const safe = polygons(inset(planted, 1.8));
  if (!safe.length) return;
  const SP = 5.5;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of safe)
    for (const q of p.outer) {
      x0 = Math.min(x0, q[0]);
      x1 = Math.max(x1, q[0]);
      y0 = Math.min(y0, q[1]);
      y1 = Math.max(y1, q[1]);
    }
  const pts: [number, number, number][] = [];
  // grid on absolute local coordinates, jitter seeded per cell: trees stay put while a vertex is dragged
  for (let i = Math.floor(x0 / SP); i <= Math.ceil(x1 / SP) && pts.length < 160; i++)
    for (let j = Math.floor(y0 / SP); j <= Math.ceil(y1 / SP) && pts.length < 160; j++) {
      const r = rng(hashStr(`${i}:${j}`));
      const p: XY = [i * SP + (r() - 0.5) * 3.2, j * SP + (r() - 0.5) * 3.2];
      if (inside(p, safe)) pts.push([p[0], p[1], 0.8 + r() * 0.45]);
    }
  if (!pts.length) return;
  const canopyGeo = new THREE.IcosahedronGeometry(1.7, 0);
  canopyGeo.scale(1, 1, 1.2);
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.2, 2.6, 5);
  trunkGeo.rotateX(Math.PI / 2);
  const canopy = new THREE.InstancedMesh(canopyGeo, MAT.canopy(), pts.length);
  const trunk = new THREE.InstancedMesh(trunkGeo, MAT.trunk(), pts.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  pts.forEach(([x, y, s], k) => {
    q.setFromAxisAngle(zAxis, (k * 2.399) % (Math.PI * 2));
    m.compose(new THREE.Vector3(x, y, 1.3 * s), q, new THREE.Vector3(s, s, s));
    trunk.setMatrixAt(k, m);
    m.compose(new THREE.Vector3(x, y, 3.6 * s), q, new THREE.Vector3(s, s, s));
    canopy.setMatrixAt(k, m);
  });
  canopy.renderOrder = trunk.renderOrder = 1;
  group.add(trunk, canopy);
}

function siteGround(group: THREE.Group, d: Design, site: XY[] | null, ground: XY[][]) {
  let road: PathsD = [];
  let planted: PathsD = [];
  if (d.site) {
    road = (d.site.fireRoadRings ?? []).filter((r) => r.length >= 3).map(toPath);
    planted = (d.site.plantedRings ?? []).filter((r) => r.length >= 3).map(toPath);
  } else if (site) {
    const plotPs: PathsD = [toPath(ccw(site))];
    const fp = toPaths(ground);
    const open = minus(plotPs, fp);
    planted = open;
    if (d.regime === 'C' && fp.length) {
      // paved 6 m fire-engine road around the high-rise; the planted area lies beyond it
      const band = inflatePathsD(fp, FIRE_ROAD, JoinType.Round, EndType.Polygon, 2, PREC, 0.05);
      road = minus(intersectD(band, plotPs, FillRule.NonZero, PREC), fp);
      planted = minus(open, band);
    }
  }
  if (road.length) {
    const rb = new Buf();
    for (const p of polygons(road)) rb.cap(p.outer, p.holes, 0.06);
    if (!rb.empty) {
      const mesh = new THREE.Mesh(rb.geometry(), MAT.fireRoad());
      mesh.renderOrder = 1;
      group.add(mesh);
      for (const p of polygons(road)) {
        const line = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(p.outer.map((q) => new THREE.Vector3(q[0], q[1], 0.09))),
          new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.7 }),
        );
        group.add(line);
      }
    }
  }
  if (planted.length) {
    const pb = new Buf();
    const pp = polygons(planted);
    for (const p of pp) pb.cap(p.outer, p.holes, 0.04);
    if (!pb.empty) {
      const mesh = new THREE.Mesh(pb.geometry(), MAT.planted());
      mesh.renderOrder = 1;
      group.add(mesh);
      trees(group, planted);
    }
  }
}

// ---------------------------------------------------------------------------------------------------

export function designObject(d: Design, type: BuildingType, plot?: XY[]): THREE.Group {
  const group = new THREE.Group();
  const floors = [...d.floors].sort((a, b) => a.level - b.level);
  const facades = new Map<FacadeKind, Buf>();
  const fac = (k: FacadeKind) => {
    let b = facades.get(k);
    if (!b) facades.set(k, (b = new Buf()));
    return b;
  };
  const slab = new Buf();
  const roof = new Buf();
  const terrace = new Buf();
  const green = new Buf();
  const glass = new Buf();
  const extras: { buf: Buf; mat: THREE.Material }[] = [];

  // memo per call: tower floors repeat the same plate many times
  const insetMemo = new Map<string, XY[][]>();
  const capMemo = new Map<string, { outer: XY[]; holes: XY[][] }[]>();

  floors.forEach((f: Floor, fi) => {
    const rings = f.rings.filter((r) => r.length >= 3).map(ccw);
    if (!rings.length) return;
    const key = ringKey(rings);
    const kind = facadeKind(type, f.use);
    const storeys = kind === 'ground' ? 1 : STOREYS;
    const k = (f.level - 1) % storeys;
    const v0 = k / storeys;
    const v1 = (k + 1) / storeys;
    const zt = f.z1 - SLAB;

    let glazing = insetMemo.get(key);
    if (!glazing) {
      const r = inset(toPaths(rings), RECESS)
        .map(fromPath)
        .filter((q) => Math.abs(signedArea(q)) > 0.5)
        .map(ccw);
      glazing = r.length ? r : rings;
      insetMemo.set(key, glazing);
    }
    for (const g of glazing) walls(fac(kind), g, f.z0, zt, v0, v1);

    let caps = capMemo.get(key);
    if (!caps) {
      caps = polygons(toPaths(rings));
      capMemo.set(key, caps);
    }
    for (const r of rings) {
      // slab edge band at the true outline, and fins framing the recessed glazing
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        slab.quad([a[0], a[1], zt], [b[0], b[1], zt], [b[0], b[1], f.z1], [a[0], a[1], f.z1]);
      }
      fins(slab, r, f.z0, zt);
    }
    for (const p of caps) slab.cap(p.outer, p.holes, f.z1);

    // exposed roof of this floor: what the next floor does not cover
    const next = floors[fi + 1];
    const nextRings = next ? next.rings.filter((r) => r.length >= 3).map(ccw) : [];
    if (next && ringKey(nextRings) === key) return;
    const floorPs = toPaths(rings);
    const exposed = opened(next ? minus(floorPs, toPaths(nextRings)) : floorPs, 0.6);
    if (!exposed.length || pathsArea(exposed) < 2) return;
    const regions = polygons(exposed);
    const isTop = !next;
    const podiumTop = f.part === 'podium' && next?.part === 'tower';
    const finish = isTop ? roof : podiumTop || f.use !== 'main' ? green : terrace;
    for (const p of regions) {
      finish.cap(p.outer, p.holes, f.z1 + 0.05);
      if (isTop || podiumTop) parapets(slab, p.outer, floorPs, f.z1, PARAPET_H, PARAPET_T);
      else parapets(glass, p.outer, floorPs, f.z1, 1.05, 0.04);
    }

    if (isTop) roofItems(d, type, f, exposed, extras);
  });

  for (const [kind, buf] of facades) if (!buf.empty) addMesh(group, buf, facadeMaterial(kind));
  addMesh(group, slab, MAT.slab(type));
  addMesh(group, roof, MAT.roof());
  addMesh(group, terrace, MAT.terrace());
  addMesh(group, green, MAT.green());
  for (const e of extras) addMesh(group, e.buf, e.mat);
  const gm = addMesh(group, glass, MAT.glass());
  if (gm) gm.renderOrder = 2;

  const site = siteRing(d, plot);
  if (d.site || site) {
    const ground = floors.find((f) => f.level === 1) ?? floors[0];
    siteGround(group, d, site, ground ? ground.rings.filter((r) => r.length >= 3).map(ccw) : []);
  }
  return group;
}

function addMesh(group: THREE.Group, buf: Buf, mat: THREE.Material): THREE.Mesh | null {
  if (buf.empty) return null;
  const mesh = new THREE.Mesh(buf.geometry(), mat);
  mesh.renderOrder = 1;
  group.add(mesh);
  return mesh;
}

/** Plant overrun, helipad (high-rise), pool and sky deck (condo / hotel) on the top roof. */
function roofItems(d: Design, type: BuildingType, f: Floor, roofPs: PathsD, extras: { buf: Buf; mat: THREE.Material }[]) {
  const z = f.z1;
  let allowed = inset(roofPs, PARAPET_T + 0.8);
  if (!allowed.length) return;
  const largest = polygons(roofPs).sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)))[0];
  if (!largest) return;
  const fr = frameOf(largest.outer);
  const take = (r: XY[], gap: number) => {
    allowed = minus(allowed, grow(r, gap));
  };

  // refuge / helipad pad on high-rise roofs
  if (d.regime === 'C' && (d.totals?.deck ?? 0) >= 23) {
    const pad = place(allowed, fr, 10, 10, (x, y) => -Math.abs(x) + Math.abs(y) * 0.5);
    if (pad) {
      const b = new Buf();
      b.cap(pad.ring, [], z + 0.18, 10, toWorld(fr, pad.cx, pad.cy), fr.ux);
      for (let i = 0; i < 4; i++) {
        const a = pad.ring[i];
        const c = pad.ring[(i + 1) % 4];
        b.quad([a[0], a[1], z], [c[0], c[1], z], [c[0], c[1], z + 0.18], [a[0], a[1], z + 0.18]);
      }
      extras.push({ buf: b, mat: MAT.helipad() });
      take(pad.ring, 1.5);
    }
  }

  // core / plant overrun, louvred, recessed from the edges
  const core = placeShrinking(allowed, fr, 9, 7, 3, 3, (x, y) => Math.hypot(x, y));
  if (core) {
    const b = new Buf();
    const zc = z + PLANT_H;
    walls(b, core.ring, z, zc, 0, 0.25);
    extras.push({ buf: b, mat: facadeMaterial('parking') });
    const top = new Buf();
    top.cap(core.ring, [], zc);
    extras.push({ buf: top, mat: MAT.slab(type) });
    take(core.ring, 1.2);
  }

  // amenity deck: glowing pool with flush coping and a timber sky-deck strip alongside
  if (type === 'condo' || type === 'hotel') {
    const pool = placeShrinking(allowed, fr, 18, 4.5, 6, 3, (x, y) => -Math.abs(y) * 2 + Math.abs(x) * 0.3);
    if (pool) {
      const L = Math.hypot(pool.ring[1][0] - pool.ring[0][0], pool.ring[1][1] - pool.ring[0][1]);
      const W = Math.hypot(pool.ring[3][0] - pool.ring[0][0], pool.ring[3][1] - pool.ring[0][1]);
      const coping = new Buf();
      coping.box(pool.ring, z, z + 0.38);
      extras.push({ buf: coping, mat: MAT.coping() });
      const water = new Buf();
      water.cap(rectAt(fr, pool.cx, pool.cy, L - 0.6, W - 0.6), [], z + 0.39);
      extras.push({ buf: water, mat: MAT.water() });
      take(pool.ring, 0.2);
      // deck on the side facing the roof centre
      const side = pool.cy > 0 ? -1 : 1;
      const dw = 2.6;
      const deckRing = rectAt(fr, pool.cx, pool.cy + side * (W / 2 + 0.2 + dw / 2), L, dw);
      if (fits(deckRing, allowed)) {
        const deck = new Buf();
        deck.box(deckRing, z, z + 0.16);
        extras.push({ buf: deck, mat: MAT.deck() });
      }
    }
  }
}
