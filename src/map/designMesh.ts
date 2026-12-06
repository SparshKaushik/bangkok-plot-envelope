// Concept-design massing as procedural architecture: textured facades (canvas textures with lit evening
// windows, cached per building type and floor use), slab bands, balconies, fins and mullions per building
// type, roof parapets, plant, crowns and rooftop amenities, landscaped podium decks and courtyards, and
// the site's planted ground with instanced low-poly tropical trees and shrubs. Condo over shops puts a lit
// shopfront arcade with sign transoms and awning blades on the street faces of its ground floor; the
// dormitory runs compact studio bays with Juliet rails.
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
const PARAPET_H = 1.05;
const PARAPET_T = 0.22;
const PLANT_H = 1.45; // core / plant overrun, crowns: under the 1.5 m allowance above the roof deck
const FIRE_ROAD = 6;

// ---------------------------------------------------------------------------------------------------
// Procedural facade textures

interface FacadeSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  storeys: number;
}

type FacadeKind = BuildingType | 'parking' | 'ground' | 'retail';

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

/** Dormitory / serviced apartment: five compact studio bays per tile in sage-cream plaster, Juliet rails at the sills. */
function paintDorm(p: Painter, rand: () => number, rowH: number) {
  rect(p, 0, 0, TEX, TEX, '#cbcdb5', 0.9);
  const bays = 5;
  const bw = TEX / bays;
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    rect(p, 0, y0 + rowH - 4, TEX, 3, '#b3b79d', 0.92); // floor joint
    for (let b = 0; b < bays; b++) {
      const x = b * bw + 17;
      const w = bw - 34;
      const wy = y0 + 10;
      const wh = rowH - 19;
      const r = rand();
      const lit = r < 0.52;
      const cool = r < 0.18; // desk lamps and screens: a few cool rooms among the warm ones
      rect(p, x - 4, wy - 4, w + 8, wh + 8, '#8e927d', 0.6); // reveal
      rect(p, x, wy, w, wh, lit ? vgrad(p.c, wy, wy + wh, cool ? '#5f6e78' : '#7d674c', '#40372c') : vgrad(p.c, wy, wy + wh, '#2c3842', '#1a2128'), 0.1);
      if (lit) {
        p.e.fillStyle = vgrad(p.e, wy, wy + wh, cool ? '#cfe2ff' : WARM[Math.floor(rand() * WARM.length)], cool ? '#3b4a66' : '#6b4a26');
        p.e.fillRect(x, wy, w, wh);
      }
      rect(p, x + w / 2 - 1, wy, 2, wh * 0.62, '#3c3f3a', 0.45); // casement split
      // Juliet balcony: slim rail and balusters across the lower part of the window
      const ry = wy + wh * 0.6;
      rect(p, x - 3, ry, w + 6, 3, '#3f4541', 0.35);
      for (let k = x + 3; k < x + w - 1; k += 7) rect(p, k, ry, 2, wh - (ry - wy), '#3f4541', 0.35);
      // a small split-type AC ledge under every other window
      if (b % 2 === 0) rect(p, x + w + 7, wy + wh * 0.66, 9, 14, '#d9dbd0', 0.5);
    }
    // sage spandrel strip under the windows
    rect(p, 0, y0 + 2, TEX, 5, '#a9b296', 0.85);
  }
}

/** Shopfront: one tall storey, three shop bays per tile, each with a lit sign transom over full-height glazing. */
function paintRetail(p: Painter, rand: () => number) {
  rect(p, 0, 0, TEX, TEX, '#2b2723', 0.6);
  const bays = 3;
  const bw = TEX / bays;
  const sign = Math.round(TEX * 0.2);
  const base = 12;
  const SIGNS = ['#b8432f', '#1f6f7f', '#d29a28', '#2f7a4f', '#7b4a8f', '#c4572a', '#30455c'];
  for (let b = 0; b < bays; b++) {
    const x = b * bw;
    const hue = SIGNS[Math.floor(rand() * SIGNS.length)];
    // sign transom: coloured panel, glowing lettering strip
    rect(p, x + 6, 8, bw - 12, sign - 14, hue, 0.45, '#120c08');
    const lw = (bw - 40) * (0.5 + rand() * 0.4);
    rect(p, x + (bw - lw) / 2, sign * 0.36, lw, sign * 0.26, '#fff4dc', 0.3, '#ffe9c0');
    // shop glazing with a bright interior
    const gy = sign + 4;
    const gh = TEX - gy - base;
    rect(p, x + 8, gy, bw - 16, gh, vgrad(p.c, gy, gy + gh, '#d8c49c', '#8a7350'), 0.06);
    p.e.fillStyle = vgrad(p.e, gy, gy + gh, rand() < 0.3 ? '#f2f6ff' : '#ffe2b0', rand() < 0.5 ? '#a06a32' : '#7a5a3a');
    p.e.fillRect(x + 8, gy, bw - 16, gh);
    // shelves and displays, darker silhouettes low in the window
    for (let k = 0; k < 3; k++) rect(p, x + 18 + k * ((bw - 36) / 3), gy + gh * 0.62, (bw - 36) / 3 - 10, gh * 0.12, '#5a4632', 0.5, '#2a1c10');
    // glass door in the middle of each bay
    rect(p, x + bw / 2 - 22, gy + gh * 0.18, 44, gh * 0.82, vgrad(p.c, gy, gy + gh, '#a68a62', '#5f4a34'), 0.05);
    rect(p, x + bw / 2 - 1, gy + gh * 0.18, 2, gh * 0.82, '#2d2b28', 0.4);
    // mullions and the transom line
    rect(p, x + 6, gy - 4, bw - 12, 4, '#3a3632', 0.4);
    for (const mx of [x + 8, x + bw / 3, x + (2 * bw) / 3, x + bw - 10]) rect(p, mx, gy, 3, gh, '#3a3632', 0.4);
  }
  rect(p, 0, TEX - base, TEX, base, '#4f4a44', 0.8); // stone plinth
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

/** Facade of a floor: the main use's (a condo over shops has the condo's above its shopfront), or parking / lobby. */
function facadeKind(type: BuildingType, use: FloorUse): FacadeKind {
  return use === 'main' ? (type === 'mixed' ? 'condo' : type) : use;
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
  if (kind === 'condo' || kind === 'mixed') paintCondo(p, rand, rowH);
  else if (kind === 'dorm') paintDorm(p, rand, rowH);
  else if (kind === 'hotel') paintHotel(p, rand, rowH);
  else if (kind === 'office') paintOffice(p, rand, rowH);
  else if (kind === 'parking') paintParking(p, rand, rowH);
  else if (kind === 'retail') paintRetail(p, rand);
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
    storeys: kind === 'ground' || kind === 'retail' ? 1 : STOREYS,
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
// Small procedural textures for decks and roof plant (cached, shared)

const smallTex = new Map<string, THREE.CanvasTexture>();

function canvasTexture(key: string, size: number, paint: (c: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const hit = smallTex.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  paint(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.shared = true;
  smallTex.set(key, t);
  return t;
}

/** Light stone pavers, 8 × 8 to a tile; decks map one tile to 8 m, so 1 m pavers. */
const pavingTexture = () =>
  canvasTexture('paving', 256, (c, s) => {
    const rand = rng(11);
    const n = 8;
    const w = s / n;
    c.fillStyle = '#6f675b';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const k = 0.9 + rand() * 0.14;
        c.fillStyle = `rgb(${Math.round(186 * k)},${Math.round(176 * k)},${Math.round(160 * k)})`;
        c.fillRect(i * w + 1.5, j * w + 1.5, w - 3, w - 3);
      }
  });

/** Photovoltaic module: dark blue cells on a silver grid. */
const solarTexture = () =>
  canvasTexture('pv', 128, (c, s) => {
    c.fillStyle = '#9fb0c4';
    c.fillRect(0, 0, s, s);
    const n = 4;
    const w = s / n;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        c.fillStyle = vgrad(c, j * w, (j + 1) * w, '#28426a', '#142339');
        c.fillRect(i * w + 1, j * w + 1, w - 2, w - 2);
      }
  });

/** Light aluminium louvres for chillers. */
const louvreTexture = () =>
  canvasTexture('louvre', 128, (c, s) => {
    c.fillStyle = '#5b636c';
    c.fillRect(0, 0, s, s);
    for (let y = 2; y < s; y += 8) {
      c.fillStyle = vgrad(c, y, y + 5, '#e1e6ea', '#8d969f');
      c.fillRect(0, y, s, 5);
    }
  });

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
  mixed: { metalness: 0.05, glow: 1.0 },
  dorm: { metalness: 0.04, glow: 0.92 },
  hotel: { metalness: 0.2, glow: 1.1 },
  office: { metalness: 0.3, glow: 0.95 },
  parking: { metalness: 0.1, glow: 0.6 },
  ground: { metalness: 0.15, glow: 1.15 },
  retail: { metalness: 0.12, glow: 1.3 },
};

/** Facade material; `warm` tints the same textures towards sandstone (EIA-light's boutique palette). */
function facadeMaterial(kind: FacadeKind, warm = false): THREE.MeshStandardMaterial {
  return shared(`facade:${kind}${warm ? ':warm' : ''}`, () => {
    const f = facade(kind);
    return new THREE.MeshStandardMaterial({
      map: f.map,
      roughnessMap: f.roughnessMap,
      emissiveMap: f.emissiveMap,
      color: warm ? 0xffe2c2 : 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: LOOK[kind].glow,
      metalness: LOOK[kind].metalness,
      roughness: 1,
      side: THREE.DoubleSide,
    });
  });
}

const SLAB_COLOR: Record<BuildingType, number> = { condo: 0xbdb3a2, mixed: 0xbdb3a2, dorm: 0xd8d8c4, hotel: 0xcbb690, office: 0x5f6f86 };
/** EIA-light: warm sandstone slab edges instead of the standard greys. */
const BOUTIQUE_SLAB: Record<BuildingType, number> = { condo: 0xd0a77c, mixed: 0xd0a77c, dorm: 0xd6b88e, hotel: 0xc99b6b, office: 0xa48d72 };

/** Rooftop crown per type: frame colour, illuminated accent, fin spacing, and a solid band (office) or open fins. */
const CROWN: Record<BuildingType, { frame: number; glow: number; every: number; band: boolean; metal: number }> = {
  hotel: { frame: 0xd6b377, glow: 0xffc96a, every: 1.2, band: false, metal: 0.65 },
  office: { frame: 0xe3eef6, glow: 0x9feaff, every: 0.9, band: true, metal: 0.45 },
  condo: { frame: 0xeadfcd, glow: 0xffd8a4, every: 1.8, band: false, metal: 0.1 },
  mixed: { frame: 0xeadfcd, glow: 0xffd8a4, every: 1.8, band: false, metal: 0.1 },
  dorm: { frame: 0xe2e6d4, glow: 0xe8f5c8, every: 1.2, band: false, metal: 0.1 },
};

const plain = (key: string, color: number, roughness = 0.85, extra: THREE.MeshStandardMaterialParameters = {}) =>
  shared(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, side: THREE.DoubleSide, ...extra }));

const MAT = {
  slab: (t: BuildingType, warm = false) => plain(`slab:${t}${warm ? ':warm' : ''}`, (warm ? BOUTIQUE_SLAB : SLAB_COLOR)[t], 0.75),
  roof: () => plain('roof', 0x3b414c, 0.95, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  terrace: () => plain('terrace', 0x7b5c3e, 0.8, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  green: () => plain('green', 0x2e5a3d, 0.95, { emissive: 0x0c2416, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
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
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
          side: THREE.DoubleSide,
        }),
    ),
  coping: () => plain('coping', 0xd9d2c4, 0.6),
  water: () =>
    plain('water', 0x22d3c5, 0.05, { emissive: 0x0fb5b0, emissiveIntensity: 0.75, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  deck: () => plain('deck', 0x8a6440, 0.75, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  helipad: () =>
    shared(
      'helipad',
      () => new THREE.MeshStandardMaterial({ map: helipadTexture(), roughness: 0.8, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    ),
  planted: () => plain('planted', 0x1d3a2b, 1, { emissive: 0x07140d, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  fireRoad: () => plain('fireroad', 0x2b313c, 0.95, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
  trunk: () => plain('trunk', 0x5a4632, 0.9),
  // white bases: the instance colours (several tropical greens) multiply them
  canopy: () => plain('canopy:tint', 0xffffff, 0.9, { flatShading: true, emissive: 0x0a1d12 }),
  shrub: () => plain('shrub:tint', 0xffffff, 0.95, { flatShading: true, emissive: 0x081a0f }),
  paving: () =>
    shared(
      'paving',
      () =>
        new THREE.MeshStandardMaterial({
          map: pavingTexture(),
          roughness: 0.9,
          metalness: 0.02,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
          side: THREE.DoubleSide,
        }),
    ),
  pv: () => shared('pv', () => new THREE.MeshStandardMaterial({ map: solarTexture(), roughness: 0.25, metalness: 0.4, side: THREE.DoubleSide })),
  louvre: () => shared('louvre', () => new THREE.MeshStandardMaterial({ map: louvreTexture(), roughness: 0.5, metalness: 0.45, side: THREE.DoubleSide })),
  plantTop: () => plain('planttop', 0x8a929b, 0.7, { metalness: 0.3 }),
  fan: () => plain('fan', 0x1b1f25, 0.6),
  bronze: () => plain('bronze', 0x8d6b43, 0.35, { metalness: 0.75 }),
  alu: () => plain('alu', 0xc6d1db, 0.28, { metalness: 0.65 }),
  timber: () => plain('timber', 0x6b4a2e, 0.8),
  cushion: () => plain('cushion', 0xeee8dc, 0.9),
  terracotta: () => plain('terracotta', 0xb0613d, 0.85),
  planter: () => plain('planter', 0xcfc6b6, 0.7),
  crown: (t: BuildingType) => plain(`crown:${t}`, CROWN[t].frame, 0.35, { metalness: CROWN[t].metal }),
  crownGlow: (t: BuildingType) => plain(`crown-glow:${t}`, CROWN[t].glow, 0.4, { emissive: CROWN[t].glow, emissiveIntensity: 0.9 }),
  glowWarm: () => plain('glow-warm', 0xffe0b0, 0.5, { emissive: 0xffc878, emissiveIntensity: 1.3 }),
  rail: () => plain('rail', 0x3a403c, 0.4, { metalness: 0.6 }),
  // shop awnings: a few canvas colours, chosen per blade
  awning: (k: number) => plain(`awning:${k % AWNINGS.length}`, AWNINGS[k % AWNINGS.length], 0.8, { emissive: AWNINGS[k % AWNINGS.length], emissiveIntensity: 0.08 }),
};
const AWNINGS = [0xb3472f, 0x24707a, 0xc99a2e, 0x2f6b4a, 0x3b4656];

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
    this.sides(ring, z0, z1);
  }

  /** Vertical walls along a closed ring. */
  sides(ring: XY[], z0: number, z1: number) {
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

/** A planted tree (instanced): size `s`, height stretch `h`, canopy / trunk width `w`, tint index, palm or broadleaf, raised planter radius. */
interface TreeI {
  x: number;
  y: number;
  z: number;
  s: number;
  h: number;
  w: number;
  tint: number;
  palm: boolean;
  planter: number;
}
interface ShrubI {
  x: number;
  y: number;
  z: number;
  s: number;
  tint: number;
}

const MAX_TREES = 900;
const MAX_SHRUBS = 1400;

/** Everything one design object draws: a merged buffer per material, plus instanced planting. */
class Kit {
  readonly bufs = new Map<THREE.Material, Buf>();
  readonly trees: TreeI[] = [];
  readonly shrubs: ShrubI[] = [];

  buf(m: THREE.Material): Buf {
    let b = this.bufs.get(m);
    if (!b) this.bufs.set(m, (b = new Buf()));
    return b;
  }

  flush(group: THREE.Group) {
    for (const [m, b] of this.bufs) {
      const mesh = addMesh(group, b, m);
      if (mesh && m.transparent) mesh.renderOrder = 2;
    }
    plantMeshes(group, this.trees, this.shrubs);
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
const meet = (a: PathsD, b: PathsD) => (a.length && b.length ? intersectD(a, b, FillRule.NonZero, PREC) : []);
/** Morphological opening: drops parts narrower than 2·w. */
const opened = (ps: PathsD, w: number) => {
  const shrunk = inset(ps, w);
  return shrunk.length ? inflatePathsD(shrunk, w, JoinType.Miter, EndType.Polygon, 2, PREC) : shrunk;
};

/** Horizontal caps over a polygon set. */
function caps(buf: Buf, ps: PathsD, z: number, uvScale = 1) {
  for (const p of polygons(ps)) buf.cap(p.outer, p.holes, z, uvScale);
}

/** A solid slab of a polygon set between z0 and z1 (top + edges, holes included). */
function slabOf(buf: Buf, ps: PathsD, z0: number, z1: number) {
  for (const p of polygons(ps)) {
    buf.cap(p.outer, p.holes, z1);
    buf.sides(p.outer, z0, z1);
    for (const h of p.holes) buf.sides(h, z0, z1);
  }
}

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

/**
 * Vertical fins / mullions in the zone between the slab edge and the recessed glazing: near each corner and
 * every ~`every` m on longer walls, one per run of identical floors so they read as continuous verticals
 * behind the slab bands (their outer face sits 2 cm inside the outline, so the bands cover them cleanly).
 */
function fins(buf: Buf, ring: XY[], z0: number, z1: number, every: number, w: number, depth: number, setback = 0.02) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < Math.max(4, 1.4 * every)) continue;
    const tx = (b[0] - a[0]) / L;
    const ty = (b[1] - a[1]) / L;
    const nx = ty; // outward (right of a→b on a CCW ring)
    const ny = -tx;
    const n = Math.max(1, Math.round(L / every));
    const at = [0.4, ...Array.from({ length: n - 1 }, (_, k) => ((k + 1) * L) / n), L - 0.4];
    for (const t of at) {
      const cx = a[0] + tx * t - nx * setback;
      const cy = a[1] + ty * t - ny * setback;
      const h = w / 2;
      const o1: XY = [cx - tx * h, cy - ty * h];
      const o2: XY = [cx + tx * h, cy + ty * h];
      const span = Math.max(0.08, depth - setback);
      // near an acute corner the full depth would poke through the neighbouring edge: shorten it
      const dep = [span, span * 0.6, span * 0.35].find(
        (dd) => pointInRing([o1[0] - nx * dd, o1[1] - ny * dd], ring) && pointInRing([o2[0] - nx * dd, o2[1] - ny * dd], ring),
      );
      if (dep === undefined) continue;
      const i1: XY = [o1[0] - nx * dep, o1[1] - ny * dep];
      const i2: XY = [o2[0] - nx * dep, o2[1] - ny * dep];
      buf.quad([o1[0], o1[1], z0], [o2[0], o2[1], z0], [o2[0], o2[1], z1], [o1[0], o1[1], z1]);
      buf.quad([i1[0], i1[1], z0], [o1[0], o1[1], z0], [o1[0], o1[1], z1], [i1[0], i1[1], z1]);
      buf.quad([o2[0], o2[1], z0], [i2[0], i2[1], z0], [i2[0], i2[1], z1], [o2[0], o2[1], z1]);
    }
  }
}

/** Edges of `region` that lie on the floor's outer boundary (not against more building): [a, b, outward normal]. */
function outerEdges(region: XY[], floor: PathsD, minLen = 0.3): [XY, XY, XY][] {
  const fp = polygons(floor);
  const out: [XY, XY, XY][] = [];
  for (let i = 0; i < region.length; i++) {
    const a = region[i];
    const b = region[(i + 1) % region.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < minLen) continue;
    const n: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    const m: XY = [(a[0] + b[0]) / 2 + n[0] * 0.08, (a[1] + b[1]) / 2 + n[1] * 0.08];
    if (!inside(m, fp)) out.push([a, b, n]);
  }
  return out;
}

/**
 * The strip `d0`..`d1` inside `region`'s outer edges, i.e. not along more building of `floor` (the floor
 * above stands there). Built by offsetting, so it stays inside the outline at acute corners too.
 */
function edgeBand(region: XY[], floor: PathsD, d0: number, d1: number): PathsD {
  const reg: PathsD = [toPath(region)];
  let band = minus(d0 > 0 ? inset(reg, d0) : reg, inset(reg, d1));
  const more = minus(floor, reg);
  if (more.length && band.length) band = minus(band, inflatePathsD(more, d1 + 0.05, JoinType.Miter, EndType.Polygon, 2, PREC));
  return opened(band, 0.005);
}

/** A low wall along the edges of `region` that lie on the floor's outer boundary (not against the floor above). */
function parapets(buf: Buf, region: XY[], floor: PathsD, z: number, h: number, t: number) {
  slabOf(buf, edgeBand(region, floor, 0, t), z, z + h);
}

/** A thin box along a→b, set back `d0`..`d1` inside the outline (n = outward normal). */
function edgeBox(buf: Buf, a: XY, b: XY, n: XY, d0: number, d1: number, z0: number, z1: number) {
  buf.box(
    [
      [a[0] - n[0] * d0, a[1] - n[1] * d0],
      [b[0] - n[0] * d0, b[1] - n[1] * d0],
      [b[0] - n[0] * d1, b[1] - n[1] * d1],
      [a[0] - n[0] * d1, a[1] - n[1] * d1],
    ],
    z0,
    z1,
  );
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
const toFrame = (f: Frame, p: XY): XY => {
  const dx = p[0] - f.o[0];
  const dy = p[1] - f.o[1];
  return [dx * f.ux[0] + dy * f.ux[1], dx * f.uy[0] + dy * f.uy[1]];
};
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
      const [x, y] = toFrame(f, [q.x, q.y]);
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
const sizeOf = (r: XY[]) => ({ L: Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), W: Math.hypot(r[3][0] - r[0][0], r[3][1] - r[0][1]) });

// ---------------------------------------------------------------------------------------------------
// Planting: low-poly tropical trees (broadleaf rain trees and palms) and shrubs, instanced

const CANOPY_TINTS = [0x2f6a45, 0x3f7d3c, 0x265a3c, 0x4c8a46, 0x2c5f33].map((h) => new THREE.Color(h));
const PALM_TINTS = [0x4f8f3e, 0x5e9a48, 0x417e39].map((h) => new THREE.Color(h));
// mostly greens, a few flowering bougainvillea / ixora accents
const SHRUB_TINTS = [0x2d6640, 0x3b7a3f, 0x24563a, 0x55863f, 0x2f6d48, 0xb8326f, 0xd9822b].map((h) => new THREE.Color(h));

interface ScatterOpts {
  spacing: number; // m between trees (grows on large areas so the count stays bounded)
  max: number;
  salt: string; // stable jitter per grid cell: trees stay put while a vertex is dragged
  palms?: number; // share of palms
  scale?: number;
  planter?: boolean; // raised round planter under each tree (podium decks)
}

/**
 * Grid cells over `polys` (absolute coordinates, quantised spacing, so planting stays put while a vertex is dragged).
 * A thin band (edge planting around a big site) would visit every cell of a huge bounding box for a sliver of hits:
 * there only the cells along its outlines are visited.
 */
function gridCells(polys: { outer: XY[]; holes?: XY[][] }[], spacing: number, area: number, max: number, thin = false) {
  const sp = Math.ceil(Math.max(spacing, Math.sqrt(area / max)) / 1.5) * 1.5;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of polys)
    for (const q of p.outer) {
      x0 = Math.min(x0, q[0]);
      x1 = Math.max(x1, q[0]);
      y0 = Math.min(y0, q[1]);
      y1 = Math.max(y1, q[1]);
    }
  const cells: [number, number][] = [];
  const nx = Math.ceil(x1 / sp) - Math.floor(x0 / sp) + 1;
  const ny = Math.ceil(y1 / sp) - Math.floor(y0 / sp) + 1;
  if (!thin || nx * ny <= 4 * max) {
    for (let i = Math.floor(x0 / sp); i <= Math.ceil(x1 / sp); i++) for (let j = Math.floor(y0 / sp); j <= Math.ceil(y1 / sp); j++) cells.push([i, j]);
    return { sp, cells };
  }
  const seen = new Set<number>();
  const add = (i: number, j: number) => {
    const k = (i + 32768) * 65536 + (j + 32768);
    if (seen.has(k)) return;
    seen.add(k);
    cells.push([i, j]);
  };
  for (const p of polys)
    for (const r of [p.outer, ...(p.holes ?? [])])
      for (let e = 0; e < r.length; e++) {
        const a = r[e];
        const b = r[(e + 1) % r.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const k = Math.max(1, Math.ceil(L / (sp / 2)));
        for (let s = 0; s <= k; s++) {
          const i = Math.floor((a[0] + ((b[0] - a[0]) * s) / k) / sp);
          const j = Math.floor((a[1] + ((b[1] - a[1]) * s) / k) / sp);
          for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) add(i + di, j + dj);
        }
      }
  return { sp, cells };
}

function scatterTrees(kit: Kit, region: PathsD, z: number, o: ScatterOpts) {
  const polys = polygons(region);
  if (!polys.length) return;
  const { sp, cells } = gridCells(polys, o.spacing, pathsArea(region), o.max);
  for (const [i, j] of cells) {
    if (kit.trees.length >= MAX_TREES) return;
    const r = rng(hashStr(`${o.salt}:${i}:${j}`));
    if (r() < 0.16) continue; // clearings, so the planting doesn't read as an orchard grid
    const p: XY = [i * sp + (r() - 0.5) * sp * 0.62, j * sp + (r() - 0.5) * sp * 0.62];
    if (!inside(p, polys)) continue;
    const palm = r() < (o.palms ?? 0);
    const s = (0.8 + r() * 0.4) * (o.scale ?? 1);
    kit.trees.push({
      x: p[0],
      y: p[1],
      z: z + (o.planter ? 0.45 : 0),
      s,
      h: 0.9 + r() * 0.45,
      w: Math.min(0.8 + r() * 0.42, 1.4 / s), // canopy radius ≤ 2.4 m
      tint: Math.floor(r() * 15),
      palm,
      planter: o.planter ? 1.2 + r() * 0.35 : 0,
    });
  }
}

function scatterShrubs(kit: Kit, region: PathsD, z: number, spacing: number, max: number, salt: string, scale = 1, thin = false) {
  const polys = polygons(region);
  if (!polys.length) return;
  const { sp, cells } = gridCells(polys, spacing, pathsArea(region), max, thin);
  for (const [i, j] of cells) {
    if (kit.shrubs.length >= MAX_SHRUBS) return;
    const r = rng(hashStr(`${salt}:${i}:${j}`));
    const p: XY = [i * sp + (r() - 0.5) * sp * 0.7, j * sp + (r() - 0.5) * sp * 0.7];
    if (!inside(p, polys)) continue;
    const f = r();
    kit.shrubs.push({ x: p[0], y: p[1], z, s: (0.55 + r() * 0.5) * scale, tint: f < 0.1 ? 5 : f < 0.17 ? 6 : Math.floor(r() * 5) });
  }
}

function plantMeshes(group: THREE.Group, trees: TreeI[], shrubs: ShrubI[]) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 0, 1);
  const P = new THREE.Vector3();
  const S = new THREE.Vector3();
  const spin = (k: number) => q.setFromAxisAngle(up, (k * 2.399) % (Math.PI * 2));
  const add = (mesh: THREE.InstancedMesh) => {
    mesh.renderOrder = 1;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  };
  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.2, 2.6, 5);
    trunkGeo.rotateX(Math.PI / 2);
    const trunk = new THREE.InstancedMesh(trunkGeo, MAT.trunk(), trees.length);
    trees.forEach((t, k) => {
      const th = t.palm ? 2.3 * t.s * t.h : t.s * t.h;
      const tw = t.palm ? 0.7 * t.w : t.w;
      trunk.setMatrixAt(k, m.compose(P.set(t.x, t.y, t.z + 1.3 * th), spin(k), S.set(tw, tw, th)));
    });
    add(trunk);
  }
  const broad = trees.filter((t) => !t.palm);
  if (broad.length) {
    const g = new THREE.IcosahedronGeometry(1.7, 0);
    g.scale(1, 1, 1.2);
    const canopy = new THREE.InstancedMesh(g, MAT.canopy(), broad.length);
    broad.forEach((t, k) => {
      canopy.setMatrixAt(k, m.compose(P.set(t.x, t.y, t.z + 3.6 * t.s * t.h), spin(k), S.set(t.s * t.w, t.s * t.w, t.s * t.h)));
      canopy.setColorAt(k, CANOPY_TINTS[t.tint % CANOPY_TINTS.length]);
    });
    add(canopy);
  }
  const palms = trees.filter((t) => t.palm);
  if (palms.length) {
    // fronds: a shallow open cone, apex up, drooping over the trunk top
    const g = new THREE.ConeGeometry(2.3, 1.0, 7, 1, true);
    g.rotateX(Math.PI / 2);
    const crown = new THREE.InstancedMesh(g, MAT.canopy(), palms.length);
    palms.forEach((t, k) => {
      const top = t.z + 2.6 * 2.3 * t.s * t.h;
      crown.setMatrixAt(k, m.compose(P.set(t.x, t.y, top - 0.15), spin(k * 3), S.set(t.s, t.s, t.s)));
      crown.setColorAt(k, PALM_TINTS[t.tint % PALM_TINTS.length]);
    });
    add(crown);
  }
  const potted = trees.filter((t) => t.planter > 0);
  if (potted.length) {
    // raised round planters on podium decks: coping-stone wall, planted top
    const g = new THREE.CylinderGeometry(1, 1.05, 1, 12);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.5);
    const pots = new THREE.InstancedMesh(g, [MAT.planter(), MAT.green(), MAT.green()], potted.length);
    potted.forEach((t, k) => pots.setMatrixAt(k, m.compose(P.set(t.x, t.y, t.z - 0.45), spin(k), S.set(t.planter, t.planter, 0.45))));
    add(pots);
  }
  if (shrubs.length) {
    const g = new THREE.IcosahedronGeometry(0.6, 0);
    g.scale(1, 1, 0.8);
    const sh = new THREE.InstancedMesh(g, MAT.shrub(), shrubs.length);
    shrubs.forEach((s, k) => {
      sh.setMatrixAt(k, m.compose(P.set(s.x, s.y, s.z + 0.4 * s.s), spin(k), S.set(s.s, s.s, s.s)));
      sh.setColorAt(k, SHRUB_TINTS[s.tint % SHRUB_TINTS.length]);
    });
    add(sh);
  }
}

// ---------------------------------------------------------------------------------------------------
// Decks: podium sky-gardens and courtyard gardens

interface GardenOpts {
  pool: 'resort' | 'lap' | null;
  pergola: boolean;
  band: number; // paved promenade along the parapets and the walls of the floors above
  treeInset: number; // tree trunks this far from any wall or parapet (planters up to 1.55 m radius)
  salt: string;
}

/**
 * A landscaped deck: a paved promenade along its edges and cross walks on big decks, lawn with trees in
 * raised planters and shrub borders, and (condo / hotel) a pool with a timber sun-deck, loungers and a
 * pergola. Amenities stay ≥ 2.5 m from parapets and the walls of the floors above.
 */
function deckGarden(kit: Kit, region: PathsD, z: number, o: GardenOpts) {
  const polys = polygons(region);
  if (!polys.length) return;
  const largest = [...polys].sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)))[0];
  const fr = frameOf(largest.outer);
  const core = inset(region, o.band);
  const lawn = core;
  const pave = minus(region, core);
  // Drawn directly at z (the caller omits slab.cap on exposed decks), so paving and lawn are strictly
  // disjoint with nothing coplanar underneath them — eliminates MapLibre depth-buffer z-fighting.
  caps(kit.buf(MAT.paving()), pave, z, 8);
  caps(kit.buf(MAT.green()), lawn, z);

  // amenities, ≥ 2.5 m clear of parapets and tower walls
  let free = inset(region, Math.max(2.5, o.band + 0.5));
  const used: XY[][] = [];
  const take = (r: XY[], gap: number) => {
    used.push(r);
    free = minus(free, grow(r, gap));
  };
  const centre = (x: number, y: number) => Math.hypot(x, y);
  if (o.pool && free.length) {
    const resort = o.pool === 'resort';
    const pool = resort ? placeShrinking(free, fr, 24, 9, 9, 4, centre) : placeShrinking(free, fr, 22, 3.4, 10, 2.6, (x, y) => Math.abs(y) * 2 + Math.abs(x) * 0.2);
    if (pool) {
      const { L, W } = sizeOf(pool.ring);
      const deckBand = resort ? 2.6 : 1.6;
      // timber sun-deck wrapping the pool, clipped to the free area
      const deckPs = minus(meet(grow(pool.ring, deckBand), free), [toPath(pool.ring)]);
      slabOf(kit.buf(MAT.deck()), deckPs, z, z + 0.26);
      kit.buf(MAT.coping()).box(pool.ring, z, z + 0.44);
      kit.buf(MAT.water()).cap(rectAt(fr, pool.cx, pool.cy, L - 0.6, W - 0.6), [], z + 0.52);
      // loungers along both long sides where the deck has room
      const lounger = kit.buf(MAT.cushion());
      for (const side of [-1, 1])
        for (let x = -L / 2 + 1; x <= L / 2 - 1; x += 1.6) {
          const r = rectAt(fr, pool.cx + x, pool.cy + side * (W / 2 + 0.25 + 1.05), 0.75, 1.9);
          if (fits(r, deckPs)) lounger.box(r, z + 0.26, z + 0.6);
        }
      used.push(pool.ring);
      free = minus(free, grow(pool.ring, deckBand + 1.2));
      if (o.pergola) {
        const near = (x: number, y: number) => Math.hypot(x - pool.cx, y - pool.cy);
        const pg = placeShrinking(free, fr, 8, 5, 5, 3.4, near);
        if (pg) {
          pergola(kit.buf(MAT.timber()), fr, pg, z, 2.8);
          kit.buf(MAT.deck()).box(pg.ring, z, z + 0.24);
          take(pg.ring, 1.2);
        }
      }
    }
  }
  // trees in raised planters on the lawn, shrubs along its edges, clear of the amenities
  const busy: PathsD = used.flatMap((r) => grow(r, 3));
  scatterTrees(kit, minus(inset(lawn, Math.max(0.5, o.treeInset - o.band)), busy), z, {
    spacing: 7.5,
    max: 220,
    salt: o.salt,
    palms: 0.22,
    scale: 0.85,
    planter: true,
  });
  scatterShrubs(kit, minus(minus(inset(lawn, 0.5), inset(lawn, 1.5)), busy), z, 2.4, 500, `${o.salt}:edge`, 1, true);
}

/** Open timber pergola over a placed rectangle: posts, two beams along its length, slats across. */
function pergola(buf: Buf, fr: Frame, at: Placed, z: number, h: number) {
  const { L, W } = sizeOf(at.ring);
  const post = 0.22;
  for (const sx of [-1, 0, 1])
    for (const sy of [-1, 1]) buf.box(rectAt(fr, at.cx + (sx * (L - post)) / 2, at.cy + (sy * (W - post)) / 2, post, post), z, z + h - 0.2);
  for (const sy of [-1, 1]) buf.box(rectAt(fr, at.cx, at.cy + (sy * (W - post)) / 2, L, 0.2), z + h - 0.25, z + h - 0.05);
  for (let x = -L / 2 + 0.3; x <= L / 2 - 0.3; x += 0.45) buf.box(rectAt(fr, at.cx + x, at.cy, 0.08, W + 0.3), z + h - 0.05, z + h + 0.03);
}

/** EIA-light terraces: terracotta planter boxes with shrubs along the open (balustrade) edges. */
function terracePlanters(kit: Kit, region: XY[], floor: PathsD, z: number, salt: string) {
  const box = kit.buf(MAT.terracotta());
  const top = kit.buf(MAT.green());
  for (const [a, b, n] of outerEdges(region, floor, 2.2)) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const trim = 0.75; // keeps boxes on neighbouring edges apart at the corners
    if (L < 2 * trim + 1) continue;
    const a2: XY = [a[0] + t[0] * trim, a[1] + t[1] * trim];
    const b2: XY = [b[0] - t[0] * trim, b[1] - t[1] * trim];
    const ring: XY[] = [
      [a2[0] - n[0] * 0.12, a2[1] - n[1] * 0.12],
      [b2[0] - n[0] * 0.12, b2[1] - n[1] * 0.12],
      [b2[0] - n[0] * 0.67, b2[1] - n[1] * 0.67],
      [a2[0] - n[0] * 0.67, a2[1] - n[1] * 0.67],
    ];
    if (!ring.every((q) => pointInRing(q, region))) continue;
    box.sides(ring, z, z + 0.5);
    top.cap(ring, [], z + 0.47);
    const r = rng(hashStr(`${salt}:${a[0].toFixed(1)},${a[1].toFixed(1)}`));
    const span = L - 2 * trim;
    const k = Math.max(1, Math.round(span / 0.95));
    for (let i = 0; i < k; i++) {
      const s = ((i + 0.5) * span) / k;
      const f = r();
      kit.shrubs.push({
        x: a2[0] + t[0] * s - n[0] * 0.4,
        y: a2[1] + t[1] * s - n[1] * 0.4,
        z: z + 0.45,
        s: 0.42 + r() * 0.3,
        tint: f < 0.16 ? 5 : f < 0.24 ? 6 : Math.floor(r() * 5),
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Roofs: plant, amenities, crowns (everything ≤ 1.45 m above the deck, inside the parapet line)

interface RoofCtx {
  d: Design;
  type: BuildingType;
  kit: Kit;
}

/** Signature crown along a tower roof's parapet: fins (hotel gold, condo warm white) or a solid band (office), lit rail on top. */
function crownTrim(kit: Kit, ring: XY[], floor: PathsD, z: number, type: BuildingType) {
  const cfg = CROWN[type];
  const frame = kit.buf(MAT.crown(type));
  const z0 = z + PARAPET_H;
  const zr = z + PLANT_H - 0.1;
  const rail = edgeBand(ring, floor, 0.03, 0.17);
  slabOf(kit.buf(MAT.crownGlow(type)), rail, zr, z + PLANT_H);
  if (cfg.band) {
    slabOf(frame, edgeBand(ring, floor, 0.05, 0.12), z0, zr);
    return;
  }
  // fins on the parapet's centre line, under the lit rail
  const onRail = polygons(rail);
  for (const c of polygons(inset([toPath(ring)], 0.1)))
    for (const r of [c.outer, ...c.holes])
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.3) continue;
        const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        const k = Math.max(1, Math.round(L / cfg.every));
        for (let j = 0; j < k; j++) {
          const s = ((j + 0.5) * L) / k;
          const m: XY = [a[0] + t[0] * s, a[1] + t[1] * s];
          if (!inside(m, onRail)) continue;
          const fin: XY[] = [
            [m[0] - t[0] * 0.04 + t[1] * 0.05, m[1] - t[1] * 0.04 - t[0] * 0.05],
            [m[0] + t[0] * 0.04 + t[1] * 0.05, m[1] + t[1] * 0.04 - t[0] * 0.05],
            [m[0] + t[0] * 0.04 - t[1] * 0.05, m[1] + t[1] * 0.04 + t[0] * 0.05],
            [m[0] - t[0] * 0.04 - t[1] * 0.05, m[1] - t[1] * 0.04 + t[0] * 0.05],
          ];
          frame.box(fin, z0, zr);
        }
      }
}

/** Office roof: louvred chillers by the core, then PV rows over the rest. */
function officeRoof(kit: Kit, allowed: PathsD, fr: Frame, z: number, near: (x: number, y: number) => number): PathsD {
  for (let i = 0; i < 3; i++) {
    const ch = placeShrinking(allowed, fr, 4.6, 2.4, 3.2, 1.8, near);
    if (!ch) break;
    kit.buf(MAT.louvre()).sides(ch.ring, z, z + 1.25);
    kit.buf(MAT.plantTop()).cap(ch.ring, [], z + 1.25);
    const { L } = sizeOf(ch.ring);
    const fan = kit.buf(MAT.fan());
    for (const sx of L > 3.6 ? [-1, 1] : [0]) {
      const fc: XY = [ch.cx + (sx * L) / 4, ch.cy];
      const disc: XY[] = Array.from({ length: 12 }, (_, k) => toWorld(fr, fc[0] + 0.75 * Math.cos((k * Math.PI) / 6), fc[1] + 0.75 * Math.sin((k * Math.PI) / 6)));
      fan.cap(disc, [], z + 1.27);
    }
    allowed = minus(allowed, grow(ch.ring, 1.0));
  }
  solarRows(kit, inset(allowed, 0.4), fr, z);
  return allowed;
}

/** PV rows across the free roof: modules tilted ~20°, low edge 0.35 m, high edge ≤ 1.1 m above the deck. */
function solarRows(kit: Kit, allowed: PathsD, fr: Frame, z: number) {
  if (!allowed.length) return;
  const rings = allowed.map((p) => p.map((q) => toFrame(fr, [q.x, q.y])));
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const r of rings)
    for (const [, y] of r) {
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const spans = (y: number) => {
    const xs: number[] = [];
    for (const r of rings)
      for (let i = 0, j = r.length - 1; i < r.length; j = i++)
        if (r[j][1] <= y !== r[i][1] <= y) xs.push(r[j][0] + ((y - r[j][1]) / (r[i][1] - r[j][1])) * (r[i][0] - r[j][0]));
    xs.sort((p, q) => p - q);
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
    return out;
  };
  const both = (A: [number, number][], B: [number, number][]) =>
    A.flatMap(([a0, a1]) => B.map(([b0, b1]): [number, number] => [Math.max(a0, b0), Math.min(a1, b1)]).filter(([p, q]) => q - p > 2.2));
  const pv = kit.buf(MAT.pv());
  const back = kit.buf(MAT.fan());
  const D = 1.7; // module depth along the slope's plan projection
  let rows = 0;
  for (let y = y0 + 0.3; y + D <= y1 - 0.3 && rows < 80; y += 3, rows++) {
    for (const [xa, xb] of both(both(spans(y + 0.01), spans(y + D - 0.01)), spans(y + D / 2))) {
      const a0 = toWorld(fr, xa + 0.2, y);
      const b0 = toWorld(fr, xb - 0.2, y);
      const b1 = toWorld(fr, xb - 0.2, y + D);
      const a1 = toWorld(fr, xa + 0.2, y + D);
      const len = xb - xa - 0.4;
      pv.quad([a0[0], a0[1], z + 0.35], [b0[0], b0[1], z + 0.35], [b1[0], b1[1], z + 1.0], [a1[0], a1[1], z + 1.0], [0, 0, len / 1.7, 1]);
      back.quad([a1[0], a1[1], z + 0.2], [b1[0], b1[1], z + 0.2], [b1[0], b1[1], z + 1.0], [a1[0], a1[1], z + 1.0]);
    }
  }
}

/** Plant overrun, helipad (tallest high-rise roof), crown (towers) and per-type amenities on one roof island. */
function roofItems(c: RoofCtx, f: Floor, roofPs: PathsD, floorPs: PathsD, o: { helipad: boolean; crown: boolean }) {
  const { d, type, kit } = c;
  const z = f.z1;
  const isles = polygons(roofPs);
  if (o.crown) for (const p of isles) crownTrim(kit, p.outer, floorPs, z, type);
  let allowed = inset(roofPs, PARAPET_T + 0.8);
  if (!allowed.length) return;
  const largest = [...isles].sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)))[0];
  if (!largest) return;
  const fr = frameOf(largest.outer);
  const take = (r: XY[], gap: number) => {
    allowed = minus(allowed, grow(r, gap));
  };

  // refuge / helipad pad on the tallest high-rise roof
  if (o.helipad && d.regime === 'C' && (d.totals?.deck ?? 0) >= 23) {
    const pad = place(allowed, fr, 10, 10, (x, y) => -Math.abs(x) + Math.abs(y) * 0.5);
    if (pad) {
      const b = kit.buf(MAT.helipad());
      b.cap(pad.ring, [], z + 0.18, 10, toWorld(fr, pad.cx, pad.cy), fr.ux);
      b.sides(pad.ring, z, z + 0.18);
      take(pad.ring, 1.5);
    }
  }

  // core / plant overrun, louvred, recessed from the edges
  const core = placeShrinking(allowed, fr, 9, 7, 3, 3, (x, y) => Math.hypot(x, y));
  const coreAt: XY = core ? [core.cx, core.cy] : [0, 0];
  if (core) {
    walls(kit.buf(facadeMaterial('parking')), core.ring, z, z + PLANT_H, 0, 0.25);
    kit.buf(MAT.slab(type)).cap(core.ring, [], z + PLANT_H);
    take(core.ring, 1.2);
  }

  if (type === 'office') {
    officeRoof(kit, allowed, fr, z, (x, y) => Math.hypot(x - coreAt[0], y - coreAt[1]));
    return;
  }

  // dormitories: a communal roof garden rather than a pool deck
  if (type !== 'dorm') allowed = skyDeck(kit, type, allowed, fr, z);
  // low-rise blocks: the rest of the roof becomes a garden (tower roofs keep their plant and crown)
  if (!o.crown || type === 'dorm') roofGarden(kit, allowed, fr, z, d.id === 'eialight', `roof:${d.id}:${f.level}`);
}

/** Condo / hotel roof amenities: a glowing pool with a timber sky-deck, then a shade frame (condo) or a lounge (hotel). Returns the roof still free. */
function skyDeck(kit: Kit, type: BuildingType, allowed: PathsD, fr: Frame, z: number): PathsD {
  const take = (r: XY[], gap: number) => {
    allowed = minus(allowed, grow(r, gap));
  };
  const pool = placeShrinking(allowed, fr, 18, 4.5, 6, 3, (x, y) => -Math.abs(y) * 2 + Math.abs(x) * 0.3);
  if (!pool) return allowed;
  const { L, W } = sizeOf(pool.ring);
  kit.buf(MAT.coping()).box(pool.ring, z, z + 0.36);
  kit.buf(MAT.water()).cap(rectAt(fr, pool.cx, pool.cy, L - 0.6, W - 0.6), [], z + 0.44);
  take(pool.ring, 0.2);
  // deck on the side facing the roof centre
  const side = pool.cy > 0 ? -1 : 1;
  const dw = 2.6;
  const deckAt: Placed = { ring: rectAt(fr, pool.cx, pool.cy + side * (W / 2 + 0.2 + dw / 2), L, dw), cx: pool.cx, cy: pool.cy + side * (W / 2 + 0.2 + dw / 2) };
  if (!fits(deckAt.ring, allowed)) return allowed;
  kit.buf(MAT.deck()).box(deckAt.ring, z, z + 0.22);
  take(deckAt.ring, 0.6);
  if (type === 'condo' || type === 'mixed') {
    // warm timber shade frame over the sky-deck (open slats, within the plant allowance)
    shadeFrame(kit.buf(MAT.timber()), fr, deckAt, L, dw, z);
    return allowed;
  }
  // hotel: a rooftop lounge deck with loungers beside the pool
  const lounge = placeShrinking(allowed, fr, 12, 6, 6, 3.5, (x, y) => Math.hypot(x - deckAt.cx, y - deckAt.cy));
  if (!lounge) return allowed;
  kit.buf(MAT.deck()).box(lounge.ring, z, z + 0.16);
  take(lounge.ring, 0.6);
  const ls = sizeOf(lounge.ring);
  const cushions = kit.buf(MAT.cushion());
  for (let x = -ls.L / 2 + 0.9; x <= ls.L / 2 - 0.9; x += 1.5)
    cushions.box(rectAt(fr, lounge.cx + x, lounge.cy - ls.W / 2 + 1.35, 0.75, 1.9), z + 0.16, z + 0.5);
  // flowering planters along the far side of the lounge
  if (ls.W >= 4.5)
    for (let x = -ls.L / 2 + 1.5; x <= ls.L / 2 - 1.5; x += 3) {
      const [px, py] = toWorld(fr, lounge.cx + x, lounge.cy + ls.W / 2 - 0.8);
      kit.shrubs.push({ x: px, y: py, z: z + 0.16, s: 0.6, tint: 5 });
    }
  return allowed;
}

/**
 * Roof garden over a low-rise roof's free area: raised planted beds (terracotta on EIA-light) between
 * paved walks every ~9 m, shrubs on the beds. Beds 0.42 m + shrubs ≤ 0.92 m stay under the plant allowance.
 */
function roofGarden(kit: Kit, allowed: PathsD, fr: Frame, z: number, warm: boolean, salt: string) {
  const free = inset(allowed, 0.3);
  if (pathsArea(free) < 40) return;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of free)
    for (const q of p) {
      const [x, y] = toFrame(fr, [q.x, q.y]);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const walks: PathsD = [];
  const W = 1.8;
  for (let x = x0 + 9; x < x1 - 4; x += 9) walks.push(toPath(rectAt(fr, x, (y0 + y1) / 2, W, y1 - y0 + 2)));
  for (let y = y0 + 8; y < y1 - 4; y += 8) walks.push(toPath(rectAt(fr, (x0 + x1) / 2, y, x1 - x0 + 2, W)));
  const beds = opened(walks.length ? minus(free, walks) : free, 0.7);
  if (!beds.length) return;
  caps(kit.buf(MAT.paving()), allowed, z + 0.18, 8);
  const wall = kit.buf(warm ? MAT.terracotta() : MAT.planter());
  const soil = kit.buf(MAT.green());
  for (const p of polygons(beds)) {
    wall.sides(p.outer, z + 0.18, z + 0.48);
    for (const h of p.holes) wall.sides(h, z + 0.18, z + 0.48);
    soil.cap(p.outer, p.holes, z + 0.46);
  }
  scatterShrubs(kit, inset(beds, 0.45), z + 0.46, 2.4, 400, salt);
}

/** Low open timber frame over the condo sky-deck: posts and slats, top at 1.45 m. */
function shadeFrame(buf: Buf, fr: Frame, deck: Placed, L: number, W: number, z: number) {
  const top = z + PLANT_H;
  for (const sx of [-1, 0, 1])
    for (const sy of [-1, 1]) buf.box(rectAt(fr, deck.cx + (sx * (L - 0.15)) / 2, deck.cy + (sy * (W - 0.15)) / 2, 0.15, 0.15), z + 0.16, top - 0.1);
  for (const sy of [-1, 1]) buf.box(rectAt(fr, deck.cx, deck.cy + (sy * (W - 0.15)) / 2, L, 0.15), top - 0.22, top - 0.1);
  for (let x = -L / 2 + 0.25; x <= L / 2 - 0.25; x += 0.5) buf.box(rectAt(fr, deck.cx + x, deck.cy, 0.07, W), top - 0.1, top);
}

// ---------------------------------------------------------------------------------------------------
// Facade articulation per building type (all of it between the slab edge and the recessed glazing)

interface Articulation {
  recess: number; // glazing behind the slab edge (condo: a balcony; shops: an arcade)
  band: number; // slab-edge / spandrel band at the top of each floor
  every: number; // fin / mullion spacing
  finW: number;
  fin: 'slab' | 'bronze' | 'alu';
  balcony: boolean; // glass balustrade at the slab edge
  juliet?: boolean; // a slim metal rail just in front of the glazing, at sill height
}

const ARTIC: Record<FacadeKind, Articulation> = {
  // projecting balcony rhythm: deep recess, glass balustrades, solid privacy fins between residential bays
  condo: { recess: 1.15, band: 0.3, every: 4.2, finW: 0.2, fin: 'slab', balcony: true },
  mixed: { recess: 1.15, band: 0.3, every: 4.2, finW: 0.2, fin: 'slab', balcony: true },
  // compact studios: shallow window reveals, narrow plaster fins every 2.4 m, Juliet rails
  dorm: { recess: 0.45, band: 0.26, every: 2.4, finW: 0.14, fin: 'slab', balcony: false, juliet: true },
  // bronze / champagne mullions over the warm hotel glazing
  hotel: { recess: 0.5, band: 0.34, every: 3, finW: 0.12, fin: 'bronze', balcony: false },
  // sleek aluminium curtain-wall mullions and a pronounced spandrel band
  office: { recess: 0.34, band: 0.72, every: 3, finW: 0.1, fin: 'alu', balcony: false },
  parking: { recess: 0.28, band: 0.32, every: 6, finW: 0.2, fin: 'slab', balcony: false },
  ground: { recess: 0.28, band: 0.32, every: 6, finW: 0.2, fin: 'slab', balcony: false },
  // shopfront arcade: glazing 1.2 m behind the slab edge between stout piers, a deep sign band above
  retail: { recess: 1.2, band: 0.45, every: 6, finW: 0.45, fin: 'slab', balcony: false },
};

/** Does a wall with outward normal `n` face one of the streets? */
const facesStreet = (n: XY, street: readonly XY[]) => street.some((q) => q[0] * n[0] + q[1] * n[1] > 0.7);

/** Facade walls along `ring`, the street-facing edges in `onStreet`'s material, the rest in `other`'s (same tiling). */
function wallsByStreet(onStreet: Buf, other: Buf, ring: XY[], z0: number, z1: number, street: readonly XY[]) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) continue;
    const n: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    (facesStreet(n, street) ? onStreet : other).quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], [s / TILE_W, 0, (s + L) / TILE_W, 1]);
    s += L;
  }
}

/**
 * Shop awnings: canvas blades in the arcade on the street faces, between the piers `fins` puts there (same spacing),
 * kept 1.3 m from every corner so blades on neighbouring faces never overlap. Inside the outline, in front of the
 * recessed shop glazing.
 */
function shopAwnings(kit: Kit, ring: XY[], street: readonly XY[], z: number) {
  const A = ARTIC.retail;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 4) continue;
    const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const n: XY = [t[1], -t[0]];
    if (!facesStreet(n, street)) continue;
    const k = Math.max(1, Math.round(L / A.every));
    const piers = L >= Math.max(4, 1.4 * A.every) ? [0.4, ...Array.from({ length: k - 1 }, (_, j) => ((j + 1) * L) / k), L - 0.4] : [0, L];
    for (let j = 0; j + 1 < piers.length; j++) {
      const s0 = Math.max(piers[j] + A.finW / 2 + 0.12, A.recess + 0.1);
      const s1 = Math.min(piers[j + 1] - A.finW / 2 - 0.12, L - A.recess - 0.1);
      if (s1 - s0 < 1.2) continue;
      const p0: XY = [a[0] + t[0] * s0, a[1] + t[1] * s0];
      const p1: XY = [a[0] + t[0] * s1, a[1] + t[1] * s1];
      const tint = hashStr(`${p0[0].toFixed(1)},${p0[1].toFixed(1)}`);
      edgeBox(kit.buf(MAT.awning(tint)), p0, p1, n, 0.06, A.recess - 0.08, z, z + 0.12);
    }
  }
}

/** Hotel arrival: a double-height champagne portal with a lit soffit on the street side of the ground floor. */
function arrivalPortal(kit: Kit, floors: Floor[]) {
  const ground = floors.find((f) => f.level === 1);
  const top = floors[floors.length - 1];
  if (!ground || !top) return;
  const centroid = (rs: XY[][]): XY => {
    let a = 0;
    let x = 0;
    let y = 0;
    for (const r of rs) {
      const s = Math.abs(signedArea(r));
      a += s;
      x += (s * r.reduce((t, p) => t + p[0], 0)) / r.length;
      y += (s * r.reduce((t, p) => t + p[1], 0)) / r.length;
    }
    return a > 0 ? [x / a, y / a] : [0, 0];
  };
  const g = centroid(ground.rings);
  const t = centroid(top.rings);
  // the street side: away from where the upper floors (tower, courtyard wings, terraces) sit back
  const off = Math.hypot(g[0] - t[0], g[1] - t[1]);
  const dir: XY | null = off > 1 ? [(g[0] - t[0]) / off, (g[1] - t[1]) / off] : null;
  let best: { a: XY; b: XY; n: XY; L: number } | null = null;
  let bestScore = 0;
  for (const r of ground.rings.filter((q) => q.length >= 3).map(ccw))
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 14) continue;
      const n: XY = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
      const score = L * (dir ? Math.max(0, n[0] * dir[0] + n[1] * dir[1]) ** 2 + 0.02 : 1);
      if (score > bestScore) {
        bestScore = score;
        best = { a, b, n, L };
      }
    }
  if (!best) return;
  const { a, b, n, L } = best;
  const tt: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const w = Math.min(16, 0.5 * L);
  const at = (s: number): XY => [a[0] + tt[0] * (L / 2 + s), a[1] + tt[1] * (L / 2 + s)];
  const frame = kit.buf(MAT.crown('hotel'));
  const zTop = ground.z1 - ARTIC.ground.band - 0.25;
  const zLintel = zTop - 0.75;
  const R = ARTIC.ground.recess;
  // champagne pylons and lintel framing a double-height entrance (their backs run into the lobby)
  for (const s of [-w / 2, w / 2 - 0.9]) edgeBox(frame, at(s), at(s + 0.9), n, 0.03, R + 0.4, 0, zTop);
  edgeBox(frame, at(-w / 2), at(w / 2), n, 0.03, R + 0.4, zLintel, zTop);
  // a slim canopy blade across the opening
  edgeBox(frame, at(-w / 2 + 0.9), at(w / 2 - 0.9), n, 0.03, R, 3.1, 3.24);
  // the lit lobby glass inside the frame, just in front of the recessed glazing
  const p = at(-w / 2 + 0.9);
  const q = at(w / 2 - 0.9);
  const g0 = R - 0.02;
  kit
    .buf(MAT.glowWarm())
    .quad([p[0] - n[0] * g0, p[1] - n[1] * g0, 0.05], [q[0] - n[0] * g0, q[1] - n[1] * g0, 0.05], [q[0] - n[0] * g0, q[1] - n[1] * g0, zLintel], [p[0] - n[0] * g0, p[1] - n[1] * g0, zLintel]);
}

// ---------------------------------------------------------------------------------------------------

function siteRing(d: Design, plot?: XY[]): XY[] | null {
  if (plot && plot.length >= 3) return plot;
  const s = (d as unknown as { site?: unknown }).site;
  if (Array.isArray(s) && s.length >= 3 && Array.isArray(s[0])) return s as XY[];
  return null;
}

function siteGround(group: THREE.Group, kit: Kit, d: Design, site: XY[] | null, ground: XY[][]) {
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
    for (const p of polygons(road)) rb.cap(p.outer, p.holes, 0.18);
    if (!rb.empty) {
      const mesh = new THREE.Mesh(rb.geometry(), MAT.fireRoad());
      mesh.renderOrder = 1;
      group.add(mesh);
      for (const p of polygons(road)) {
        const line = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints(p.outer.map((q) => new THREE.Vector3(q[0], q[1], 0.22))),
          new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.7 }),
        );
        group.add(line);
      }
    }
  }
  if (planted.length) {
    const pb = new Buf();
    for (const p of polygons(planted)) pb.cap(p.outer, p.holes, 0.12);
    if (!pb.empty) {
      const mesh = new THREE.Mesh(pb.geometry(), MAT.planted());
      mesh.renderOrder = 1;
      group.add(mesh);
      // canopies (radius ≤ 2.4 m) stay clear of facades: trunks ≥ 2.6 m in from the building / fire road edge
      scatterTrees(kit, inset(planted, 2.6), 0.12, { spacing: 6, max: 260, salt: 'site', palms: 0.18 });
      scatterShrubs(kit, minus(inset(planted, 0.6), inset(planted, 1.4)), 0.14, 2.6, 420, 'site:edge', 1, true);
    }
  }
}

// ---------------------------------------------------------------------------------------------------

export function designObject(d: Design, type: BuildingType, plot?: XY[]): THREE.Group {
  const group = new THREE.Group();
  const floors = [...d.floors].sort((a, b) => a.level - b.level);
  const kit = new Kit();
  const warm = d.id === 'eialight'; // boutique palette: sandstone slab edges, terracotta fins and planters
  const slabMat = MAT.slab(type, warm);
  const ctx: RoofCtx = { d, type, kit };
  const mainKind = facadeKind(type, 'main');
  const street = d.street ?? [];

  // memo per call: tower floors repeat the same plate many times
  const insetMemo = new Map<string, XY[][]>();
  const capMemo = new Map<string, { outer: XY[]; holes: XY[][] }[]>();
  const ringsOf = (f: Floor) => f.rings.filter((r) => r.length >= 3).map(ccw);

  // fins run through every stretch of identical floors of one facade kind
  let run: { key: string; kind: FacadeKind; rings: XY[][]; z0: number; z1: number } | null = null;
  const endRun = () => {
    if (!run) return;
    const A = ARTIC[run.kind];
    const mat = warm && run.kind === mainKind ? MAT.terracotta() : A.fin === 'bronze' ? MAT.bronze() : A.fin === 'alu' ? MAT.alu() : slabMat;
    // Set condo privacy fins cleanly behind the glass balcony rail (18 cm vs 4 cm) so they never z-fight.
    const finSetback = A.balcony ? 0.18 : 0.02;
    for (const r of run.rings) fins(kit.buf(mat), r, run.z0, run.z1, A.every, A.finW, A.recess, finSetback);
    run = null;
  };

  floors.forEach((f: Floor, fi) => {
    const rings = ringsOf(f);
    if (!rings.length) return;
    const key = ringKey(rings);
    // condo over shops: the ground floor's street faces are a shopfront arcade
    const shopfront = type === 'mixed' && f.level === 1 && f.retailArea > 0.5 && street.length > 0;
    const kind: FacadeKind = shopfront ? 'retail' : facadeKind(type, f.use);
    const A = ARTIC[kind];
    const storeys = kind === 'ground' || kind === 'retail' ? 1 : STOREYS;
    const k = (f.level - 1) % storeys;
    const v0 = k / storeys;
    const v1 = (k + 1) / storeys;
    const zt = f.z1 - A.band;

    const gKey = `${key}#${A.recess}`;
    let glazing = insetMemo.get(gKey);
    if (!glazing) {
      const r = inset(toPaths(rings), A.recess)
        .map(fromPath)
        .filter((q) => Math.abs(signedArea(q)) > 0.5)
        .map(ccw);
      glazing = r.length ? r : rings;
      insetMemo.set(gKey, glazing);
    }
    if (shopfront) {
      const shops = kit.buf(facadeMaterial('retail', warm));
      const lobby = kit.buf(facadeMaterial('ground', warm));
      for (const g of glazing) wallsByStreet(shops, lobby, g, f.z0, zt, street);
      // awning blades under the sign transom (the texture's top fifth)
      for (const r of rings) shopAwnings(kit, r, street, Math.min(3.0, 0.72 * zt));
    } else {
      const fac = kit.buf(facadeMaterial(kind, warm));
      for (const g of glazing) walls(fac, g, f.z0, zt, v0, v1);
    }

    let cps = capMemo.get(key);
    if (!cps) {
      cps = polygons(toPaths(rings));
      capMemo.set(key, cps);
    }
    // rings with nothing above them are roofs: the building's top, or a lower tower of a staggered cluster
    const next = floors[fi + 1];
    const nextRings = next ? ringsOf(next) : [];
    const same = !!next && ringKey(nextRings) === key;
    const nextPs = toPaths(nextRings);
    const isRoof = rings.map((r) => !next || (!same && pathsArea(meet([toPath(r)], nextPs)) < 1));
    const crowned = (ri: number) => f.part === 'tower' && isRoof[ri];
    const slab = kit.buf(slabMat);
    // slab edge / spandrel band at the true outline; a tower's top band takes its crown's accent colour
    rings.forEach((r, ri) => (crowned(ri) ? kit.buf(MAT.crown(type)) : slab).sides(r, zt, f.z1));
    const floorPs = toPaths(rings);
    const exposed = same ? [] : opened(next ? minus(floorPs, nextPs) : floorPs, 0.6);
    const hasExposed = exposed.length > 0 && pathsArea(exposed) >= 2;
    // Emit slab.cap ONLY where no exposed roof/deck finish replaces it (eliminates coplanar z-fighting on
    // podium parks, terraces and roofs).
    if (!hasExposed) {
      for (const p of cps) slab.cap(p.outer, p.holes, f.z1);
    } else if (next) {
      const covered = minus(floorPs, exposed);
      for (const p of polygons(covered)) slab.cap(p.outer, p.holes, f.z1);
    }
    if (A.balcony && f.level > 1) {
      const balRings = inset(floorPs, 0.04)
        .map(fromPath)
        .filter((q) => Math.abs(signedArea(q)) > 0.5)
        .map(ccw);
      for (const r of balRings.length ? balRings : rings) kit.buf(MAT.glass()).sides(r, f.z0 + 0.05, f.z0 + 1.05);
    }
    if (A.juliet && f.level > 1) {
      // Juliet rails: a slim metal bar 7 cm in front of the glazing at sill height, between the fins
      const jKey = `${key}#juliet`;
      let jr = insetMemo.get(jKey);
      if (!jr) {
        jr = inset(floorPs, A.recess - 0.07)
          .map(fromPath)
          .filter((q) => Math.abs(signedArea(q)) > 0.5)
          .map(ccw);
        insetMemo.set(jKey, jr);
      }
      for (const r of jr) kit.buf(MAT.rail()).sides(r, f.z0 + 0.96, f.z0 + 1.02);
    }

    if (run && run.key === key && run.kind === kind) run.z1 = zt;
    else {
      endRun();
      run = { key, kind, rings, z0: f.z0, z1: zt };
    }

    // exposed roof of this floor: what the next floor does not cover
    if (!hasExposed) return;
    const podiumTop = f.part === 'podium' && next?.part === 'tower';
    // one helipad: on the largest ring of the top floor
    const pad = rings.reduce((b, r, i) => (Math.abs(signedArea(r)) > Math.abs(signedArea(rings[b])) ? i : b), 0);
    // one resort pool per podium, on its largest deck (towers can split the deck into pieces)
    let poolDeck = podiumTop && (type === 'condo' || type === 'mixed' || type === 'hotel');
    rings.forEach((r, ri) => {
      const mine = rings.length > 1 ? meet(exposed, [toPath(r)]) : exposed;
      if (pathsArea(mine) < 2) return;
      const salt = `${d.id}:${f.level}:${ri}`;
      if (isRoof[ri]) {
        const edge = crowned(ri) ? kit.buf(MAT.crown(type)) : slab;
        for (const p of polygons(mine)) {
          kit.buf(MAT.roof()).cap(p.outer, p.holes, f.z1);
          parapets(edge, p.outer, floorPs, f.z1, PARAPET_H, PARAPET_T);
        }
        roofItems(ctx, f, mine, floorPs, { helipad: !next && ri === pad, crown: crowned(ri) });
        return;
      }
      const decks = polygons(mine).sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)));
      for (const p of decks) {
        const ps: PathsD = [toPath(p.outer), ...p.holes.map(toPath)];
        if (podiumTop) {
          // podium sky-garden around the tower bases
          parapets(slab, p.outer, floorPs, f.z1, PARAPET_H, PARAPET_T);
          const pool = poolDeck && pathsArea(ps) >= 160;
          if (pool) poolDeck = false;
          deckGarden(kit, ps, f.z1, { pool: pool ? 'resort' : null, pergola: pool, band: 2, treeInset: 4.1, salt });
          continue;
        }
        const court = d.id === 'midrise' && pathsArea(ps) >= 150 && inset(ps, 4).length > 0;
        if (court) {
          // the mid-rise courtyard deck: garden, and a lap pool for condo / hotel
          parapets(kit.buf(MAT.glass()), p.outer, floorPs, f.z1, 1.05, 0.04);
          deckGarden(kit, ps, f.z1, { pool: type === 'office' ? null : 'lap', pergola: false, band: 1.4, treeInset: 3, salt });
          continue;
        }
        kit.buf(f.use !== 'main' ? MAT.green() : MAT.terrace()).cap(p.outer, p.holes, f.z1);
        parapets(kit.buf(MAT.glass()), p.outer, floorPs, f.z1, 1.05, 0.04);
        if (warm && f.use === 'main') terracePlanters(kit, p.outer, floorPs, f.z1, salt);
      }
    });
  });
  endRun();

  if (type === 'hotel') arrivalPortal(kit, floors);
  const site = siteRing(d, plot);
  if (d.site || site) {
    const ground = floors.find((f) => f.level === 1) ?? floors[0];
    siteGround(group, kit, d, site, ground ? ringsOf(ground) : []);
  }
  kit.flush(group);
  return group;
}

function addMesh(group: THREE.Group, buf: Buf, mat: THREE.Material): THREE.Mesh | null {
  if (buf.empty) return null;
  const mesh = new THREE.Mesh(buf.geometry(), mat);
  mesh.renderOrder = 1;
  group.add(mesh);
  return mesh;
}
