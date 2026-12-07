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
import { differenceD, EndType, FillRule, inflatePathsD, intersectD, JoinType, unionD, type PathsD } from 'clipper2-ts';
import { bridgeRingIndices, customElementInstances, sculptTierIndices, type ElementInstance } from '../engine/customDesign';
import { facadeExtrasOf, sculptOf, type CustomBuildingSpec, type FacadeExtras } from '../engine/customSpec';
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

  /** Triangle a-b-c (counter-clockwise seen from the front). */
  tri(a: number[], b: number[], c: number[]) {
    const o = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c);
    this.uv.push(0, 0, 1, 0, 0.5, 1);
    this.idx.push(o, o + 1, o + 2);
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
  /** Canopy colour instead of the tint palette (custom landscapes: olive, maple, sculptural pines). */
  color?: THREE.Color;
}
interface ShrubI {
  x: number;
  y: number;
  z: number;
  s: number;
  tint: number;
  color?: THREE.Color;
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
      canopy.setColorAt(k, t.color ?? CANOPY_TINTS[t.tint % CANOPY_TINTS.length]);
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
      crown.setColorAt(k, t.color ?? PALM_TINTS[t.tint % PALM_TINTS.length]);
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
      sh.setColorAt(k, s.color ?? SHRUB_TINTS[s.tint % SHRUB_TINTS.length]);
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

interface PortalLook {
  frame: THREE.Material;
  glow: THREE.Material;
  /** Ground-floor glazing recess and slab band (m). */
  recess: number;
  band: number;
  /** The lit lobby glass this far behind the outline. */
  glowInset: number;
  /** A lit soffit under the canopy blade. */
  canopyGlow?: THREE.Material;
}

/** Hotel arrival: a double-height champagne portal with a lit soffit on the street side of the ground floor. */
function arrivalPortal(kit: Kit, floors: Floor[], look?: PortalLook) {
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
  const frame = kit.buf(look?.frame ?? MAT.crown('hotel'));
  const zTop = ground.z1 - (look?.band ?? ARTIC.ground.band) - 0.25;
  const zLintel = zTop - 0.75;
  const R = look?.recess ?? ARTIC.ground.recess;
  // champagne pylons and lintel framing a double-height entrance (their backs run into the lobby)
  for (const s of [-w / 2, w / 2 - 0.9]) edgeBox(frame, at(s), at(s + 0.9), n, 0.03, R + 0.4, 0, zTop);
  edgeBox(frame, at(-w / 2), at(w / 2), n, 0.03, R + 0.4, zLintel, zTop);
  // a slim canopy blade across the opening
  edgeBox(frame, at(-w / 2 + 0.9), at(w / 2 - 0.9), n, 0.03, R, 3.1, 3.24);
  if (look?.canopyGlow) edgeBox(kit.buf(look.canopyGlow), at(-w / 2 + 0.9), at(w / 2 - 0.9), n, 0.03, R, 3.04, 3.1);
  // the lit lobby glass inside the frame, just in front of the recessed glazing
  const p = at(-w / 2 + 0.9);
  const q = at(w / 2 - 0.9);
  const g0 = look?.glowInset ?? R - 0.02;
  kit
    .buf(look?.glow ?? MAT.glowWarm())
    .quad([p[0] - n[0] * g0, p[1] - n[1] * g0, 0.05], [q[0] - n[0] * g0, q[1] - n[1] * g0, 0.05], [q[0] - n[0] * g0, q[1] - n[1] * g0, zLintel], [p[0] - n[0] * g0, p[1] - n[1] * g0, zLintel]);
}

// ---------------------------------------------------------------------------------------------------

function siteRing(d: Design, plot?: XY[]): XY[] | null {
  if (plot && plot.length >= 3) return plot;
  const s = (d as unknown as { site?: unknown }).site;
  if (Array.isArray(s) && s.length >= 3 && Array.isArray(s[0])) return s as XY[];
  return null;
}

/** The plot's fire road and planted ground: the engine's site rings, else derived from the plot and the ground floor. */
function siteAreas(d: Design, site: XY[] | null, ground: XY[][]): { road: PathsD; planted: PathsD } {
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
  return { road, planted };
}

/** The paved fire road on the ground, with its outline. */
function fireRoadMesh(group: THREE.Group, road: PathsD) {
  if (!road.length) return;
  const rb = new Buf();
  for (const p of polygons(road)) rb.cap(p.outer, p.holes, 0.18);
  if (rb.empty) return;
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

/** Planted ground over a polygon set at height z; false when there is nothing to draw. */
function lawnMesh(group: THREE.Group, ps: PathsD, z: number): boolean {
  if (!ps.length) return false;
  const pb = new Buf();
  for (const p of polygons(ps)) pb.cap(p.outer, p.holes, z);
  if (pb.empty) return false;
  const mesh = new THREE.Mesh(pb.geometry(), MAT.planted());
  mesh.renderOrder = 1;
  group.add(mesh);
  return true;
}

function siteGround(group: THREE.Group, kit: Kit, d: Design, site: XY[] | null, ground: XY[][]) {
  const { road, planted } = siteAreas(d, site, ground);
  fireRoadMesh(group, road);
  if (lawnMesh(group, planted, 0.12)) {
    // canopies (radius ≤ 2.4 m) stay clear of facades: trunks ≥ 2.6 m in from the building / fire road edge
    scatterTrees(kit, inset(planted, 2.6), 0.12, { spacing: 6, max: 260, salt: 'site', palms: 0.18 });
    scatterShrubs(kit, minus(inset(planted, 0.6), inset(planted, 1.4)), 0.14, 2.6, 420, 'site:edge', 1, true);
  }
}

// ---------------------------------------------------------------------------------------------------
// Custom designs (a builder's CustomBuildingSpec): cladding, balconies, fins, green walls, street level, the
// mid-tower sky garden, the sky-bridge, crowns, roof amenities, and the podium sky-park and planted ground with
// their landscape theme, water, sports and pavilions. The rules above still hold: everything on or inside the
// legal outlines, roof items under the 1.45 m allowance, and no coplanar overlaps (flat finishes partition their
// surface; raised items stand clear of what they sit on). Facade canvases are cached on the CPU (least recently
// used out, keyed by every spec field they paint), but their textures and the spec-coloured materials belong to
// the group (no `userData.shared`), so disposeGroup frees them with it.

type Spec = CustomBuildingSpec;
type FacadeSpec = Spec['facade'];

const hexNum = (s: string, fallback = 0x9a9a9a): number => (/^#[0-9a-fA-F]{6}$/.test(s) ? parseInt(s.slice(1), 16) : fallback);
const hexCss = (n: number) => `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
const mixHex = (a: number, b: number, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
/** A CSS colour at `k` of its brightness. */
const shade = (css: string, k: number) => hexCss(mixHex(hexNum(css, 0x808080), 0x000000, 1 - k));

/** Window glow per palette: lit-window colours, the lamp colour of bollards and soffits, and the facade glow strength. */
const GLOWS: Record<FacadeSpec['glow'], { win: string[]; light: number; strength: number }> = {
  'warm-amber': { win: ['#ffb565', '#ffc77e', '#ffd49a', '#f7a85a'], light: 0xffc27a, strength: 1.05 },
  'sunset-gold': { win: ['#ffcd6b', '#ffb347', '#ffd98c', '#f2a03d'], light: 0xffc25a, strength: 1.1 },
  'cool-office': { win: ['#d6ecff', '#bfe0ff', '#e6f3ff', '#a8d4f7'], light: 0xd2ebff, strength: 0.95 },
  'crisp-white': { win: ['#f6f2ea', '#fffaf0', '#eef2f5', '#fbf5ea'], light: 0xfff4e2, strength: 1.0 },
  'neon-accent': { win: ['#ff6ad5', '#6ae4ff', '#ffd36a', '#9d7bff'], light: 0xff8ad8, strength: 1.2 },
};

function archPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const r = w / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.arc(x + r, y + r, r, Math.PI, 0);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

/** An arched opening in all three layers (round head at the top of the storey band). */
function archFill(p: Painter, x: number, y: number, w: number, h: number, color: string | CanvasGradient, rough: number, glow: string | CanvasGradient = '#000') {
  archPath(p.c, x, y, w, h);
  p.c.fillStyle = color;
  p.c.fill();
  const g = Math.round(rough * 255);
  archPath(p.r, x, y, w, h);
  p.r.fillStyle = `rgb(${g},${g},${g})`;
  p.r.fill();
  archPath(p.e, x, y, w, h);
  p.e.fillStyle = glow;
  p.e.fill();
}

/** Typical-floor facade for a cladding: `windowBays` bays per 12 m tile, four storeys a tile, lit in the glow palette. */
function paintCladding(p: Painter, rand: () => number, rowH: number, f: FacadeSpec, glow: string[]) {
  const bays = f.windowBays;
  const bw = TEX / bays;
  const prim = f.primaryHex;
  const pick = (xs: string[]) => xs[Math.floor(rand() * xs.length)];
  const tint = f.glassHex && /^#[0-9a-fA-F]{6}$/.test(f.glassHex) ? f.glassHex : null;
  const glassDark: [string, string] = tint ? [shade(tint, 0.62), shade(tint, 0.34)] : ['#2b3a49', '#1a232d'];
  const pane = (x: number, y: number, w: number, h: number, share: number, dark: [string, string] = glassDark) => {
    const lit = rand() < share;
    const gl = pick(glow);
    rect(p, x, y, w, h, lit ? vgrad(p.c, y, y + h, shade(gl, 0.55), shade(gl, 0.3)) : vgrad(p.c, y, y + h, dark[0], dark[1]), 0.1);
    if (lit) {
      p.e.fillStyle = vgrad(p.e, y, y + h, gl, shade(gl, 0.35));
      p.e.fillRect(x, y, w, h);
    }
    return lit;
  };
  switch (f.cladding) {
    case 'tropical-teak': {
      // teak slat screens over golden-lit glazing
      rect(p, 0, 0, TEX, TEX, '#6b4729', 0.78);
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        for (let b = 0; b < bays; b++) {
          const x = b * bw + 8;
          const w = bw - 16;
          const lit = pane(x, y0 + 8, w, rowH - 16, 0.55, ['#33302a', '#1f1c18']);
          for (let lx = x + 3; lx < x + w - 4; lx += 12) rect(p, lx, y0 + 8, 5, rowH - 16, '#a3723f', 0.62, lit ? '#3a2208' : '#000');
        }
        rect(p, 0, y0 + rowH - 6, TEX, 6, prim, 0.7);
      }
      break;
    }
    case 'terracotta-breeze': {
      // perforated breeze-block panels beside each window, sandstone bands at the floor lines
      rect(p, 0, 0, TEX, TEX, '#b4643c', 0.86);
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        const wy = y0 + 10;
        const wh = rowH - 26;
        for (let b = 0; b < bays; b++) {
          const x0 = b * bw;
          const wx = x0 + bw * 0.07;
          const ww = bw * 0.46;
          pane(wx, wy, ww, wh, 0.5);
          rect(p, wx - 3, wy + wh, ww + 6, 4, '#e2cfa4', 0.6);
          const px = wx + ww + bw * 0.06;
          const pw = x0 + bw * 0.95 - px;
          rect(p, px, wy, pw, wh, '#c98458', 0.9);
          const through = rand() < 0.45 ? shade(pick(glow), 0.4) : '#000';
          for (let yy = wy + 4; yy + 6 < wy + wh; yy += 10) for (let xx = px + 4; xx + 6 < px + pw; xx += 10) rect(p, xx, yy, 6, 6, '#3a2418', 0.95, through);
        }
        rect(p, 0, y0 + rowH - 14, TEX, 14, '#dcc69c', 0.72);
        rect(p, 0, y0 + rowH - 15, TEX, 1, '#9c7e56', 0.8);
      }
      break;
    }
    case 'raw-concrete': {
      // board-formed concrete: board lines, tie-holes, deep-set windows and shadow reveals
      rect(p, 0, 0, TEX, TEX, '#8b8e93', 0.92);
      for (let y = 0; y < TEX; y += 9) {
        const g = 128 + Math.floor(rand() * 22);
        rect(p, 0, y, TEX, 8, `rgb(${g},${g + 2},${g + 6})`, 0.93);
        rect(p, 0, y + 8, TEX, 1, '#6b6e73', 0.95);
      }
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        for (let b = 0; b < bays; b++) {
          const x = b * bw + bw * 0.16;
          const w = bw * 0.68;
          const wy = y0 + 12;
          const wh = rowH - 30;
          rect(p, x - 5, wy - 5, w + 10, wh + 10, '#4a4d52', 0.9);
          pane(x, wy, w, wh, 0.45, ['#28303a', '#161b21']);
          rect(p, x + w * 0.5 - 1, wy, 3, wh, '#2b2e33', 0.5);
          for (const tx of [b * bw + bw * 0.07, b * bw + bw * 0.93]) for (let ty = y0 + 14; ty < y0 + rowH - 16; ty += 22) rect(p, tx - 2, ty, 4, 4, '#3f4246', 0.95);
        }
        rect(p, 0, y0 + rowH - 7, TEX, 5, '#45484d', 0.95);
      }
      for (let b = 0; b <= bays; b++) rect(p, b * bw - 2, 0, 4, TEX, '#55585d', 0.95);
      break;
    }
    case 'curtain-glass': {
      // reflective blue-silver glazing, lit office floors, dark spandrels, metallic mullions
      rect(p, 0, 0, TEX, TEX, vgrad(p.c, 0, TEX, '#7390ad', '#1b2a40'), 0.06);
      p.c.fillStyle = 'rgba(225,238,255,0.10)';
      for (let i = 0; i < 5; i++) {
        const x = rand() * TEX * 1.4;
        p.c.beginPath();
        p.c.moveTo(x, 0);
        p.c.lineTo(x + 60, 0);
        p.c.lineTo(x - 80, TEX);
        p.c.lineTo(x - 140, TEX);
        p.c.closePath();
        p.c.fill();
      }
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        for (let b = 0; b < bays * 2; b++) {
          if (rand() > 0.45) continue;
          const gl = pick(glow);
          p.e.fillStyle = vgrad(p.e, y0 + 6, y0 + rowH - 22, shade(gl, 0.8), shade(gl, 0.25));
          p.e.fillRect((b * bw) / 2 + 3, y0 + 6, bw / 2 - 6, rowH - 28);
        }
        rect(p, 0, y0 + rowH - 20, TEX, 20, vgrad(p.c, y0 + rowH - 20, y0 + rowH, '#2b3543', '#1d242e'), 0.35);
        rect(p, 0, y0 + rowH - 21, TEX, 2, '#c9d4de', 0.25);
      }
      for (let b = 0; b <= bays * 2; b++) rect(p, (b * bw) / 2 - 2, 0, 4, TEX, '#c3ced8', 0.22);
      break;
    }
    case 'neo-arches': {
      // limestone with recessed arched windows, keystones and cornices
      rect(p, 0, 0, TEX, TEX, '#d6c9ae', 0.82);
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        for (let b = 0; b < bays; b++) {
          const w = bw * 0.5;
          const x = b * bw + (bw - w) / 2;
          const wy = y0 + 14;
          const wh = rowH - 34;
          archFill(p, x - 5, wy - 5, w + 10, wh + 9, '#8c7c60', 0.8);
          const lit = rand() < 0.5;
          const gl = pick(glow);
          archFill(
            p,
            x,
            wy,
            w,
            wh,
            lit ? vgrad(p.c, wy, wy + wh, shade(gl, 0.55), shade(gl, 0.3)) : vgrad(p.c, wy, wy + wh, '#2b3440', '#1a2028'),
            0.12,
            lit ? vgrad(p.e, wy, wy + wh, gl, shade(gl, 0.35)) : '#000',
          );
          rect(p, x + w / 2 - 1, wy + w / 2, 3, wh - w / 2, '#5a4f3e', 0.5);
          rect(p, x + w / 2 - 5, wy - 9, 10, 9, f.accentHex, 0.5);
          rect(p, x - 6, wy + wh, w + 12, 5, '#efe6d2', 0.6);
        }
        rect(p, 0, y0 + rowH - 16, TEX, 6, '#efe7d6', 0.6);
        rect(p, 0, y0 + rowH - 10, TEX, 10, '#c4b596', 0.78);
      }
      break;
    }
    default: {
      // biophilic-green: warm stone, windows over a planted strip at every sill
      rect(p, 0, 0, TEX, TEX, '#c7ab86', 0.84);
      for (let row = 0; row < STOREYS; row++) {
        const y0 = row * rowH;
        const wh = rowH * 0.62;
        for (let b = 0; b < bays; b++) {
          const x = b * bw + 10;
          const w = bw - 20;
          pane(x, y0 + 8, w, wh, 0.5);
          rect(p, x + w * 0.5 - 1, y0 + 8, 3, wh, '#4a3b2a', 0.5);
        }
        const gy = y0 + 10 + wh;
        const gh = rowH - (gy - y0) - 7;
        rect(p, 0, gy, TEX, gh, '#355f2f', 0.95);
        for (let i = 0; i < 170; i++)
          rect(p, rand() * TEX, gy + rand() * Math.max(1, gh - 4), 4 + rand() * 7, 3 + rand() * 5, pick(['#4f8a3e', '#2f5d2c', '#6aa14a', '#3d7a3a', '#b8326f', '#d97a2b']), 0.95);
        rect(p, 0, y0 + rowH - 6, TEX, 6, prim, 0.7);
      }
    }
  }
}

/** A facade pattern over the painted cladding: diagrid, ribbons, louvres, fins, arches, perforation or a checker. */
function paintPattern(p: Painter, rand: () => number, rowH: number, f: FacadeSpec, x: FacadeExtras) {
  const accent = f.accentHex;
  const prim = f.primaryHex;
  const bays = f.windowBays;
  const bw = TEX / bays;
  const line = (x0: number, y0: number, x1: number, y1: number, w: number, color: string, rough: number) => {
    for (const [ctx, style] of [
      [p.c, color],
      [p.r, `rgb(${Math.round(rough * 255)},${Math.round(rough * 255)},${Math.round(rough * 255)})`],
      [p.e, '#000'],
    ] as const) {
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  };
  switch (x.pattern) {
    case 'diagrid': {
      // diamonds two storeys tall and one bay pair wide, so the tile repeats seamlessly
      const W = TEX / Math.max(1, Math.round(bays / 2));
      for (let x0 = -TEX; x0 <= 2 * TEX; x0 += W) {
        line(x0, 0, x0 + TEX / 2, TEX, 7, accent, 0.35);
        line(x0 + TEX / 2, 0, x0, TEX, 7, accent, 0.35);
      }
      break;
    }
    case 'ribbon':
      for (let row = 0; row < STOREYS; row++) rect(p, 0, row * rowH + rowH * 0.66, TEX, rowH * 0.34, vgrad(p.c, row * rowH + rowH * 0.66, (row + 1) * rowH, prim, shade(prim, 0.8)), 0.55);
      break;
    case 'vertical-louvres':
      for (let lx = 3; lx < TEX; lx += 11) rect(p, lx, 0, 4, TEX, accent, 0.4);
      break;
    case 'horizontal-fins':
      for (let row = 0; row < STOREYS; row++) for (const k of [0.3, 0.55]) rect(p, 0, row * rowH + rowH * k, TEX, 5, accent, 0.4);
      break;
    case 'arched':
      for (let row = 0; row < STOREYS; row++)
        for (let b = 0; b < bays; b++) {
          const w = bw * 0.78;
          const x0 = b * bw + (bw - w) / 2;
          for (const [ctx, style] of [
            [p.c, prim],
            [p.r, '#aaa'],
          ] as const) {
            archPath(ctx, x0, row * rowH + 6, w, rowH - 14);
            ctx.strokeStyle = style;
            ctx.lineWidth = 7;
            ctx.stroke();
          }
        }
      break;
    case 'perforated':
      for (let row = 0; row < STOREYS; row++)
        for (let yy = row * rowH + rowH * 0.72; yy < (row + 1) * rowH - 4; yy += 7) for (let xx = 3; xx < TEX; xx += 7) rect(p, xx, yy, 3, 3, rand() < 0.5 ? shade(prim, 0.55) : '#1a1d22', 0.9);
      break;
    case 'checker':
      for (let row = 0; row < STOREYS; row++)
        for (let b = 0; b < bays; b++) if ((row + b) % 2 === 0) rect(p, b * bw + 4, row * rowH + 6, bw - 8, rowH - 12, vgrad(p.c, row * rowH, (row + 1) * rowH, prim, shade(prim, 0.82)), 0.7);
      break;
    default:
  }
}

/** Ground-floor lobby glazing (one storey a tile): tall lit panes, mullions in the accent (glass lobby: silver), transom. */
function paintLobby(p: Painter, rand: () => number, glow: string[], f: FacadeSpec) {
  rect(p, 0, 0, TEX, TEX, '#3c3a36', 0.6);
  const glassy = f.streetLevel === 'glass-lobby';
  const panes = glassy ? 6 : 4;
  const pw = TEX / panes;
  const top = TEX * 0.08;
  const bottom = TEX - 12;
  const mull = glassy ? '#c9d4de' : f.accentHex;
  for (let i = 0; i < panes; i++) {
    const x = i * pw + 4;
    const w = pw - 8;
    const gl = glow[Math.floor(rand() * glow.length)];
    rect(p, x, top, w, bottom - top, vgrad(p.c, top, bottom, shade(gl, 0.5), shade(gl, 0.22)), 0.08);
    p.e.fillStyle = vgrad(p.e, top, bottom, gl, shade(gl, 0.35));
    p.e.fillRect(x, top, w, bottom - top);
    if (rand() < 0.55) rect(p, x + w * 0.2, bottom - 64, w * 0.6, 40, '#5a4530', 0.6, shade(gl, 0.55));
  }
  for (let i = 0; i <= panes; i++) rect(p, i * pw - 3, top, 6, bottom - top, mull, 0.3);
  rect(p, 0, top - 6, TEX, 8, '#2e2c29', 0.5);
  rect(p, 0, top + (bottom - top) * 0.62, TEX, 4, mull, 0.3);
  rect(p, 0, TEX - 12, TEX, 12, '#55504a', 0.8);
}

/** Podium parking: a screen in the cladding's material (slats, breeze blocks, louvres, frit, arcades or greenery). */
function paintScreen(p: Painter, rand: () => number, rowH: number, f: FacadeSpec) {
  rect(p, 0, 0, TEX, TEX, '#15181c', 0.9);
  for (let row = 0; row < STOREYS; row++) {
    const y0 = row * rowH;
    const ys = y0 + 6;
    const h = rowH - 14;
    switch (f.cladding) {
      case 'tropical-teak':
        for (let x = 2; x < TEX; x += 10) rect(p, x, ys, 6, h, '#7a5130', 0.7);
        break;
      case 'terracotta-breeze':
        rect(p, 0, ys, TEX, h, '#a85a36', 0.9);
        for (let yy = ys + 3; yy + 7 < ys + h; yy += 12) for (let xx = 3; xx + 7 < TEX; xx += 12) rect(p, xx, yy, 7, 7, '#1c1410', 0.95, rand() < 0.06 ? '#3a2208' : '#000');
        break;
      case 'raw-concrete':
        for (let yy = ys; yy < ys + h; yy += 12) rect(p, 0, yy, TEX, 7, '#7d8085', 0.9);
        break;
      case 'curtain-glass':
        rect(p, 0, ys, TEX, h, vgrad(p.c, ys, ys + h, '#4a5d75', '#26313f'), 0.15);
        for (let yy = ys + 4; yy < ys + h; yy += 8) rect(p, 0, yy, TEX, 2, '#8796a8', 0.3);
        break;
      case 'neo-arches': {
        rect(p, 0, ys - 6, TEX, h + 12, '#cbbfa6', 0.8);
        const n = f.windowBays * 2;
        const w = TEX / n;
        for (let i = 0; i < n; i++) archFill(p, i * w + w * 0.18, ys + 4, w * 0.64, h - 6, '#1b1d20', 0.9);
        break;
      }
      default:
        for (let i = 0; i < 260; i++)
          rect(p, rand() * TEX, ys + rand() * (h - 4), 5 + rand() * 8, 4 + rand() * 6, ['#2f5d2c', '#4f8a3e', '#3d6b35', '#6aa14a'][Math.floor(rand() * 4)], 0.95);
    }
    rect(p, 0, y0 + rowH - 8, TEX, 8, f.primaryHex, 0.7);
  }
}

/** Painted custom facade canvases (albedo, roughness, emissive), shared between builds, least recently used out. */
interface FacadeCanvases {
  c: HTMLCanvasElement;
  r: HTMLCanvasElement;
  e: HTMLCanvasElement;
}
const customCanvases = new Map<string, FacadeCanvases>();
const CUSTOM_CANVAS_MAX = 24;

function facadeCanvases(key: string, storeys: number, paint: (p: Painter, rand: () => number, rowH: number) => void): FacadeCanvases {
  const hit = customCanvases.get(key);
  if (hit) {
    customCanvases.delete(key);
    customCanvases.set(key, hit);
    return hit;
  }
  const layer = () => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = TEX;
    return cv;
  };
  const set: FacadeCanvases = { c: layer(), r: layer(), e: layer() };
  paint({ c: set.c.getContext('2d')!, r: set.r.getContext('2d')!, e: set.e.getContext('2d')! }, rng(hashStr(key)), TEX / storeys);
  customCanvases.set(key, set);
  while (customCanvases.size > CUSTOM_CANVAS_MAX) customCanvases.delete(customCanvases.keys().next().value!);
  return set;
}

/** Fin finishes: colour (null: the slab colour), roughness, metalness and fin width. */
const FIN_LOOK: Record<FacadeSpec['finFinish'], { color: number | null; rough: number; metal: number; w: number }> = {
  slab: { color: null, rough: 0.72, metal: 0.05, w: 0.2 },
  bronze: { color: 0x8d6b43, rough: 0.35, metal: 0.75, w: 0.12 },
  gold: { color: 0xc9a54a, rough: 0.3, metal: 0.85, w: 0.12 },
  aluminium: { color: 0xc6d1db, rough: 0.28, metal: 0.65, w: 0.1 },
  'dark-steel': { color: 0x30353b, rough: 0.4, metal: 0.6, w: 0.12 },
  teak: { color: 0x8a5a32, rough: 0.7, metal: 0.02, w: 0.16 },
  terracotta: { color: 0xb0613d, rough: 0.85, metal: 0.02, w: 0.18 },
};

/** Balconies: glazing recess behind the slab edge, a glass balustrade at the edge, and how far in the fins start. */
const BALCONY: Record<FacadeSpec['balcony'], { recess: number; glass: boolean; finSetback: number }> = {
  deep: { recess: 1.15, glass: true, finSetback: 0.18 },
  staggered: { recess: 1.15, glass: true, finSetback: 0.18 },
  juliet: { recess: 0.35, glass: false, finSetback: 0.02 },
  'brise-soleil': { recess: 0.6, glass: false, finSetback: 0.02 },
  none: { recess: 0.28, glass: false, finSetback: 0.02 },
};

/** Slab-edge band per cladding (curtain wall: a deep spandrel; arches: a cornice). */
const CLAD_BAND: Record<FacadeSpec['cladding'], number> = {
  'tropical-teak': 0.3,
  'terracotta-breeze': 0.34,
  'raw-concrete': 0.36,
  'curtain-glass': 0.5,
  'neo-arches': 0.42,
  'biophilic-green': 0.3,
};

/** This group's materials, coloured by the spec: one per key per build, never shared, so disposeGroup frees them. */
class Look {
  readonly spec: Spec;
  readonly glow: (typeof GLOWS)[keyof typeof GLOWS];
  readonly x: FacadeExtras;
  private readonly mats = new Map<string, THREE.Material>();
  private readonly tints = new Map<string, Look>();

  constructor(spec: Spec) {
    this.spec = spec;
    this.glow = GLOWS[spec.facade.glow] ?? GLOWS['warm-amber'];
    this.x = facadeExtrasOf(spec);
  }

  /** The same look in another primary colour (a sculpted tier, the podium): its own materials, freed with the group. */
  tinted(hex: string | null | undefined): Look {
    if (!hex || hex === this.spec.facade.primaryHex) return this;
    let v = this.tints.get(hex);
    if (!v) this.tints.set(hex, (v = new Look({ ...this.spec, facade: { ...this.spec.facade, primaryHex: hex } })));
    return v;
  }

  mat<T extends THREE.Material>(key: string, make: () => T): T {
    let m = this.mats.get(key) as T | undefined;
    if (!m) this.mats.set(key, (m = make()));
    return m;
  }

  std(key: string, color: number, roughness = 0.8, extra: THREE.MeshStandardMaterialParameters = {}) {
    return this.mat(key, () => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05, side: THREE.DoubleSide, ...extra }));
  }

  facade(kind: 'main' | 'lobby' | 'parking'): THREE.MeshStandardMaterial {
    const f = this.spec.facade;
    return this.mat(`facade:${kind}`, () => {
      const key =
        kind === 'main'
          ? `main|${f.cladding}|${f.windowBays}|${f.glow}|${f.primaryHex}|${f.accentHex}|${this.x.pattern}|${this.x.glassHex ?? ''}`
          : kind === 'lobby'
            ? `lobby|${f.streetLevel}|${f.glow}|${f.accentHex}`
            : `screen|${f.cladding}|${f.windowBays}|${f.primaryHex}`;
      const cv = facadeCanvases(key, kind === 'lobby' ? 1 : STOREYS, (p, rand, rowH) =>
        kind === 'main'
          ? (paintCladding(p, rand, rowH, f, this.glow.win), paintPattern(p, rand, rowH, f, this.x))
          : kind === 'lobby'
            ? paintLobby(p, rand, this.glow.win, f)
            : paintScreen(p, rand, rowH, f),
      );
      const tex = (c: HTMLCanvasElement, srgb: boolean) => {
        const t = new THREE.CanvasTexture(c);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      const glass = f.cladding === 'curtain-glass' && kind === 'main';
      return new THREE.MeshStandardMaterial({
        map: tex(cv.c, true),
        roughnessMap: tex(cv.r, false),
        emissiveMap: tex(cv.e, true),
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: (kind === 'parking' ? 0.55 : kind === 'lobby' ? 1.15 : 1) * this.glow.strength,
        metalness: glass ? 0.38 : kind === 'lobby' ? 0.15 : 0.08,
        roughness: 1,
        side: THREE.DoubleSide,
      });
    });
  }

  get slab() {
    return this.std('slab', hexNum(this.spec.facade.primaryHex, 0xc9bda8), 0.72);
  }
  get accent() {
    return this.std('accent', hexNum(this.spec.facade.accentHex, 0x8d6b43), 0.45, { metalness: 0.35 });
  }
  get stone() {
    return this.std('stone', mixHex(hexNum(this.spec.facade.primaryHex, 0xc9bda8), 0xf2eadc, 0.45), 0.8);
  }
  get crownFrame() {
    return this.std('crown', hexNum(this.spec.crown.accentHex, 0xe2be7b), 0.35, { metalness: 0.55 });
  }
  get crownGlow() {
    const c = hexNum(this.spec.crown.glowHex, 0xffd384);
    return this.std('crown-glow', c, 0.4, { emissive: c, emissiveIntensity: 1.15 });
  }
  /** Lamps: bollards, soffits, the lobby behind the arrival portal. */
  get light() {
    return this.std('light', this.glow.light, 0.5, { emissive: this.glow.light, emissiveIntensity: 1.25 });
  }
  get awning() {
    const c = hexNum(this.spec.facade.awningHex, 0xb85d3b);
    return this.std('awning', c, 0.8, { emissive: c, emissiveIntensity: 0.12 });
  }
  get bridgeGlass() {
    const c = this.x.glassHex ? hexNum(this.x.glassHex, 0x5d7f99) : 0x5d7f99;
    return this.std('bridge-glass', c, 0.12, { metalness: 0.6, emissive: hexNum(this.spec.crown.glowHex, 0xffd384), emissiveIntensity: 0.32 });
  }
  /** Expressed slab bands: their own colour when the spec names one. */
  get slabEdge() {
    return this.x.slabEdgeHex ? this.std('slab-edge', hexNum(this.x.slabEdgeHex, 0xc9bda8), 0.6, { metalness: 0.1 }) : this.slab;
  }
  /** Balustrade glass in the glazing tint (the default look keeps the shared balustrade glass). */
  get rail() {
    if (!this.x.glassHex && Math.abs(this.x.glassOpacity - 0.78) < 1e-6) return MAT.glass();
    const c = this.x.glassHex ? hexNum(this.x.glassHex, 0x9ec3da) : 0x9ec3da;
    return this.std('rail-glass', c, 0.1, {
      metalness: 0.2,
      transparent: true,
      opacity: Math.min(0.9, (0.32 * this.x.glassOpacity) / 0.78),
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }
  /** A custom element's material (flat ones get a polygon offset so decks and pads never z-fight their slab). */
  element(material: ElementInstance['material'], colorHex: string, opacity: number, flat = false): THREE.MeshStandardMaterial {
    const color = hexNum(colorHex, 0xd8cbb4);
    const glassy = material === 'glass';
    const a = glassy ? (opacity < 1 ? opacity : Math.min(0.9, (0.45 * this.x.glassOpacity) / 0.78)) : opacity;
    const tint = glassy && this.x.glassHex && colorHex === '#d8cbb4' ? hexNum(this.x.glassHex, color) : color;
    const look: Record<ElementInstance['material'], THREE.MeshStandardMaterialParameters> = {
      stone: { roughness: 0.85, metalness: 0.02 },
      wood: { roughness: 0.72, metalness: 0.02 },
      glass: { roughness: 0.06, metalness: 0.5 },
      metal: { roughness: 0.3, metalness: 0.85 },
      concrete: { roughness: 0.92, metalness: 0.03 },
      emissive: { roughness: 0.45, metalness: 0.05, emissive: color, emissiveIntensity: 1.3 },
      water: { roughness: 0.05, metalness: 0.1, emissive: color, emissiveIntensity: 0.45 },
      foliage: { roughness: 0.95, metalness: 0, emissive: 0x081a0f },
    };
    const key = `el:${material}:${tint}:${a.toFixed(2)}:${flat ? 'f' : ''}`;
    return this.mat(
      key,
      () =>
        new THREE.MeshStandardMaterial({
          color: tint,
          side: THREE.DoubleSide,
          ...look[material],
          ...(a < 0.999 ? { transparent: true, opacity: a, depthWrite: false } : {}),
          ...(flat ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } : {}),
        }),
    );
  }
}

/** Generic landscape finishes (a fixed set: cached and shared like the other deck textures). */
const gravelTexture = () =>
  canvasTexture('gravel', 256, (c, s) => {
    const rand = rng(23);
    c.fillStyle = '#c9c4b8';
    c.fillRect(0, 0, s, s);
    for (let i = 0; i < 1400; i++) {
      const k = 0.85 + rand() * 0.25;
      c.fillStyle = `rgb(${Math.round(196 * k)},${Math.round(191 * k)},${Math.round(180 * k)})`;
      c.fillRect(rand() * s, rand() * s, 2, 2);
    }
    // raked lines
    c.fillStyle = 'rgba(90,86,78,0.35)';
    for (let y = 4; y < s; y += 10) c.fillRect(0, y, s, 2);
  });
const slateTexture = () =>
  canvasTexture('slate', 256, (c, s) => {
    const rand = rng(31);
    c.fillStyle = '#2f3338';
    c.fillRect(0, 0, s, s);
    const n = 4;
    const w = s / n;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n * 2; j++) {
        const k = 0.85 + rand() * 0.3;
        c.fillStyle = `rgb(${Math.round(78 * k)},${Math.round(84 * k)},${Math.round(92 * k)})`;
        c.fillRect(i * w + ((j % 2) * w) / 2 + 1.5, (j * w) / 2 + 1.5, w - 3, w / 2 - 3);
      }
  });
const sandstoneTexture = () =>
  canvasTexture('sandstone', 256, (c, s) => {
    const rand = rng(37);
    c.fillStyle = '#9c8463';
    c.fillRect(0, 0, s, s);
    const n = 6;
    const w = s / n;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const k = 0.88 + rand() * 0.2;
        c.fillStyle = `rgb(${Math.round(222 * k)},${Math.round(196 * k)},${Math.round(156 * k)})`;
        c.fillRect(i * w + 1.5, j * w + 1.5, w - 3, w - 3);
      }
  });
const flatMat = (key: string, map: () => THREE.CanvasTexture, factor: number) =>
  shared(
    key,
    () =>
      new THREE.MeshStandardMaterial({
        map: map(),
        roughness: 0.9,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: factor,
        polygonOffsetUnits: factor,
        side: THREE.DoubleSide,
      }),
  );
/** Landscape textures tile every 4 m. */
const LAND_UV = 4;
const LAND = {
  gravel: (factor = -1) => flatMat(`gravel:${factor}`, gravelTexture, factor),
  slate: (factor = -1) => flatMat(`slate:${factor}`, slateTexture, factor),
  sandstone: (factor = -1) => flatMat(`sandstone:${factor}`, sandstoneTexture, factor),
  track: () => plain('track', 0xb5553a, 0.9, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  lane: () => plain('lane', 0xf2efe8, 0.7, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  court: (k: 'pickle' | 'hoop') =>
    plain(`court:${k}`, k === 'pickle' ? 0x2f6f9f : 0xb4633a, 0.75, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  surround: () => plain('court-surround', 0x2f6a4a, 0.85, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  net: () => plain('net', 0x1f2933, 0.9),
  stoneDark: () => plain('stone-dark', 0x4b4f52, 0.85),
  rock: () => plain('rock', 0x5b5d58, 0.95, { flatShading: true }),
  pond: () =>
    plain('koi', 0x1f8f86, 0.08, { emissive: 0x0c6f6a, emissiveIntensity: 0.6, metalness: 0.15, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  jet: () => plain('jet', 0xd8f6ff, 0.2, { emissive: 0x9fe8ff, emissiveIntensity: 1.2, transparent: true, opacity: 0.85 }),
  white: () => plain('white', 0xf3f1ec, 0.6),
  orange: () => plain('hoop', 0xe0662a, 0.5, { metalness: 0.4 }),
};

const OLIVE = [0x7d8f6a, 0x8a9a75, 0x6f7f5e].map((h) => new THREE.Color(h));
const SCULPTED = [0x1f3a2a, 0x2b3d26, 0x5a1f24, 0x22332a].map((h) => new THREE.Color(h));
const LAVENDER = [0x7b6aa8, 0x6d7f5a, 0x8a9a75, 0x9b86c4].map((h) => new THREE.Color(h));
const MOSS = [0x24402c, 0x2e4a2a, 0x1f3a26].map((h) => new THREE.Color(h));

interface TreeStyle {
  palms: number;
  sMin: number;
  sMax: number;
  hMin: number;
  hMax: number;
  colors?: THREE.Color[];
  planter?: boolean;
  /** No tree top above this height (absolute z): taller trees are drawn shorter, or left out. */
  ceil?: number;
}

/**
 * Height of a tree's top above its base, as `plantMeshes` draws it: a broadleaf canopy (radius 1.7, ×1.2 tall)
 * centred 3.6·s·h up; a palm trunk 2.6·2.3·s·h tall under a frond cone 1·s tall, dropped 0.15.
 */
const treeTop = (s: number, h: number, palm: boolean) => (palm ? 5.98 * s * h + Math.max(0, 0.5 * s - 0.15) : 5.64 * s * h);

/** `t` cut shorter to keep its top under `ceil` (under a soffit, or near the top roof), or null if it would be squat. */
function underCeil(t: TreeI, ceil: number): TreeI | null {
  if (t.z + treeTop(t.s, t.h, t.palm) <= ceil) return t;
  // the top is linear in h
  const h = (ceil - t.z - treeTop(t.s, 0, t.palm)) / (treeTop(t.s, 1, t.palm) - treeTop(t.s, 0, t.palm));
  return h >= 0.6 ? { ...t, h } : null;
}

/** Trees on a grid of stable cells over `region` (see scatterTrees), sized and coloured by `st`. */
function themedTrees(kit: Kit, region: PathsD, z: number, spacing: number, max: number, salt: string, st: TreeStyle) {
  const polys = polygons(region);
  if (!polys.length) return;
  const { sp, cells } = gridCells(polys, spacing, pathsArea(region), max);
  const base = z + (st.planter ? 0.45 : 0);
  for (const [i, j] of cells) {
    if (kit.trees.length >= MAX_TREES) return;
    const r = rng(hashStr(`${salt}:${i}:${j}`));
    if (r() < 0.16) continue;
    const p: XY = [i * sp + (r() - 0.5) * sp * 0.62, j * sp + (r() - 0.5) * sp * 0.62];
    if (!inside(p, polys)) continue;
    const s = st.sMin + r() * (st.sMax - st.sMin);
    const t = underCeil(
      {
        x: p[0],
        y: p[1],
        z: base,
        s,
        h: st.hMin + r() * (st.hMax - st.hMin),
        w: Math.min(0.8 + r() * 0.42, 1.4 / s),
        tint: Math.floor(r() * 15),
        palm: r() < st.palms,
        planter: st.planter ? 1.2 + r() * 0.35 : 0,
        color: st.colors ? st.colors[Math.floor(r() * st.colors.length)] : undefined,
      },
      st.ceil ?? Infinity,
    );
    if (t) kit.trees.push(t);
  }
}

/** Shrubs on stable cells; `flowering` share in bougainvillea / ixora tints, the rest green or in `colors`. */
function themedShrubs(kit: Kit, region: PathsD, z: number, spacing: number, max: number, salt: string, flowering: number, colors?: THREE.Color[], thin = false) {
  const polys = polygons(region);
  if (!polys.length) return;
  const { sp, cells } = gridCells(polys, spacing, pathsArea(region), max, thin);
  for (const [i, j] of cells) {
    if (kit.shrubs.length >= MAX_SHRUBS) return;
    const r = rng(hashStr(`${salt}:${i}:${j}`));
    const p: XY = [i * sp + (r() - 0.5) * sp * 0.7, j * sp + (r() - 0.5) * sp * 0.7];
    if (!inside(p, polys)) continue;
    const f = r();
    kit.shrubs.push({
      x: p[0],
      y: p[1],
      z,
      s: 0.55 + r() * 0.45,
      tint: f < flowering * 0.7 ? 5 : f < flowering ? 6 : Math.floor(r() * 5),
      color: colors && f >= flowering ? colors[Math.floor(r() * colors.length)] : undefined,
    });
  }
}

/** Landscape theme: tree style, flowering share and shrub colours for the planted ground and the decks. */
function themeTrees(theme: Spec['openArea']['landscape']): { tree: TreeStyle; flowering: number; shrubColors?: THREE.Color[]; spacing: number } {
  switch (theme) {
    case 'zen-courtyard':
      return { tree: { palms: 0, sMin: 0.7, sMax: 0.92, hMin: 0.85, hMax: 1.05, colors: SCULPTED }, flowering: 0, shrubColors: MOSS, spacing: 9 };
    case 'mediterranean':
      return { tree: { palms: 0, sMin: 0.66, sMax: 0.86, hMin: 0.8, hMax: 1.0, colors: OLIVE }, flowering: 0.05, shrubColors: LAVENDER, spacing: 7 };
    case 'urban-plaza':
      return { tree: { palms: 0, sMin: 0.9, sMax: 1.05, hMin: 1.0, hMax: 1.2 }, flowering: 0.08, spacing: 7 };
    default:
      return { tree: { palms: 0.45, sMin: 0.8, sMax: 1.2, hMin: 0.9, hMax: 1.35 }, flowering: 0.35, spacing: 6 };
  }
}

const circle = (c: XY, r: number, n = 24): XY[] => Array.from({ length: n }, (_, k) => [c[0] + r * Math.cos((2 * Math.PI * k) / n), c[1] + r * Math.sin((2 * Math.PI * k) / n)] as XY);
const disc = (c: XY, r: number, n = 24): PathsD => [toPath(circle(c, r, n))];
const P3 = (q: XY, z: number) => [q[0], q[1], z];

/** A landscaped surface: the podium sky-park, a courtyard deck or the planted ground beyond the fire road. */
interface Area {
  kind: 'ground' | 'deck';
  region: PathsD;
  z: number;
  /** Where features may still go. */
  free: PathsD;
  /** Flat finishes laid by features: cut from the area's own surface so nothing is coplanar. */
  claims: PathsD;
  /** Feature footprints with their clearance: no trees there. */
  busy: PathsD;
  fr: Frame;
  salt: string;
  /** No tree top above this height: the soffit over a deck, or the roof envelope near the top. */
  ceil: number;
}

function areaOf(kind: Area['kind'], region: PathsD, z: number, margin: number, salt: string, ceil = Infinity): Area | null {
  const polys = polygons(region);
  if (!polys.length) return null;
  const largest = [...polys].sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)))[0];
  return { kind, region, z, free: inset(region, margin), claims: [], busy: [], fr: frameOf(largest.outer), salt, ceil };
}

/** Reserve `ring` (+ `gap`) in an area: no more features or trees there, and (surface) no area finish under it. */
function claim(a: Area, ring: XY[], gap: number, surface = true) {
  a.free = minus(a.free, grow(ring, gap));
  a.busy.push(...grow(ring, gap + 1.5));
  if (surface) a.claims.push(toPath(ring));
}

/**
 * The first l × w rectangle (frame axes) inside `allowed`, best `score` first. Unlike `place` it tries every
 * candidate of a finer grid, cheaply ruling out most by their corners, so a site ring with the building in its
 * middle still finds its corners.
 */
function placeIn(allowed: PathsD, f: Frame, l: number, w: number, score: (x: number, y: number) => number): Placed | null {
  if (!allowed.length) return null;
  const polys = polygons(allowed);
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
  const step = Math.max(1.5, Math.min(l, w) / 3);
  const nx = Math.min(48, Math.max(2, Math.ceil((bx - ax) / step)));
  const ny = Math.min(48, Math.max(2, Math.ceil((by - ay) / step)));
  const cands: [number, number][] = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) cands.push([ax + ((bx - ax) * i) / nx, ay + ((by - ay) * j) / ny]);
  cands.sort((p, q) => score(p[0], p[1]) - score(q[0], q[1]));
  let tries = 0;
  for (const [cx, cy] of cands) {
    // corners a few cm in (a snug fit touches the boundary), then the exact test
    if (!inside(toWorld(f, cx, cy), polys) || !rectAt(f, cx, cy, l - 0.1, w - 0.1).every((q) => inside(q, polys))) continue;
    const ring = rectAt(f, cx, cy, l, w);
    if (fits(ring, allowed)) return { ring, cx, cy };
    if (++tries >= 40) break;
  }
  return null;
}

/**
 * `placeShrinking` over every candidate (`placeIn`), optionally trying the rectangle turned at each size: finds the
 * free end of a roof whose middle the core or the crown's pavilion already takes.
 */
function fitShrinking(allowed: PathsD, f: Frame, l: number, w: number, minL: number, minW: number, score: (x: number, y: number) => number, turn = false): Placed | null {
  for (let k = 0; k < 4; k++) {
    const L = Math.max(minL, l);
    const W = Math.max(minW, w);
    const r = placeIn(allowed, f, L, W, score) ?? (turn ? placeIn(allowed, f, W, L, score) : null);
    if (r) return r;
    if (l <= minL && w <= minW) break;
    l *= 0.75;
    w *= 0.8;
  }
  return null;
}

/** The first area (by kind in `order`, most free space first) where an l × w rectangle fits, trying `scales`. */
function placeFeature(areas: Area[], order: Area['kind'][], l: number, w: number, scales: number[], score?: (a: Area) => (x: number, y: number) => number) {
  for (const kind of order)
    for (const a of areas.filter((x) => x.kind === kind && x.free.length).sort((x, y) => pathsArea(y.free) - pathsArea(x.free)))
      for (const k of scales) {
        const at = placeIn(a.free, a.fr, l * k, w * k, score ? score(a) : (x, y) => Math.hypot(x, y));
        if (at) return { area: a, at, k };
      }
  return null;
}

// ---- water features

/** Resort or lap pool: coping rim, water below its top, a timber sun-deck around it with loungers. */
function resortPool(kit: Kit, a: Area, at: Placed, lap: boolean) {
  const { fr, z } = a;
  const { L, W } = sizeOf(at.ring);
  const band = lap ? 1.6 : 2.6;
  const inner = rectAt(fr, at.cx, at.cy, L - 0.6, W - 0.6);
  const deckPs = minus(meet(grow(at.ring, band), a.free), [toPath(at.ring)]);
  slabOf(kit.buf(MAT.deck()), deckPs, z, z + 0.26);
  slabOf(kit.buf(MAT.coping()), minus([toPath(at.ring)], [toPath(inner)]), z, z + 0.5);
  kit.buf(MAT.water()).cap(inner, [], z + 0.42);
  const lounger = kit.buf(MAT.cushion());
  for (const side of [-1, 1])
    for (let x = -L / 2 + 1; x <= L / 2 - 1; x += 1.6) {
      const r = rectAt(fr, at.cx + x, at.cy + side * (W / 2 + 0.25 + 1.05), 0.75, 1.9);
      if (fits(r, deckPs)) lounger.box(r, z + 0.26, z + 0.6);
    }
  a.claims.push(...meet(grow(at.ring, band), a.free), toPath(at.ring));
  claim(a, at.ring, band + 1.2, false);
}

/** Koi pond: a chamfered basin with a dark stone rim, teal water, stepping stones across and a few boulders. */
function koiPond(kit: Kit, a: Area, at: Placed) {
  const { fr, z } = a;
  const { L, W } = sizeOf(at.ring);
  const c = Math.min(L, W) * 0.28;
  const oct: XY[] = (
    [
      [-L / 2 + c, -W / 2],
      [L / 2 - c, -W / 2],
      [L / 2, -W / 2 + c],
      [L / 2, W / 2 - c],
      [L / 2 - c, W / 2],
      [-L / 2 + c, W / 2],
      [-L / 2, W / 2 - c],
      [-L / 2, -W / 2 + c],
    ] as XY[]
  ).map(([x, y]) => toWorld(fr, at.cx + x, at.cy + y));
  const pond: PathsD = [toPath(oct)];
  const water = inset(pond, 0.45);
  slabOf(kit.buf(LAND.stoneDark()), minus(pond, water), z, z + 0.32);
  caps(kit.buf(LAND.pond()), water, z + 0.22);
  const stones = kit.buf(MAT.coping());
  const n = Math.max(3, Math.floor((L - 1.2) / 1.1));
  for (let i = 0; i < n; i++) {
    const x = -L / 2 + 0.9 + ((i + 0.5) * (L - 1.8)) / n;
    const y = Math.sin(i * 1.3) * Math.min(0.9, W * 0.15);
    stones.box(rectAt(fr, at.cx + x, at.cy + y, 0.62, 0.5), z + 0.1, z + 0.34);
  }
  const rock = kit.buf(LAND.rock());
  for (const [x, y] of [
    [-L / 2 + 0.4, 0],
    [L / 2 - 0.5, W * 0.2],
  ] as XY[])
    rock.box(rectAt(fr, at.cx + x, at.cy + y, 0.55, 0.5), z + 0.32, z + 0.75);
  a.claims.push(...pond);
  claim(a, oct, 1.2, false);
}

/** Fountain plaza: sandstone ring, a round basin, a two-tier fountain and a lit jet (≤ 2.6 m). */
function fountainPlaza(kit: Kit, a: Area, at: Placed) {
  const { z } = a;
  const R = sizeOf(at.ring).L / 2;
  const c = toWorld(a.fr, at.cx, at.cy);
  const rb = Math.max(2.4, R - 2);
  caps(kit.buf(LAND.sandstone(-2)), minus(disc(c, R, 32), disc(c, rb, 32)), z, LAND_UV);
  slabOf(kit.buf(MAT.coping()), minus(disc(c, rb, 32), disc(c, rb - 0.35, 32)), z, z + 0.55);
  const water = kit.buf(MAT.water());
  water.cap(circle(c, rb - 0.35, 32), [], z + 0.45);
  const stone = kit.buf(MAT.coping());
  stone.sides(circle(c, 0.5, 12), z + 0.45, z + 1.0);
  slabOf(stone, minus(disc(c, 1.6, 20), disc(c, 1.4, 20)), z + 1.0, z + 1.2);
  stone.cap(circle(c, 1.6, 20), [], z + 1.0);
  water.cap(circle(c, 1.4, 20), [], z + 1.14);
  stone.sides(circle(c, 0.25, 10), z + 1.14, z + 1.75);
  slabOf(stone, minus(disc(c, 0.8, 16), disc(c, 0.65, 16)), z + 1.75, z + 1.9);
  stone.cap(circle(c, 0.8, 16), [], z + 1.75);
  water.cap(circle(c, 0.65, 16), [], z + 1.85);
  kit.buf(LAND.jet()).box(circle(c, 0.12, 8), z + 1.85, z + 2.6);
  a.claims.push(...disc(c, R, 32));
  claim(a, circle(c, R, 16), 0.8, false);
}

// ---- sports and social

/** A court l × w centred at (cx, cy) in the area frame inside the `outer` surround; lines [x, y, l, w] relative to its centre. */
function courtSurface(
  kit: Kit,
  a: Area,
  outer: XY[],
  cx: number,
  cy: number,
  l: number,
  w: number,
  kind: 'pickle' | 'hoop',
  lines: [number, number, number, number][],
  extra: PathsD = [],
) {
  const { fr, z } = a;
  const courtR = rectAt(fr, cx, cy, l, w);
  const ln: PathsD = [...lines.map(([x, y, ll, ww]) => toPath(rectAt(fr, cx + x, cy + y, ll, ww))), ...extra];
  const lineU = ln.length ? meet(unionD(ln, FillRule.NonZero, PREC), [toPath(courtR)]) : [];
  caps(kit.buf(LAND.surround()), minus([toPath(outer)], [toPath(courtR)]), z);
  caps(kit.buf(LAND.court(kind)), minus([toPath(courtR)], lineU), z);
  caps(kit.buf(LAND.lane()), lineU, z);
  a.claims.push(toPath(outer));
  claim(a, outer, 0.8, false);
}

/** Pickleball: a 13.4 × 6.1 m court (scaled by k) with its kitchen lines, net and posts. */
function pickleball(kit: Kit, a: Area, at: Placed, k: number) {
  const l = 13.4 * k;
  const w = 6.1 * k;
  const t = 0.06;
  const nvz = 2.13 * k;
  courtSurface(kit, a, at.ring, at.cx, at.cy, l, w, 'pickle', [
    [0, -w / 2 + t / 2, l, t],
    [0, w / 2 - t / 2, l, t],
    [-l / 2 + t / 2, 0, t, w],
    [l / 2 - t / 2, 0, t, w],
    [-nvz, 0, t, w],
    [nvz, 0, t, w],
    [-(nvz + l / 2) / 2, 0, l / 2 - nvz, t],
    [(nvz + l / 2) / 2, 0, l / 2 - nvz, t],
  ]);
  const { fr, z } = a;
  kit.buf(LAND.net()).box(rectAt(fr, at.cx, at.cy, 0.04, w + 0.4), z, z + 0.88);
  for (const s of [-1, 1]) kit.buf(MAT.rail()).box(rectAt(fr, at.cx, at.cy + s * (w / 2 + 0.3), 0.1, 0.1), z, z + 0.95);
}

/** Half basketball court (14 × 11 m, scaled by k) in a 15.5 × 12 m surround: key, arcs, pole, backboard and hoop. */
function halfCourt(kit: Kit, a: Area, at: Placed, k: number) {
  const l = 14 * k;
  const w = 11 * k;
  const t = 0.06;
  const { fr, z } = a;
  const cx = at.cx + 0.45 * k; // 1.2 m behind the baseline for the pole
  const cy = at.cy;
  const base = -l / 2;
  const key = 5.8 * k;
  const keyW = 4.9 * k;
  const hoop = base + 1.575 * k;
  const arcBand = (ax: number, r: number) => {
    const pts: XY[] = [];
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const th = -Math.PI / 2 + (Math.PI * i) / n;
      pts.push(toWorld(fr, cx + ax + (r + t / 2) * Math.cos(th), cy + (r + t / 2) * Math.sin(th)));
    }
    for (let i = n; i >= 0; i--) {
      const th = -Math.PI / 2 + (Math.PI * i) / n;
      pts.push(toWorld(fr, cx + ax + (r - t / 2) * Math.cos(th), cy + (r - t / 2) * Math.sin(th)));
    }
    return toPath(pts);
  };
  courtSurface(
    kit,
    a,
    at.ring,
    cx,
    cy,
    l,
    w,
    'hoop',
    [
      [0, -w / 2 + t / 2, l, t],
      [0, w / 2 - t / 2, l, t],
      [base + t / 2, 0, t, w],
      [l / 2 - t / 2, 0, t, w],
      [base + key / 2, -keyW / 2, key, t],
      [base + key / 2, keyW / 2, key, t],
      [base + key, 0, t, keyW],
    ],
    [arcBand(base + key, 1.8 * k), arcBand(hoop, 6.75 * k)],
  );
  // pole behind the baseline, arm into the backboard, backboard, hoop at 3.05 m
  const bb = base + 1.2 * k;
  const pole = base - 0.45 * k;
  kit.buf(MAT.rail()).box(rectAt(fr, cx + pole, cy, 0.2, 0.2), z, z + 3.4);
  kit.buf(MAT.rail()).box(rectAt(fr, cx + (pole + bb) / 2, cy, bb - pole, 0.12), z + 3.28, z + 3.4);
  kit.buf(LAND.white()).box(rectAt(fr, cx + bb, cy, 0.05, 1.8), z + 2.9, z + 3.95);
  const hc = toWorld(fr, cx + hoop, cy);
  slabOf(kit.buf(LAND.orange()), minus(disc(hc, 0.25 * k, 16), disc(hc, 0.21 * k, 16)), z + 3.03, z + 3.07);
}

/** Café terrace: a timber deck with tables, chairs and umbrellas in the awning colour. */
function cafeTerrace(kit: Kit, look: Look, a: Area, at: Placed) {
  const { fr, z } = a;
  const { L, W } = sizeOf(at.ring);
  kit.buf(MAT.deck()).box(at.ring, z, z + 0.18);
  const zt = z + 0.18;
  const umbrella = kit.buf(look.awning);
  const pole = kit.buf(MAT.rail());
  const table = kit.buf(MAT.timber());
  const chair = kit.buf(MAT.cushion());
  const nx = Math.max(1, Math.floor(L / 3.4));
  const ny = Math.max(1, Math.floor(W / 3.4));
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const x = -L / 2 + ((i + 0.5) * L) / nx;
      const y = -W / 2 + ((j + 0.5) * W) / ny;
      table.box(rectAt(fr, at.cx + x, at.cy + y, 0.8, 0.8), zt + 0.68, zt + 0.74);
      pole.box(rectAt(fr, at.cx + x, at.cy + y, 0.07, 0.07), zt, zt + 2.3);
      for (const [dx, dy] of [
        [-0.75, 0],
        [0.75, 0],
        [0, -0.75],
        [0, 0.75],
      ] as XY[])
        chair.box(rectAt(fr, at.cx + x + dx, at.cy + y + dy, 0.42, 0.42), zt, zt + 0.46);
      // umbrella canopy: a low eight-sided cone, apex 2.65 m
      const c = toWorld(fr, at.cx + x, at.cy + y);
      const rim = circle(c, 1.35, 8);
      for (let m = 0; m < 8; m++) umbrella.tri(P3(rim[m], zt + 2.25), P3(rim[(m + 1) % 8], zt + 2.25), P3(c, zt + 2.65));
    }
  a.claims.push(toPath(at.ring));
  claim(a, at.ring, 1.2, false);
}

/** Amphitheatre lawn: a timber stage and three grass tiers in a half-ring facing it, a paved apron between. */
function amphitheatre(kit: Kit, a: Area, at: Placed, k: number) {
  const { fr, z } = a;
  const { L, W } = sizeOf(at.ring);
  const R0 = 3.2 * k;
  const gap = 0.6;
  const rMax = Math.min(L / 2, W - 0.6) - 0.2;
  const step = (rMax - R0 - gap) / 3;
  if (step < 0.7) return;
  const cy = -W / 2 + 0.3;
  const arc = (r: number, rev: boolean) => {
    const pts: XY[] = [];
    const n = 20;
    for (let i = 0; i <= n; i++) {
      const th = (Math.PI * (rev ? n - i : i)) / n;
      pts.push(toWorld(fr, at.cx + r * Math.cos(th), at.cy + cy + r * Math.sin(th)));
    }
    return pts;
  };
  kit.buf(MAT.deck()).box(arc(R0, false), z, z + 0.3);
  kit.buf(MAT.paving()).cap([...arc(R0 + gap, false), ...arc(R0, true)], [], z);
  const riser = kit.buf(MAT.coping());
  const turf = kit.buf(MAT.green());
  for (let i = 0; i < 3; i++) {
    const r0 = R0 + gap + i * step;
    const r1 = r0 + step;
    const h0 = i * 0.45;
    const h1 = h0 + 0.45;
    const outer = arc(r1, false);
    const inner = arc(r0, true);
    turf.cap([...outer, ...inner], [], z + h1);
    // the step's face on its inner arc, its two ends, and the back of the top tier
    const ia = arc(r0, false);
    for (let j = 0; j + 1 < ia.length; j++) riser.quad(P3(ia[j], z + h0), P3(ia[j + 1], z + h0), P3(ia[j + 1], z + h1), P3(ia[j], z + h1));
    for (const [p, q] of [
      [outer[0], inner[inner.length - 1]],
      [outer[outer.length - 1], inner[0]],
    ] as [XY, XY][])
      riser.quad(P3(p, z), P3(q, z), P3(q, z + h1), P3(p, z + h1));
    if (i === 2) for (let j = 0; j + 1 < outer.length; j++) riser.quad(P3(outer[j], z), P3(outer[j + 1], z), P3(outer[j + 1], z + h1), P3(outer[j], z + h1));
  }
  a.claims.push(toPath(arc(R0 + gap + 3 * step, false)));
  claim(a, at.ring, 1.0, false);
}

/** A 1.8 m running track with a lane line, along the plot boundary (or the deck edge), clipped to the area. */
function joggingLoop(kit: Kit, a: Area, plot: PathsD | null): boolean {
  const ref = plot ?? a.region;
  const o = a.kind === 'ground' ? 0.8 : 0.7;
  const track = meet(minus(inset(ref, o), inset(ref, o + 1.8)), a.kind === 'ground' ? inset(a.region, 0.3) : a.region);
  if (pathsArea(track) < 40) return false;
  const lane = meet(minus(inset(ref, o + 0.86), inset(ref, o + 0.94)), track);
  caps(kit.buf(LAND.track()), minus(track, lane), a.z);
  caps(kit.buf(LAND.lane()), lane, a.z);
  a.claims.push(...track);
  a.free = minus(a.free, inflatePathsD(track, 0.8, JoinType.Miter, EndType.Polygon, 2, PREC));
  a.busy.push(...inflatePathsD(track, 1.5, JoinType.Miter, EndType.Polygon, 2, PREC));
  return true;
}

/** Open timber gazebo: platform, four posts, a terracotta pyramid roof and a warm soffit. */
function gazebo(kit: Kit, look: Look, a: Area, at: Placed) {
  const { fr, z } = a;
  const { L } = sizeOf(at.ring);
  const h = L / 2;
  const e = h + 0.2;
  const eave = z + 2.45;
  const apex = z + 3.5;
  kit.buf(MAT.deck()).box(at.ring, z, z + 0.3);
  // posts reach the roof at their outer face
  const pc = h - 0.35;
  const postTop = eave + ((apex - eave) * (e - pc - 0.09)) / e;
  const post = kit.buf(MAT.timber());
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) post.box(rectAt(fr, at.cx + sx * pc, at.cy + sy * pc, 0.18, 0.18), z + 0.3, postTop);
  const roof = kit.buf(MAT.terracotta());
  const ring = (
    [
      [-e, -e],
      [e, -e],
      [e, e],
      [-e, e],
    ] as XY[]
  ).map(([x, y]) => toWorld(fr, at.cx + x, at.cy + y));
  const top = toWorld(fr, at.cx, at.cy);
  for (let m = 0; m < 4; m++) roof.tri(P3(ring[m], eave), P3(ring[(m + 1) % 4], eave), P3(top, apex));
  kit.buf(look.light).cap(rectAt(fr, at.cx, at.cy, L - 1.1, L - 1.1), [], z + 2.4);
  claim(a, at.ring, 1.0);
}

// ---- theme patches

/** Zen garden: raked gravel in a dark stone border, rocks and one sculptural tree. */
function zenGarden(kit: Kit, a: Area, at: Placed) {
  const { fr, z } = a;
  const ring: PathsD = [toPath(at.ring)];
  const gravel = inset(ring, 0.35);
  slabOf(kit.buf(LAND.stoneDark()), minus(ring, gravel), z, z + 0.2);
  caps(kit.buf(LAND.gravel(-2)), gravel, z, LAND_UV);
  const { L, W } = sizeOf(at.ring);
  const rock = kit.buf(LAND.rock());
  for (const [x, y, s] of [
    [-L * 0.25, -W * 0.15, 1.0],
    [L * 0.18, W * 0.2, 0.7],
    [L * 0.3, -W * 0.22, 0.5],
  ])
    rock.box(rectAt(fr, at.cx + x, at.cy + y, 1.1 * s, 0.8 * s), z, z + 0.7 * s);
  const t = toWorld(fr, at.cx - L * 0.32, at.cy + W * 0.22);
  const tree = underCeil({ x: t[0], y: t[1], z, s: 0.75, h: 0.9, w: 1.2, tint: 0, palm: false, planter: 0, color: SCULPTED[2] }, a.ceil);
  if (tree) kit.trees.push(tree);
  a.claims.push(...ring);
  claim(a, at.ring, 1.5, false);
}

/** Mediterranean terrace: sandstone paving, a timber pergola and terracotta pots of lavender. */
function sandstoneTerrace(kit: Kit, a: Area, at: Placed) {
  const { fr, z } = a;
  caps(kit.buf(LAND.sandstone(-2)), [toPath(at.ring)], z, LAND_UV);
  const { L, W } = sizeOf(at.ring);
  const pg: Placed = { ring: rectAt(fr, at.cx - L * 0.18, at.cy, L * 0.5, W * 0.7), cx: at.cx - L * 0.18, cy: at.cy };
  pergola(kit.buf(MAT.timber()), fr, pg, z, 2.8);
  const pot = kit.buf(MAT.terracotta());
  const soil = kit.buf(MAT.green());
  for (const [x, y] of [
    [L / 2 - 0.8, W / 2 - 0.8],
    [L / 2 - 0.8, -W / 2 + 0.8],
    [L * 0.18, W / 2 - 0.8],
    [L * 0.18, -W / 2 + 0.8],
  ] as XY[]) {
    const c = toWorld(fr, at.cx + x, at.cy + y);
    pot.sides(circle(c, 0.45, 10), z, z + 0.6);
    soil.cap(circle(c, 0.42, 10), [], z + 0.55);
    kit.shrubs.push({ x: c[0], y: c[1], z: z + 0.55, s: 0.55, tint: 0, color: LAVENDER[0] });
  }
  a.claims.push(toPath(at.ring));
  claim(a, at.ring, 1.2, false);
}

/** Urban plaza: slate paving with a bosque of trees in raised planters. */
function slatePlaza(kit: Kit, a: Area, at: Placed) {
  const { fr, z } = a;
  caps(kit.buf(LAND.slate(-2)), [toPath(at.ring)], z, LAND_UV);
  const { L, W } = sizeOf(at.ring);
  const nx = Math.max(2, Math.floor(L / 4.5));
  const ny = Math.max(2, Math.floor(W / 4.5));
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      if (kit.trees.length >= MAX_TREES) break;
      const p = toWorld(fr, at.cx - L / 2 + ((i + 0.5) * L) / nx, at.cy - W / 2 + ((j + 0.5) * W) / ny);
      const t = underCeil({ x: p[0], y: p[1], z: z + 0.45, s: 0.85, h: 1.05, w: 1.0, tint: i + j, palm: false, planter: 1.1 }, a.ceil);
      if (t) kit.trees.push(t);
    }
  a.claims.push(toPath(at.ring));
  claim(a, at.ring, 1.2, false);
}

/** Warm bollards every `every` m along the edges of `region`, clear of `avoid`, at most `max`. */
function bollards(kit: Kit, look: Look, region: PathsD, z: number, every: number, max: number, avoid: PathsD) {
  const avoidP = polygons(avoid);
  const post = kit.buf(MAT.rail());
  const lamp = kit.buf(look.light);
  let n = 0;
  for (const p of polygons(region))
    for (const r of [p.outer, ...p.holes])
      for (let i = 0; i < r.length && n < max; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const k = Math.floor(L / every);
        for (let j = 1; j <= k && n < max; j++) {
          const q: XY = [a[0] + ((b[0] - a[0]) * j) / (k + 1), a[1] + ((b[1] - a[1]) * j) / (k + 1)];
          if (avoidP.length && inside(q, avoidP)) continue;
          const sq: XY[] = [
            [q[0] - 0.07, q[1] - 0.07],
            [q[0] + 0.07, q[1] - 0.07],
            [q[0] + 0.07, q[1] + 0.07],
            [q[0] - 0.07, q[1] + 0.07],
          ];
          post.box(sq, z, z + 0.78);
          lamp.box(sq, z + 0.78, z + 0.94);
          n++;
        }
      }
}

// ---- roofs and crowns

/** Crown along a roof's parapet, in the spec's frame and glow colours (≤ 1.45 m above the deck). */
function customCrown(kit: Kit, look: Look, style: Spec['crown']['style'], ring: XY[], floor: PathsD, z: number) {
  const frame = kit.buf(look.crownFrame);
  const glow = kit.buf(look.crownGlow);
  if (style === 'illuminated-halo') {
    // a floating LED halo on slim posts over the parapet
    slabOf(glow, edgeBand(ring, floor, 0.05, 0.17), z + 1.3, z + PLANT_H);
    for (const [a, b, n] of outerEdges(ring, floor, 1)) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const k = Math.max(1, Math.round(L / 2.4));
      for (let j = 0; j <= k; j++) {
        const s = Math.min(L - 0.3, Math.max(0.3, (j * L) / k));
        const m: XY = [a[0] + t[0] * s, a[1] + t[1] * s];
        edgeBox(frame, [m[0] - t[0] * 0.05, m[1] - t[1] * 0.05], [m[0] + t[0] * 0.05, m[1] + t[1] * 0.05], n, 0.06, 0.16, z + PARAPET_H, z + 1.3);
      }
    }
  } else if (style === 'vertical-fins') {
    // accent fins on the parapet under a lit rail
    const zr = z + PLANT_H - 0.1;
    slabOf(glow, edgeBand(ring, floor, 0.03, 0.17), zr, z + PLANT_H);
    for (const [a, b, n] of outerEdges(ring, floor, 1)) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const k = Math.max(1, Math.round(L / 1.1));
      for (let j = 0; j < k; j++) {
        const s = ((j + 0.5) * L) / k;
        if (s < 0.3 || s > L - 0.3) continue;
        const m: XY = [a[0] + t[0] * s, a[1] + t[1] * s];
        edgeBox(frame, [m[0] - t[0] * 0.04, m[1] - t[1] * 0.04], [m[0] + t[0] * 0.04, m[1] + t[1] * 0.04], n, 0.05, 0.15, z + PARAPET_H, zr);
      }
    }
  } else if (style === 'timber-trellis') {
    // a timber trellis 1.4 m deep along the roof edge, on posts, with a warm light line under its inner beam
    const timber = kit.buf(MAT.timber());
    for (const [a, b, n] of outerEdges(ring, floor, 3.4)) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const at = (s: number): XY => [a[0] + t[0] * s, a[1] + t[1] * s];
      const a2 = at(1.5);
      const b2 = at(L - 1.5);
      edgeBox(timber, a2, b2, n, 0.08, 0.2, z + 1.23, z + 1.33);
      edgeBox(timber, a2, b2, n, 1.25, 1.37, z + 1.23, z + 1.33);
      edgeBox(glow, a2, b2, n, 1.25, 1.31, z + 1.17, z + 1.23);
      for (let s = 1.6; s <= L - 1.6; s += 2.4) {
        edgeBox(timber, at(s - 0.06), at(s + 0.06), n, 0.08, 0.2, z + PARAPET_H, z + 1.23);
        edgeBox(timber, at(s - 0.06), at(s + 0.06), n, 1.25, 1.37, z, z + 1.17);
      }
      for (let s = 1.7; s <= L - 1.7; s += 0.5) edgeBox(timber, at(s - 0.03), at(s + 0.03), n, 0.06, 1.4, z + 1.33, z + 1.43);
    }
  }
  // thai-pavilion, stepped-lantern and minimal: the parapet in the accent colour, a structure over the core
}

/** Thai pavilion over the roof core: posts, a hipped roof with a gilded ridge (≤ 1.45 m) and a warm soffit. */
function thaiPavilion(kit: Kit, look: Look, fr: Frame, at: Placed, z: number) {
  const { L, W } = sizeOf(at.ring);
  const frame = kit.buf(look.crownFrame);
  const eave = z + 0.95;
  const ridge = z + PLANT_H;
  kit.buf(MAT.deck()).box(rectAt(fr, at.cx, at.cy, L - 0.5, W - 0.5), z, z + 0.15);
  for (const sx of [-1, 0, 1]) for (const sy of [-1, 1]) frame.box(rectAt(fr, at.cx + sx * (L / 2 - 0.55), at.cy + sy * (W / 2 - 0.55), 0.2, 0.2), z + 0.15, eave);
  const roof = kit.buf(look.std('thai-roof', mixHex(hexNum(look.spec.crown.accentHex, 0xd8b272), 0x7a2e1e, 0.55), 0.55, { metalness: 0.2 }));
  const q = (x: number, y: number, zz: number) => P3(toWorld(fr, at.cx + x, at.cy + y), zz);
  const hx = L / 2;
  const hy = W / 2;
  const r = Math.min(hy, 0.6 * hx);
  roof.quad(q(-hx, -hy, eave), q(hx, -hy, eave), q(hx - r, 0, ridge), q(-hx + r, 0, ridge));
  roof.quad(q(hx, hy, eave), q(-hx, hy, eave), q(-hx + r, 0, ridge), q(hx - r, 0, ridge));
  roof.tri(q(-hx, hy, eave), q(-hx, -hy, eave), q(-hx + r, 0, ridge));
  roof.tri(q(hx, -hy, eave), q(hx, hy, eave), q(hx - r, 0, ridge));
  frame.box(rectAt(fr, at.cx, at.cy, 2 * (hx - r), 0.14), ridge - 0.1, ridge);
  kit.buf(look.crownGlow).cap(rectAt(fr, at.cx, at.cy, L - 1.0, W - 1.0), [], eave - 0.05);
}

/** Stepped lantern over the core: a louvred plinth and two glowing tiers (top at 1.45 m). */
function lantern(kit: Kit, look: Look, fr: Frame, at: Placed, z: number) {
  const { L, W } = sizeOf(at.ring);
  const t2 = rectAt(fr, at.cx, at.cy, L - 1.2, W - 1.2);
  const t3 = rectAt(fr, at.cx, at.cy, L - 2.6, W - 2.6);
  walls(kit.buf(look.facade('parking')), at.ring, z, z + 0.7, 0, 0.18);
  kit.buf(look.crownFrame).cap(at.ring, [[...t2].reverse()], z + 0.7);
  const glow = kit.buf(look.crownGlow);
  glow.sides(t2, z + 0.7, z + 1.1);
  glow.cap(t2, [[...t3].reverse()], z + 1.1);
  glow.box(t3, z + 1.1, z + PLANT_H);
}

interface RoofPlan {
  kit: Kit;
  look: Look;
  spec: Spec;
  /** The roof amenity goes on the top floor's roofs; lower roofs get a roof garden. */
  amenity: boolean;
  salt: string;
}

/**
 * A custom roof island: parapet (crowned: in the crown colour), crown, core / Thai pavilion / lantern, then the
 * roof amenity (or a roof garden), and the roof finish around whatever lies flat on it.
 */
function customRoof(c: RoofPlan, mine: PathsD, floorPs: PathsD, z: number, crowned: boolean) {
  const { kit, look, spec } = c;
  const isles = polygons(mine);
  if (!isles.length) return;
  const edge = kit.buf(crowned ? look.crownFrame : look.slab);
  for (const p of isles) parapets(edge, p.outer, floorPs, z, PARAPET_H, PARAPET_T);
  if (crowned) for (const p of isles) customCrown(kit, look, spec.crown.style, p.outer, floorPs, z);
  const claims: PathsD = [];
  const trellis = crowned && spec.crown.style === 'timber-trellis';
  let allowed = inset(mine, trellis ? 1.6 : PARAPET_T + 0.8);
  const largest = [...isles].sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)))[0];
  const fr = frameOf(largest.outer);
  const take = (r: XY[], gap: number) => {
    allowed = minus(allowed, grow(r, gap));
  };
  const amenity = c.amenity ? spec.roof.amenity : null;
  // a jogging loop runs round the roof edge, inside the crown: everything else goes inside it
  if (amenity === 'jogging-loop') {
    const o = trellis ? 1.6 : PARAPET_T + 0.35;
    const inner = inset(mine, o + 1.8);
    if (inner.length && pathsArea(inner) > 30) {
      const track = minus(inset(mine, o), inner);
      const lane = minus(inset(mine, o + 0.86), inset(mine, o + 0.94));
      caps(kit.buf(LAND.track()), minus(track, lane), z);
      caps(kit.buf(LAND.lane()), lane, z);
      claims.push(...track);
      allowed = inset(inner, 0.5);
    }
  }
  const centre = (x: number, y: number) => Math.hypot(x, y);
  // core: plant overrun, or the crown's pavilion / lantern standing over it
  if (crowned && allowed.length) {
    if (spec.crown.style === 'thai-pavilion') {
      const pv = placeShrinking(allowed, fr, 12, 7, 5, 4, centre);
      if (pv) {
        thaiPavilion(kit, look, fr, pv, z);
        take(pv.ring, 1.0);
      }
    } else if (spec.crown.style === 'stepped-lantern') {
      const ln = placeShrinking(allowed, fr, 9, 7, 4.2, 4.2, centre);
      if (ln) {
        lantern(kit, look, fr, ln, z);
        take(ln.ring, 1.0);
      }
    } else {
      const core = placeShrinking(allowed, fr, 8, 6, 3, 3, centre);
      if (core) {
        walls(kit.buf(look.facade('parking')), core.ring, z, z + PLANT_H, 0, 0.25);
        kit.buf(look.slab).cap(core.ring, [], z + PLANT_H);
        take(core.ring, 1.0);
      }
    }
  }
  const pavilion = spec.roof.pavilion;
  const shadedDeck = (l: number, w: number, minL: number, minW: number) => {
    const pg = fitShrinking(allowed, fr, l, w, minL, minW, centre, true);
    if (!pg) return;
    const s = sizeOf(pg.ring);
    kit.buf(MAT.deck()).box(pg.ring, z, z + 0.16);
    shadeFrame(kit.buf(MAT.timber()), fr, pg, s.L, s.W, z);
    take(pg.ring, 0.5);
  };
  const roofGreen = spec.roof.greenery !== false;
  if (!allowed.length) {
    // nothing more fits
  } else if (!amenity) {
    if (roofGreen && spec.roof.amenity !== 'minimal') roofGarden(kit, allowed, fr, z, false, c.salt);
  } else if (amenity === 'infinity-pool') {
    const pool = fitShrinking(allowed, fr, 16, 4.2, 6, 2.8, (x, y) => -Math.abs(y) * 2 + Math.abs(x) * 0.3);
    if (pool) {
      const { L, W } = sizeOf(pool.ring);
      const side = pool.cy > 0 ? 1 : -1;
      const inner = rectAt(fr, pool.cx, pool.cy, L - 0.5, W - 0.5);
      // the infinity edge: a glowing lip just over the water on the side facing out
      const lip: PathsD = [toPath(rectAt(fr, pool.cx, pool.cy + side * (W / 2 - 0.125), L - 0.5, 0.25))];
      slabOf(kit.buf(MAT.coping()), minus(minus([toPath(pool.ring)], [toPath(inner)]), lip), z, z + 0.5);
      slabOf(kit.buf(look.crownGlow), lip, z, z + 0.46);
      kit.buf(MAT.water()).cap(inner, [], z + 0.44);
      take(pool.ring, 0.2);
      const dy = pool.cy - side * (W / 2 + 0.2 + 1.3);
      const deck: Placed = { ring: rectAt(fr, pool.cx, dy, L, 2.6), cx: pool.cx, cy: dy };
      if (fits(deck.ring, allowed)) {
        kit.buf(MAT.deck()).box(deck.ring, z, z + 0.22);
        for (let x = -L / 2 + 0.9; x <= L / 2 - 0.9; x += 1.5) kit.buf(MAT.cushion()).box(rectAt(fr, pool.cx + x, dy, 0.75, 1.9), z + 0.22, z + 0.52);
        if (pavilion) shadeFrame(kit.buf(MAT.timber()), fr, deck, L, 2.6, z);
        take(deck.ring, 0.6);
      }
    }
  } else if (amenity === 'rooftop-bar') {
    // the bar deck along a long edge, else across a free end (turned: the counter then spans the roof's width)
    const deck = fitShrinking(allowed, fr, 14, 7, 7, 4.5, (x, y) => Math.hypot(x, y) * 0.5 - Math.abs(y), true);
    if (deck) {
      const { L, W } = sizeOf(deck.ring);
      const zt = z + 0.18;
      kit.buf(MAT.deck()).box(deck.ring, z, zt);
      const bl = Math.min(6, L - 2);
      const by = deck.cy + W / 2 - 1.4;
      kit.buf(MAT.timber()).box(rectAt(fr, deck.cx, by, bl, 0.7), zt, z + 1.08);
      kit.buf(look.crownGlow).box(rectAt(fr, deck.cx, by - 0.38, bl - 0.2, 0.04), z + 0.3, z + 0.95);
      for (let x = -bl / 2 + 0.5; x <= bl / 2 - 0.5; x += 0.9) kit.buf(MAT.bronze()).box(rectAt(fr, deck.cx + x, by - 0.95, 0.34, 0.34), zt, z + 0.82);
      // lounge seats in rows from the far edge up to the bar stools (one row on a 7 m deck, more on a turned one)
      if (W >= 6)
        for (let y = -W / 2 + 1.0; y <= W / 2 - 4.0; y += 2.6)
          for (let x = -L / 2 + 1.2; x <= L / 2 - 1.2; x += 2.4) kit.buf(MAT.cushion()).box(rectAt(fr, deck.cx + x, deck.cy + y, 1.6, 0.8), zt, z + 0.6);
      if (pavilion) shadeFrame(kit.buf(MAT.timber()), fr, { ring: rectAt(fr, deck.cx, by - 0.25, bl + 0.6, 2.6), cx: deck.cx, cy: by - 0.25 }, bl + 0.6, 2.6, z);
      take(deck.ring, 0.6);
    }
  } else if (amenity === 'sky-forest') {
    // a planted roof: beds of compact trees (≤ 1.45 m) and shrubs between paved walks, a shaded deck in it
    if (pavilion) shadedDeck(7, 4, 4, 3);
    const free = inset(allowed, 0.3);
    if (pathsArea(free) >= 30) {
      const b = uvBoundsFrame(free, fr);
      const walks: PathsD = [];
      for (let x = b.x0 + 7; x < b.x1 - 3; x += 7) walks.push(toPath(rectAt(fr, x, (b.y0 + b.y1) / 2, 1.6, b.y1 - b.y0 + 2)));
      for (let y = b.y0 + 6; y < b.y1 - 3; y += 6) walks.push(toPath(rectAt(fr, (b.x0 + b.x1) / 2, y, b.x1 - b.x0 + 2, 1.6)));
      const beds = opened(walks.length ? minus(free, walks) : free, 0.6);
      if (beds.length) {
        caps(kit.buf(MAT.green()), beds, z);
        caps(kit.buf(MAT.paving()), minus(free, beds), z, 8);
        claims.push(...free);
        themedTrees(kit, inset(beds, 0.6), z, 2.6, 160, `${c.salt}:forest`, { palms: 0, sMin: 0.22, sMax: 0.25, hMin: 0.9, hMax: 1.0, ceil: z + PLANT_H });
        themedShrubs(kit, minus(beds, inset(beds, 0.6)), z, 1.6, 220, `${c.salt}:forest-edge`, 0.3, undefined, true);
      }
    }
  } else if (amenity === 'solar-chillers') {
    officeRoof(kit, allowed, fr, z, centre);
  } else if (amenity === 'pickleball-court') {
    for (const k of [1, 0.85, 0.7]) {
      const at = placeIn(allowed, fr, 15.4 * k, 8.1 * k, centre);
      if (!at) continue;
      const a: Area = { kind: 'deck', region: [toPath(at.ring)], z, free: [], claims: [], busy: [], fr, salt: c.salt, ceil: z + PLANT_H };
      pickleball(kit, a, at, k);
      claims.push(...a.claims);
      take(at.ring, 0.5);
      break;
    }
    if (pavilion) shadedDeck(6, 3, 3, 2);
  } else if (pavilion) {
    // jogging loop or minimal: a shaded deck in the middle
    shadedDeck(6, 3, 3, 2);
  }
  // what the pool, bar, court or track leave free: planted beds between paved walks (unless greenery disabled)
  if (
    roofGreen &&
    allowed.length &&
    (amenity === 'infinity-pool' || amenity === 'rooftop-bar' || amenity === 'jogging-loop' || amenity === 'pickleball-court')
  )
    roofGarden(kit, allowed, fr, z, spec.facade.cladding === 'terracotta-breeze', c.salt);
  caps(kit.buf(MAT.roof()), claims.length ? minus(mine, claims) : mine, z);
}

/** Bounds of a polygon set in a frame. */
function uvBoundsFrame(ps: PathsD, fr: Frame) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of ps)
    for (const q of p) {
      const [x, y] = toFrame(fr, [q.x, q.y]);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  return { x0, x1, y0, y1 };
}

/** Shop awnings sloping out from the shop glazing, between the arcade piers (same spacing as `fins`), in the spec's colour. */
function slopedAwnings(buf: Buf, ring: XY[], street: readonly XY[], z: number, every: number, finW: number, recess: number) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 4) continue;
    const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const n: XY = [t[1], -t[0]];
    if (!facesStreet(n, street)) continue;
    const k = Math.max(1, Math.round(L / every));
    const piers = L >= Math.max(4, 1.4 * every) ? [0.4, ...Array.from({ length: k - 1 }, (_, j) => ((j + 1) * L) / k), L - 0.4] : [0, L];
    for (let j = 0; j + 1 < piers.length; j++) {
      const s0 = Math.max(piers[j] + finW / 2 + 0.12, recess + 0.1);
      const s1 = Math.min(piers[j + 1] - finW / 2 - 0.12, L - recess - 0.1);
      if (s1 - s0 < 1.2) continue;
      const at = (s: number, d: number): XY => [a[0] + t[0] * s - n[0] * d, a[1] + t[1] * s - n[1] * d];
      const din = recess - 0.1;
      const dout = 0.1;
      // the canvas slope: high at the glazing, low at the slab edge, and its front valance
      buf.quad(P3(at(s0, dout), z), P3(at(s1, dout), z), P3(at(s1, din), z + 0.55), P3(at(s0, din), z + 0.55));
      buf.quad(P3(at(s0, dout), z - 0.22), P3(at(s1, dout), z - 0.22), P3(at(s1, dout), z), P3(at(s0, dout), z));
    }
  }
}

/** Planter troughs with shrubs and bougainvillea along the outer edges of a floor, behind its balustrade. */
function greenTroughs(kit: Kit, rings: XY[][], floorPs: PathsD, z: number, d0: number, d1: number, spacing: number, salt: string) {
  const box = kit.buf(MAT.terracotta());
  const soil = kit.buf(MAT.green());
  for (const r of rings) {
    for (const p of polygons(edgeBand(r, floorPs, d0, d1))) {
      box.sides(p.outer, z, z + 0.45);
      for (const h of p.holes) box.sides(h, z, z + 0.45);
      soil.cap(p.outer, p.holes, z + 0.42);
    }
    const mid = (d0 + d1) / 2;
    for (const [a, b, n] of outerEdges(r, floorPs, 1.5)) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
      const rr = rng(hashStr(`${salt}:${a[0].toFixed(1)},${a[1].toFixed(1)}`));
      for (let s = 0.7; s <= L - 0.7 && kit.shrubs.length < MAX_SHRUBS; s += spacing) {
        const q: XY = [a[0] + t[0] * s - n[0] * mid, a[1] + t[1] * s - n[1] * mid];
        if (!pointInRing(q, r)) continue;
        const f = rr();
        kit.shrubs.push({ x: q[0], y: q[1], z: z + 0.42, s: Math.min(0.6, (d1 - d0) * 0.9) * (0.75 + rr() * 0.25), tint: f < 0.3 ? 5 : f < 0.4 ? 6 : Math.floor(rr() * 5) });
      }
    }
  }
}

/** Planters with shrubs along a terrace's open edges (behind the glass balustrade), at most `max` shrubs. */
function terraceEdge(kit: Kit, region: XY[], floor: PathsD, z: number, salt: string, max: number) {
  const box = kit.buf(MAT.terracotta());
  const top = kit.buf(MAT.green());
  let n = 0;
  for (const [a, b, nn] of outerEdges(region, floor, 2.2)) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const trim = 0.75;
    if (L < 2 * trim + 1) continue;
    const a2: XY = [a[0] + t[0] * trim, a[1] + t[1] * trim];
    const b2: XY = [b[0] - t[0] * trim, b[1] - t[1] * trim];
    const ring: XY[] = [
      [a2[0] - nn[0] * 0.14, a2[1] - nn[1] * 0.14],
      [b2[0] - nn[0] * 0.14, b2[1] - nn[1] * 0.14],
      [b2[0] - nn[0] * 0.64, b2[1] - nn[1] * 0.64],
      [a2[0] - nn[0] * 0.64, a2[1] - nn[1] * 0.64],
    ];
    if (!ring.every((q) => pointInRing(q, region))) continue;
    box.sides(ring, z, z + 0.5);
    top.cap(ring, [], z + 0.47);
    const r = rng(hashStr(`${salt}:${a[0].toFixed(1)},${a[1].toFixed(1)}`));
    const span = L - 2 * trim;
    const k = Math.max(1, Math.round(span / 1.1));
    for (let i = 0; i < k && n < max && kit.shrubs.length < MAX_SHRUBS; i++, n++) {
      const s = ((i + 0.5) * span) / k;
      const f = r();
      kit.shrubs.push({ x: a2[0] + t[0] * s - nn[0] * 0.39, y: a2[1] + t[1] * s - nn[1] * 0.39, z: z + 0.45, s: 0.4 + r() * 0.25, tint: f < 0.2 ? 5 : f < 0.28 ? 6 : Math.floor(r() * 5) });
    }
  }
}

// ---- the design

/**
 * Diagrid exoskeleton members on the outer walls of one floor: diagonals between points every half module along each
 * wall, mirrored floor to floor so consecutive floors close into diamonds. They stand just inside the outline (4 to
 * 30 cm in), in front of the recessed glazing and behind the slab band, so nothing crosses the legal plate.
 */
function diagrid(buf: Buf, ring: XY[], floor: PathsD, z0: number, z1: number, level: number, module: number) {
  const W = 0.32;
  const [d0, d1] = [0.04, 0.3];
  for (const [a, b, n] of outerEdges(ring, floor, 2)) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const m = 2 * Math.max(1, Math.round(L / module));
    const step = L / m;
    const at = (s: number, z: number, d: number) => {
      const c = Math.min(L - 0.06, Math.max(0.06, s));
      return [a[0] + t[0] * c - n[0] * d, a[1] + t[1] * c - n[1] * d, z];
    };
    for (let j = 0; j < m; j++) {
      const up = (j + level) % 2 === 0;
      const [s0, s1] = up ? [j * step, (j + 1) * step] : [(j + 1) * step, j * step];
      // the member's in-wall perpendicular: (−dz, ds) normalised
      const ds = s1 - s0;
      const dz = z1 - z0;
      const k = Math.hypot(ds, dz);
      const [ps, pz] = [(-dz / k) * (W / 2), (ds / k) * (W / 2)];
      const q = (d: number) => [at(s0 - ps, z0 - pz, d), at(s1 - ps, z1 - pz, d), at(s1 + ps, z1 + pz, d), at(s0 + ps, z0 + pz, d)];
      const [f0, f1, f2, f3] = q(d0);
      const [g0, g1, g2, g3] = q(d1);
      buf.quad(f0, f1, f2, f3);
      buf.quad(g0, g1, f1, f0);
      buf.quad(f3, f2, g2, g3);
    }
  }
}

/** A point of an element copy's footprint frame (x along its width, y along its depth) at height z. */
const elAt = (e: ElementInstance, x: number, y: number, z: number): number[] => [e.c[0] + e.ax[0] * x + e.ay[0] * y, e.c[1] + e.ax[1] * x + e.ay[1] * y, z];
const elXY = (e: ElementInstance, x: number, y: number): XY => [e.c[0] + e.ax[0] * x + e.ay[0] * y, e.c[1] + e.ax[1] * x + e.ay[1] * y];
/** An axis-aligned box in an element's frame (x0..x1 × y0..y1 × z0..z1), closed underneath when it floats. */
function elBox(buf: Buf, e: ElementInstance, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return;
  const r = ccw([elXY(e, x0, y0), elXY(e, x1, y0), elXY(e, x1, y1), elXY(e, x0, y1)]);
  buf.box(r, z0, z1);
  if (z0 > 0.05) buf.cap(r, [], z0);
}
/** An elliptic ring (n sides) inscribed in an element's footprint, scaled by k. */
const elEllipse = (e: ElementInstance, k: number, n = 24): XY[] =>
  ccw(Array.from({ length: n }, (_, j) => elXY(e, (k * e.w * Math.cos((2 * Math.PI * j) / n)) / 2, (k * e.d * Math.sin((2 * Math.PI * j) / n)) / 2)));

/**
 * One copy of a custom element, drawn inside its footprint rectangle between z0 and z0 + h: boxes and cylinders,
 * arches with piers and a round-headed opening, domes on a drum, spires, fin arrays, cantilevered decks with glass
 * rails, glazed sky-bridges, pergolas, glass atriums, pools, tree groves, helipads and twisted sculptures.
 */
function customElement(kit: Kit, look: Look, e: ElementInstance) {
  const { w, d, z0, h } = e;
  if (!(w > 0 && d > 0 && h > 0) || ![...e.c, ...e.ax, ...e.ay, z0, h].every(Number.isFinite)) return;
  const z1 = z0 + h;
  const hw = w / 2;
  const hd = d / 2;
  // buffers on first use, so a kind never allocates a material it does not draw with
  const mat = () => kit.buf(look.element(e.material, e.colorHex, e.opacity));
  const flat = () => kit.buf(look.element(e.material, e.colorHex, e.opacity, true));
  const glass = () => kit.buf(look.element('glass', e.material === 'glass' ? e.colorHex : '#d8cbb4', e.material === 'glass' ? e.opacity : 1));
  const frame = () => kit.buf(MAT.alu());
  switch (e.kind) {
    case 'box':
      elBox(mat(), e, -hw, hw, -hd, hd, z0, z1);
      break;
    case 'cylinder': {
      const r = elEllipse(e, 1);
      mat().sides(r, z0, z1);
      mat().cap(r, [], z1);
      if (z0 > 0.05) mat().cap(r, [], z0);
      break;
    }
    case 'dome': {
      // a drum, then an ellipsoidal cupola with a lantern finial
      const drum = Math.min(0.25 * h, 0.4 * Math.min(w, d));
      const base = elEllipse(e, 1);
      mat().sides(base, z0, z0 + drum);
      if (z0 > 0.05) mat().cap(base, [], z0);
      const lat = 8;
      const lon = 24;
      const H = h - drum;
      const pt = (i: number, j: number) => {
        const phi = (i / lat) * (Math.PI / 2);
        const th = (j / lon) * 2 * Math.PI;
        return elAt(e, hw * Math.cos(phi) * Math.cos(th), hd * Math.cos(phi) * Math.sin(th), z0 + drum + H * Math.sin(phi));
      };
      for (let i = 0; i < lat; i++)
        for (let j = 0; j < lon; j++) {
          if (i === lat - 1) mat().tri(pt(i, j), pt(i, j + 1), pt(lat, 0));
          else mat().quad(pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j));
        }
      break;
    }
    case 'spire': {
      // a plinth, then an eight-sided taper to a point
      const plinth = Math.min(0.1 * h, 1.2);
      elBox(mat(), e, -hw, hw, -hd, hd, z0, z0 + plinth);
      const ring = elEllipse(e, 0.8, 8);
      const tip = elAt(e, 0, 0, z1);
      for (let j = 0; j < ring.length; j++) {
        const p = ring[j];
        const q = ring[(j + 1) % ring.length];
        mat().tri([p[0], p[1], z0 + plinth], [q[0], q[1], z0 + plinth], tip);
      }
      break;
    }
    case 'arch': {
      // two piers and a round-headed opening, extruded through the depth
      const pier = Math.max(0.3, 0.18 * w);
      const r = Math.max(0.2, hw - pier);
      const band = Math.max(0.25, 0.12 * h);
      const rise = Math.max(0.1, Math.min(r, h - band - 0.3));
      const zs = z1 - band - rise;
      elBox(mat(), e, -hw, -hw + pier, -hd, hd, z0, zs);
      elBox(mat(), e, hw - pier, hw, -hd, hd, z0, zs);
      const N = 16;
      const inner = (k: number) => {
        const a = (k / N) * Math.PI;
        return [r * Math.cos(a), zs + rise * Math.sin(a)];
      };
      const outer = (k: number) => [hw * Math.cos((k / N) * Math.PI), z1];
      for (let k = 0; k < N; k++) {
        const [ix0, iz0] = inner(k);
        const [ix1, iz1] = inner(k + 1);
        const [ox0] = outer(k);
        const [ox1] = outer(k + 1);
        for (const y of [-hd, hd]) mat().quad(elAt(e, ix0, y, iz0), elAt(e, ix1, y, iz1), elAt(e, ox1, y, z1), elAt(e, ox0, y, z1));
        mat().quad(elAt(e, ix0, -hd, iz0), elAt(e, ix0, hd, iz0), elAt(e, ix1, hd, iz1), elAt(e, ix1, -hd, iz1));
      }
      // spandrel ends and the top
      for (const x of [-hw, hw]) mat().quad(elAt(e, x, -hd, zs), elAt(e, x, hd, zs), elAt(e, x, hd, z1), elAt(e, x, -hd, z1));
      mat().quad(elAt(e, -hw, -hd, z1), elAt(e, hw, -hd, z1), elAt(e, hw, hd, z1), elAt(e, -hw, hd, z1));
      break;
    }
    case 'fin-array': {
      const n = Math.max(3, Math.min(40, Math.round(w / 0.9)));
      const t = Math.min(0.14, (0.5 * w) / n);
      for (let j = 0; j < n; j++) {
        const x = -hw + t / 2 + ((w - t) * j) / Math.max(1, n - 1);
        elBox(mat(), e, x - t / 2, x + t / 2, -hd, hd, z0, z1);
      }
      break;
    }
    case 'cantilever-deck': {
      const slab = Math.min(0.35, h);
      elBox(mat(), e, -hw, hw, -hd, hd, z0, z0 + slab);
      flat().cap(ccw([elXY(e, -hw, -hd), elXY(e, hw, -hd), elXY(e, hw, hd), elXY(e, -hw, hd)]), [], z0 + slab + 0.01);
      const rail = Math.min(1.05, h - slab);
      if (rail > 0.2) {
        const ring = ccw([elXY(e, -hw + 0.04, -hd + 0.04), elXY(e, hw - 0.04, -hd + 0.04), elXY(e, hw - 0.04, hd - 0.04), elXY(e, -hw + 0.04, hd - 0.04)]);
        kit.buf(look.rail).sides(ring, z0 + slab, z0 + slab + rail);
      }
      break;
    }
    case 'sky-bridge': {
      const s = Math.min(0.35, h / 4);
      elBox(mat(), e, -hw, hw, -hd, hd, z0, z0 + s);
      elBox(mat(), e, -hw, hw, -hd, hd, z1 - s, z1);
      for (const y of [-hd + 0.05, hd - 0.05]) glass().quad(elAt(e, -hw, y, z0 + s), elAt(e, hw, y, z0 + s), elAt(e, hw, y, z1 - s), elAt(e, -hw, y, z1 - s));
      const m = Math.max(1, Math.round(w / 1.6));
      for (let j = 0; j <= m; j++) {
        const x = Math.max(-hw, Math.min(hw - 0.08, -hw + (w * j) / m - 0.04));
        for (const y of [-hd, hd - 0.1]) elBox(frame(), e, x, x + 0.08, y, y + 0.1, z0 + s, z1 - s);
      }
      break;
    }
    case 'pergola': {
      const post = Math.min(0.25, 0.2 * Math.min(w, d));
      const top = Math.min(0.22, 0.2 * h);
      for (const [x, y] of [
        [-hw, -hd],
        [hw - post, -hd],
        [hw - post, hd - post],
        [-hw, hd - post],
      ])
        elBox(mat(), e, x, x + post, y, y + post, z0, z1 - top);
      elBox(mat(), e, -hw, hw, -hd, -hd + post, z1 - top, z1);
      elBox(mat(), e, -hw, hw, hd - post, hd, z1 - top, z1);
      const n = Math.max(2, Math.round(w / 0.6));
      for (let j = 0; j <= n; j++) {
        const x = -hw + ((w - 0.08) * j) / n;
        elBox(mat(), e, x, x + 0.08, -hd, hd, z1 - top * 0.5, z1);
      }
      break;
    }
    case 'glass-atrium': {
      // glass walls under a glass pyramid, with a slim metal frame
      const wall = z0 + 0.72 * h;
      const ring = ccw([elXY(e, -hw, -hd), elXY(e, hw, -hd), elXY(e, hw, hd), elXY(e, -hw, hd)]);
      glass().sides(ring, z0, wall);
      const apex = elAt(e, 0, 0, z1);
      for (let j = 0; j < 4; j++) {
        const p = ring[j];
        const q = ring[(j + 1) % 4];
        glass().tri([p[0], p[1], wall], [q[0], q[1], wall], apex);
      }
      const f = 0.1;
      for (const [x, y] of [
        [-hw, -hd],
        [hw - f, -hd],
        [hw - f, hd - f],
        [-hw, hd - f],
      ])
        elBox(frame(), e, x, x + f, y, y + f, z0, wall);
      elBox(frame(), e, -hw, hw, -hd, -hd + f, wall - f, wall);
      elBox(frame(), e, -hw, hw, hd - f, hd, wall - f, wall);
      elBox(frame(), e, -hw, -hw + f, -hd, hd, wall - f, wall);
      elBox(frame(), e, hw - f, hw, -hd, hd, wall - f, wall);
      break;
    }
    case 'water-pool': {
      const rim = Math.min(0.45, h);
      const c = Math.min(0.4, 0.2 * Math.min(w, d));
      const outer: PathsD = [toPath(ccw([elXY(e, -hw, -hd), elXY(e, hw, -hd), elXY(e, hw, hd), elXY(e, -hw, hd)]))];
      const inner: PathsD = [toPath(ccw([elXY(e, -hw + c, -hd + c), elXY(e, hw - c, -hd + c), elXY(e, hw - c, hd - c), elXY(e, -hw + c, hd - c)]))];
      slabOf(kit.buf(MAT.coping()), minus(outer, inner), z0, z0 + rim);
      caps(kit.buf(look.element('water', e.colorHex, Math.min(e.opacity, 0.92), true)), inner, z0 + Math.max(0.03, rim - 0.08));
      break;
    }
    case 'tree-grove': {
      // trees on a jittered grid inside the footprint (canopies kept in), all under the element's height
      const rnd = rng(hashStr(`grove:${e.id}:${e.copy}`));
      const s = Math.max(0.3, Math.min(1.2, h / 6.2));
      const R = 2.2 * s;
      const sp = Math.max(2.4, 3.6 * s);
      const nx = Math.max(1, Math.floor((w - 2 * R) / sp) + 1);
      const ny = Math.max(1, Math.floor((d - 2 * R) / sp) + 1);
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < ny; j++) {
          if (kit.trees.length >= MAX_TREES) break;
          const x = nx === 1 ? 0 : -hw + R + ((w - 2 * R) * i) / (nx - 1);
          const y = ny === 1 ? 0 : -hd + R + ((d - 2 * R) * j) / (ny - 1);
          const [px, py] = elXY(e, x, y);
          const t = underCeil(
            { x: px, y: py, z: z0, s, h: 0.9 + rnd() * 0.15, w: Math.min(1.1, 1.4 / s), tint: Math.floor(rnd() * 15), palm: rnd() < 0.3, planter: 0, color: new THREE.Color(hexNum(e.colorHex, 0x3f7d3c)) },
            z1,
          );
          if (t) kit.trees.push(t);
        }
      if (z0 > 0.05) caps(kit.buf(MAT.green()), [toPath(ccw([elXY(e, -hw, -hd), elXY(e, hw, -hd), elXY(e, hw, hd), elXY(e, -hw, hd)]))], z0 + 0.02);
      break;
    }
    case 'helipad': {
      const side = Math.min(w, d);
      const pad = Math.min(0.3, h);
      elBox(kit.buf(look.element('concrete', '#5b616b', 1)), e, -side / 2, side / 2, -side / 2, side / 2, z0, z0 + pad);
      kit.buf(MAT.helipad()).cap(ccw([elXY(e, -side / 2, -side / 2), elXY(e, side / 2, -side / 2), elXY(e, side / 2, side / 2), elXY(e, -side / 2, side / 2)]), [], z0 + pad + 0.01, side, e.c, e.ax);
      break;
    }
    case 'sculpture': {
      // stacked, twisting, tapering blocks: each square fits the footprint at any rotation
      const n = 7;
      const S = Math.min(w, d) / Math.SQRT2;
      for (let j = 0; j < n; j++) {
        const k = 1 - (0.55 * j) / (n - 1);
        const a = (j * 13 * Math.PI) / 180;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const half = (S * k) / 2;
        const ring = ccw(
          [
            [-half, -half],
            [half, -half],
            [half, half],
            [-half, half],
          ].map(([x, y]) => elXY(e, x * c - y * sn, x * sn + y * c)),
        );
        const za = z0 + (h * j) / n;
        mat().box(ring, za, za + h / n);
      }
      break;
    }
  }
}

function customDesignObject(d: Design, spec: Spec, plot?: XY[]): THREE.Group {
  const group = new THREE.Group();
  const floors = [...d.floors].sort((a, b) => a.level - b.level);
  const kit = new Kit();
  const look = new Look(spec);
  const F = spec.facade;
  const street = d.street ?? [];
  const bal = BALCONY[F.balcony] ?? BALCONY.deep;
  const band = CLAD_BAND[F.cladding] ?? 0.3;
  const finLook = FIN_LOOK[F.finFinish] ?? FIN_LOOK.slab;
  const finOf = (l: Look): THREE.Material => (finLook.color == null ? l.slab : look.std('fin', finLook.color, finLook.rough, { metalness: finLook.metal }));
  const finMat = finOf(look);
  const X = look.x;
  // sculpted tiers and the podium may carry their own colourway
  const tierOf = sculptTierIndices(floors, spec);
  const tiers = sculptOf(spec).tiers;
  const lookOf = (f: Floor, fi: number): Look => {
    if (f.level === 1 || f.part === 'podium' || f.use === 'parking' || f.parkingArea > 0.5 * f.area) return look.tinted(X.podiumHex);
    const t = tierOf[fi];
    return t >= 0 ? look.tinted(tiers[t]?.facadeHex) : look;
  };
  const greenEvery = F.greenWallEvery >= 2 ? F.greenWallEvery : 0;
  const ringsOf = (f: Floor) => f.rings.filter((r) => r.length >= 3).map(ccw);
  const memo = new Map<string, XY[][]>();
  const insetRings = (key: string, ps: PathsD, dist: number, fallback: XY[][]) => {
    let r = memo.get(key);
    if (!r) {
      r = inset(ps, dist)
        .map(fromPath)
        .filter((q) => Math.abs(signedArea(q)) > 0.5)
        .map(ccw);
      memo.set(key, r);
    }
    return r.length ? r : fallback;
  };
  const areas: Area[] = [];
  /** Clear height over a deck on floor `fi`: up to the first floor above the next one that covers part of it. */
  const clearAbove = (ps: PathsD, fi: number) => {
    for (let j = fi + 2; j < floors.length; j++) if (pathsArea(meet(ps, toPaths(ringsOf(floors[j])))) > 1) return floors[j].z0 - floors[fi].z1;
    return Infinity;
  };
  /** Tree tops on a deck stay under its soffit, and under the roof envelope (1.45 m over the top roof deck). */
  const roofCeil = Math.max(...floors.map((f) => f.z1)) + PLANT_H;
  const ceilOver = (ps: PathsD, fi: number) => Math.min(roofCeil, floors[fi].z1 + clearAbove(ps, fi) - 0.25);

  // green floors first, so the trough shrubs spread the shrub budget over all of them
  const green = new Set<number>();
  let mainCount = 0;
  let greenLen = 0;
  floors.forEach((f, fi) => {
    if (f.level === 1 || f.use !== 'main' || f.parkingArea > 0.5 * f.area) return;
    if (greenEvery && mainCount % greenEvery === greenEvery - 1) {
      green.add(fi);
      for (const r of f.rings) for (let i = 0; i < r.length; i++) greenLen += Math.hypot(r[(i + 1) % r.length][0] - r[i][0], r[(i + 1) % r.length][1] - r[i][1]);
    }
    mainCount++;
  });
  const shrubSpacing = Math.max(1.0, greenLen / 650);

  // fins run through every stretch of identical floors of one articulation
  let run: { key: string; rings: XY[][]; z0: number; z1: number; every: number; w: number; depth: number; setback: number; mat: THREE.Material } | null = null;
  const endRun = () => {
    if (!run) return;
    for (const r of run.rings) fins(kit.buf(run.mat), r, run.z0, run.z1, run.every, run.w, run.depth, run.setback);
    run = null;
  };
  const champagne = look.std('champagne', 0xb89a6a, 0.35, { metalness: 0.7 });
  let groundRecess = 0.6;

  floors.forEach((f: Floor, fi) => {
    const raw = f.rings.filter((r) => r.length >= 3);
    if (!raw.length) return;
    const bridgeSet = new Set(bridgeRingIndices(f).map((i) => f.rings[i]));
    const isBridge = raw.map((r) => bridgeSet.has(r));
    const rings = raw.map(ccw);
    const towerRings = rings.filter((_, i) => !isBridge[i]);
    const key = ringKey(rings);
    const tKey = ringKey(towerRings);
    const floorPs = toPaths(rings);
    const towerPs = toPaths(towerRings);
    const prev = fi > 0 ? floors[fi - 1] : undefined;
    const next = floors[fi + 1];

    // ---- articulation of this floor
    const L = lookOf(f, fi);
    const ground = f.level === 1;
    const parking = !ground && (f.use === 'parking' || f.parkingArea > 0.5 * f.area);
    const shops = ground && f.retailArea > 0.5 && street.length > 0;
    const isGreen = green.has(fi);
    let fac: 'main' | 'lobby' | 'parking' = 'main';
    let recess = bal.recess;
    let every = F.finSpacing;
    let finW = finLook.w;
    let finM: THREE.Material = finOf(L);
    let finSetback = bal.finSetback;
    let bandH = band;
    if (ground) {
      fac = 'lobby';
      const sl = F.streetLevel;
      recess = shops || sl === 'colonnade' ? 1.2 : sl === 'glass-lobby' ? 0.5 : 0.6;
      groundRecess = recess;
      finSetback = 0.02;
      bandH = 0.42;
      if (sl === 'colonnade') [every, finW, finM] = [4.5, 0.6, L.stone];
      else if (sl === 'glass-lobby') [every, finW, finM] = [3, 0.08, MAT.alu()];
      else if (sl === 'porte-cochere') [every, finW, finM] = [6, 0.3, champagne];
      else [every, finW, finM] = [6, 0.45, L.slab];
    } else if (parking) {
      fac = 'parking';
      [recess, every, finW, finM, finSetback, bandH] = [0.3, 6, 0.2, L.slab, 0.02, 0.32];
    } else if (isGreen) recess = Math.max(recess, 0.9);
    // the facade pattern's structure: dense louvres, a deep spandrel ribbon (fins, diagrid: drawn below)
    if (!ground && !parking) {
      if (X.pattern === 'vertical-louvres') [every, finW] = [1.2, 0.07];
      else if (X.pattern === 'ribbon') bandH = Math.max(bandH, 0.8);
    }
    const balcony = !ground && !parking;
    const glassRail = balcony && bal.glass && (F.balcony !== 'staggered' || f.level % 2 === 0);
    const staggerPanel = balcony && F.balcony === 'staggered' && f.level % 2 === 1;
    const storeys = fac === 'lobby' ? 1 : STOREYS;
    const k = (f.level - 1) % storeys;
    const zt = f.z1 - bandH;

    // ---- glazing behind the slab edge (towers and blocks; the bridge has its own)
    if (towerRings.length) {
      const glazing = insetRings(`${tKey}#${recess}`, towerPs, recess, towerRings);
      if (shops) {
        const shopBuf = kit.buf(facadeMaterial('retail'));
        const lobbyBuf = kit.buf(L.facade('lobby'));
        for (const g of glazing) wallsByStreet(shopBuf, lobbyBuf, g, f.z0, zt, street);
        if (F.streetLevel === 'shopfront-awnings') for (const r of towerRings) slopedAwnings(kit.buf(look.awning), r, street, Math.min(3.1, 0.7 * zt), every, finW, recess);
      } else {
        const fb = kit.buf(L.facade(fac));
        for (const g of glazing) walls(fb, g, f.z0, zt, k / storeys, (k + 1) / storeys);
      }
    }

    // ---- slab bands, caps and soffits
    const nextRings = next ? ringsOf(next) : [];
    const same = !!next && ringKey(nextRings) === key;
    const nextPs = toPaths(nextRings);
    const isRoof = rings.map((r) => !next || (!same && pathsArea(meet([toPath(r)], nextPs)) < 1));
    const crowned = (ri: number) => isRoof[ri] && !isBridge[ri] && f.part !== 'podium';
    const slab = kit.buf(L.slab);
    const edgeBuf = kit.buf(L.slabEdge);
    rings.forEach((r, ri) => {
      if (!isBridge[ri]) (crowned(ri) ? kit.buf(look.crownFrame) : edgeBuf).sides(r, zt, f.z1);
    });
    const exposed = same ? [] : opened(next ? minus(floorPs, nextPs) : floorPs, 0.6);
    const hasExposed = exposed.length > 0 && pathsArea(exposed) >= 2;
    // the slab cap only where no roof / deck finish replaces it (no coplanar faces)
    caps(slab, hasExposed ? minus(floorPs, exposed) : floorPs, f.z1);
    // soffit under whatever overhangs the floor below (sky garden, sculpted steps, the sky-bridge)
    if (prev) {
      const over = minus(floorPs, toPaths(ringsOf(prev)));
      if (over.length && pathsArea(over) >= 0.5) caps(slab, over, f.z0);
    }

    // ---- the sky-bridge: glazed sides along the gap, slab bands and mullions (its ends meet the towers)
    rings.forEach((r, ri) => {
      if (!isBridge[ri]) return;
      const glass = kit.buf(look.bridgeGlass);
      const mull = kit.buf(MAT.alu());
      for (const [a, b, n] of outerEdges(r, floorPs, 0.5)) {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const t: XY = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        const g = (q: XY): XY => [q[0] - n[0] * 0.12, q[1] - n[1] * 0.12];
        glass.quad(P3(g(a), f.z0), P3(g(b), f.z0), P3(g(b), zt), P3(g(a), zt));
        slab.quad(P3(a, zt), P3(b, zt), P3(b, f.z1), P3(a, f.z1));
        const m = Math.max(1, Math.round(L / 1.6));
        for (let j = 1; j < m; j++) {
          const s = (j * L) / m;
          const c: XY = [a[0] + t[0] * s, a[1] + t[1] * s];
          edgeBox(mull, [c[0] - t[0] * 0.04, c[1] - t[1] * 0.04], [c[0] + t[0] * 0.04, c[1] + t[1] * 0.04], n, 0.0, 0.1, f.z0, zt);
        }
      }
    });

    // ---- balustrades, louvres, rails and green troughs (towers and blocks only)
    if (towerRings.length && balcony) {
      if (glassRail) for (const r of insetRings(`${tKey}#bal`, towerPs, 0.04, towerRings)) kit.buf(look.rail).sides(r, f.z0 + 0.05, f.z0 + 1.05);
      if (staggerPanel) for (const r of towerRings) slabOf(kit.buf(L.accent), edgeBand(r, floorPs, 0.03, 0.09), f.z0 + 0.05, f.z0 + 1.05);
      if (F.balcony === 'juliet') for (const r of insetRings(`${tKey}#jul${recess}`, towerPs, recess - 0.07, towerRings)) kit.buf(MAT.rail()).sides(r, f.z0 + 0.96, f.z0 + 1.02);
      if (F.balcony === 'brise-soleil')
        for (const r of towerRings) {
          const louvre = edgeBand(r, floorPs, 0.14, recess - 0.06);
          for (let j = 0; j < 3; j++) slabOf(kit.buf(finMat), louvre, zt - 0.2 - j * 0.24, zt - 0.15 - j * 0.24);
        }
      if (X.pattern === 'horizontal-fins')
        for (const r of towerRings) {
          const blade = edgeBand(r, floorPs, 0.04, Math.max(0.2, Math.min(0.65, recess - 0.06)));
          for (const k of [0.36, 0.68]) {
            const z = f.z0 + k * (zt - f.z0);
            slabOf(kit.buf(L.accent), blade, z, z + 0.07);
          }
        }
      if (X.pattern === 'diagrid') for (const r of towerRings) diagrid(kit.buf(L.accent), r, floorPs, f.z0, f.z1, f.level, Math.max(4, 2 * F.finSpacing));
      if (isGreen) {
        const d0 = finSetback + 0.12;
        const d1 = Math.min(d0 + 0.55, recess - 0.1);
        if (d1 - d0 >= 0.25) greenTroughs(kit, towerRings, floorPs, f.z0, d0, d1, shrubSpacing, `green:${f.level}`);
      }
    }

    // ---- fins through runs of identical floors
    const runKey = `${tKey}#${recess}#${fac}#${finW}#${every}#${finM.uuid}`;
    if (run && run.key === runKey) run.z1 = zt;
    else {
      endRun();
      if (towerRings.length) run = { key: runKey, rings: towerRings, z0: f.z0, z1: zt, every, w: finW, depth: recess, setback: finSetback, mat: finM };
    }

    // ---- exposed roofs and decks
    if (!hasExposed) return;
    const podiumTop = f.part === 'podium' && next?.part === 'tower';
    rings.forEach((r, ri) => {
      const mine = rings.length > 1 ? meet(exposed, [toPath(r)]) : exposed;
      if (!mine.length) return;
      if (pathsArea(mine) < 2) {
        caps(slab, mine, f.z1);
        return;
      }
      const salt = `custom:${f.level}:${ri}`;
      if (isBridge[ri]) {
        // the bridge roof: timber deck, a glowing accent edge and a glass rail
        const glowBand = edgeBand(r, floorPs, 0.1, 0.22);
        caps(kit.buf(MAT.deck()), minus(mine, glowBand), f.z1);
        slabOf(kit.buf(look.crownGlow), glowBand, f.z1, f.z1 + 0.12);
        parapets(kit.buf(look.rail), r, floorPs, f.z1, 1.05, 0.04);
        return;
      }
      if (isRoof[ri]) {
        customRoof({ kit, look, spec, amenity: !next, salt }, mine, floorPs, f.z1, crowned(ri));
        return;
      }
      const decks = polygons(mine).sort((a, b) => Math.abs(signedArea(b.outer)) - Math.abs(signedArea(a.outer)));
      for (const p of decks) {
        const ps: PathsD = [toPath(p.outer), ...p.holes.map(toPath)];
        if (next?.skyGarden) {
          // mid-tower sky garden: turf, planters, compact trees and warm lights under the floor above
          caps(kit.buf(MAT.green()), ps, f.z1);
          parapets(kit.buf(look.rail), p.outer, floorPs, f.z1, 1.05, 0.04);
          terraceEdge(kit, p.outer, floorPs, f.z1, salt, 60);
          themedTrees(kit, inset(ps, 1.7), f.z1, 4.2, 24, `${salt}:sky`, { palms: 0, sMin: 0.42, sMax: 0.48, hMin: 0.85, hMax: 0.95, ceil: ceilOver(ps, fi) });
          bollards(kit, look, inset(ps, 0.9), f.z1, 3.5, 40, []);
          continue;
        }
        // a courtyard or a wide setback terrace open to the sky (≥ 8 m across, room for a gazebo or a hoop)
        const court = !podiumTop && pathsArea(ps) >= 150 && inset(ps, 4).length > 0 && clearAbove(ps, fi) > 4.5;
        if (podiumTop || court) {
          // podium sky-park, courtyard or sky terrace: landscaped with the open-area theme once the ground is known
          parapets(podiumTop ? slab : kit.buf(look.rail), p.outer, floorPs, f.z1, PARAPET_H, podiumTop ? PARAPET_T : 0.04);
          const ar = areaOf('deck', ps, f.z1, 2, salt, ceilOver(ps, fi));
          if (ar) areas.push(ar);
          continue;
        }
        // terraces (crown steps, sculpted steps, ziggurat tiers): planted at the balustrade unless roof greenery is off
        const planted = spec.massing.style === 'terraced-ziggurat' && spec.roof.greenery !== false;
        caps(kit.buf(planted ? MAT.green() : MAT.terrace()), ps, f.z1);
        parapets(kit.buf(look.rail), p.outer, floorPs, f.z1, 1.05, 0.04);
        if (spec.roof.greenery !== false) terraceEdge(kit, p.outer, floorPs, f.z1, salt, planted ? 80 : 30);
        if (planted) themedTrees(kit, inset(ps, 1.1), f.z1, 5, 30, `${salt}:tier`, { palms: 0.2, sMin: 0.35, sMax: 0.45, hMin: 0.85, hMax: 1.0, ceil: ceilOver(ps, fi) });
      }
    });
  });
  endRun();

  // ---- freeform architectural elements (already fitted to the plot, the footprint and the height limits)
  for (const e of customElementInstances(d)) customElement(kit, look, e);

  // ---- street level: the porte-cochère's double-height portal
  if (F.streetLevel === 'porte-cochere')
    arrivalPortal(kit, floors, { frame: champagne, glow: look.light, recess: groundRecess, band: 0.42, glowInset: groundRecess - 0.1, canopyGlow: look.light });

  // ---- the site: fire road, planted ground, and the landscape over it and the decks
  const site = siteRing(d, plot);
  const plotPs: PathsD | null = site ? [toPath(ccw(site))] : null;
  const g0 = floors.find((f) => f.level === 1) ?? floors[0];
  const { road, planted } = d.site || site ? siteAreas(d, site, g0 ? ringsOf(g0) : []) : { road: [] as PathsD, planted: [] as PathsD };
  fireRoadMesh(group, road);
  const groundArea = planted.length ? areaOf('ground', planted, 0.12, 1.2, 'site') : null;
  if (groundArea) areas.push(groundArea);
  const O = spec.openArea;
  const awayFromBuilding = (a: Area) => (x: number, y: number) => (a.kind === 'deck' ? Math.hypot(x, y) : -Math.hypot(x, y));
  // sports first: courts need the biggest clear rectangles
  if (O.sportsFeature === 'pickleball-court') {
    const hit = placeFeature(areas, ['ground', 'deck'], 15.4, 8.1, [1, 0.85, 0.7, 0.6], awayFromBuilding);
    if (hit) pickleball(kit, hit.area, hit.at, hit.k);
  } else if (O.sportsFeature === 'half-basketball') {
    const hit = placeFeature(areas, ['ground', 'deck'], 15.5, 12, [1, 0.85, 0.72, 0.6], awayFromBuilding);
    if (hit) halfCourt(kit, hit.area, hit.at, hit.k);
  } else if (O.sportsFeature === 'jogging-loop') {
    if (!(groundArea && joggingLoop(kit, groundArea, plotPs))) for (const a of areas.filter((x) => x.kind === 'deck')) if (joggingLoop(kit, a, null)) break;
  } else if (O.sportsFeature === 'amphitheatre-lawn') {
    const hit = placeFeature(areas, ['ground', 'deck'], 16, 9, [1, 0.8, 0.65], awayFromBuilding);
    if (hit) amphitheatre(kit, hit.area, hit.at, hit.k);
  }
  // water
  if (O.waterFeature === 'resort-pool') {
    const hit = placeFeature(areas, ['deck', 'ground'], 22, 9, [1, 0.75, 0.55, 0.42]);
    if (hit) resortPool(kit, hit.area, hit.at, false);
  } else if (O.waterFeature === 'lap-pool') {
    const hit = placeFeature(areas, ['deck', 'ground'], 22, 3.4, [1, 0.8, 0.6, 0.48]);
    if (hit) resortPool(kit, hit.area, hit.at, true);
  } else if (O.waterFeature === 'koi-pond') {
    const hit = placeFeature(areas, ['ground', 'deck'], 12, 7, [1, 0.8, 0.62, 0.5]);
    if (hit) koiPond(kit, hit.area, hit.at);
  } else if (O.waterFeature === 'fountain-plaza') {
    const hit = placeFeature(areas, ['ground', 'deck'], 13, 13, [1, 0.8, 0.62, 0.5]);
    if (hit) fountainPlaza(kit, hit.area, hit.at);
  }
  // a café terrace is social rather than sport: it takes what the water leaves
  if (O.sportsFeature === 'cafe-terrace') {
    const hit = placeFeature(areas, ['deck', 'ground'], 11, 7.5, [1, 0.8, 0.65]);
    if (hit) cafeTerrace(kit, look, hit.area, hit.at);
  }
  // the theme's own patch
  if (O.landscape === 'zen-courtyard') {
    const hit = placeFeature(areas, ['ground', 'deck'], 12, 8, [1, 0.75, 0.55]);
    if (hit) zenGarden(kit, hit.area, hit.at);
  } else if (O.landscape === 'mediterranean') {
    const hit = placeFeature(areas, ['ground', 'deck'], 12, 8, [1, 0.75, 0.6]);
    if (hit) sandstoneTerrace(kit, hit.area, hit.at);
  } else if (O.landscape === 'urban-plaza') {
    const hit = placeFeature(areas, ['ground', 'deck'], 16, 12, [1, 0.75, 0.55]);
    if (hit) slatePlaza(kit, hit.area, hit.at);
  }
  if (O.pavilions)
    for (let i = 0; i < 2; i++) {
      const hit = placeFeature(areas, i === 0 ? ['ground', 'deck'] : ['deck', 'ground'], 4.4, 4.4, [1, 0.85]);
      if (!hit) break;
      gazebo(kit, look, hit.area, hit.at);
    }

  // surfaces, planting and lights
  const th = themeTrees(O.landscape);
  for (const a of areas) {
    const claims = a.claims.length ? unionD(a.claims, FillRule.NonZero, PREC) : [];
    const busy = a.busy.length ? unionD(a.busy, FillRule.NonZero, PREC) : [];
    if (a.kind === 'ground') {
      lawnMesh(group, minus(a.region, claims), a.z);
      // canopies (radius ≤ 2.4 m) stay clear of facades: trunks ≥ 2.6 m in from the building / fire road edge
      themedTrees(kit, minus(inset(a.region, 2.6), busy), a.z, th.spacing, 260, 'site', { ...th.tree, ceil: a.ceil });
      themedShrubs(kit, minus(minus(inset(a.region, 0.6), inset(a.region, 1.4)), busy), a.z + 0.02, 2.6, 380, 'site:edge', th.flowering, th.shrubColors, true);
      if (O.pathLighting) bollards(kit, look, inset(a.region, 0.7), a.z, 7, 140, busy);
      continue;
    }
    // decks: a paved promenade along the parapets and tower walls, the theme's surface inside it
    const inner = inset(a.region, 2);
    const showDeckTrees = O.deckTrees !== false && spec.roof.greenery !== false;
    const themed = O.landscape === 'zen-courtyard' ? LAND.gravel() : O.landscape === 'mediterranean' ? LAND.sandstone() : O.landscape === 'urban-plaza' ? LAND.slate() : showDeckTrees ? null : MAT.terrace();
    caps(kit.buf(MAT.paving()), minus(minus(a.region, inner), claims), a.z, 8);
    caps(kit.buf(themed ?? MAT.green()), minus(inner, claims), a.z, themed && themed !== MAT.terrace() ? LAND_UV : 1);
    // trees in raised planters, canopies (≤ 1.9 m) clear of parapets and tower walls (omitted when deckTrees/roof greenery is off)
    if (showDeckTrees) {
      themedTrees(kit, minus(inset(a.region, 3), busy), a.z, 6.5, 160, a.salt, { ...th.tree, planter: true, sMin: Math.min(th.tree.sMin, 0.7), sMax: Math.min(th.tree.sMax, 0.9), ceil: a.ceil });
      themedShrubs(kit, minus(minus(inset(a.region, 2.05), inset(a.region, 2.55)), busy), a.z, 2.4, 300, `${a.salt}:edge`, th.flowering, th.shrubColors, true);
    }
    if (O.pathLighting) bollards(kit, look, inset(a.region, 1.6), a.z, 6, 60, busy);
  }
  kit.flush(group);
  return group;
}

// ---------------------------------------------------------------------------------------------------

export function designObject(d: Design, type: BuildingType, plot?: XY[]): THREE.Group {
  if (d.customSpec) return customDesignObject(d, d.customSpec, plot);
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
