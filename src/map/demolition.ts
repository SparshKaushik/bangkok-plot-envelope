// Animated demolition of existing buildings on a plot. Each building gets one of three randomly chosen
// variations, and several buildings demolished at once start ~180 ms apart:
//   1. Controlled implosion (~1.4 s): rumble, base detonation flash, pancake collapse, rubble, dust ring.
//   2. Wrecking-ball crane (~2.85 s): a mobile lattice crane drives up the nearby road, swings an iron ball
//      into the upper wall twice, the building tilts and comes down, the crane drives off.
//   3. Hammer crew (~3.0 s): 100 small yellow workers in overalls and goggles hop up to the walls and hammer
//      the building down floor by floor (six instanced meshes, so 100 workers cost six draw calls).
// The MapLibre extrusions are hidden by the caller; this draws temporary three.js replicas in their place, in
// the plot's local metric frame (the ThreeLayer origin). Every play() runs concurrently with the ones still
// running; cancel() stops and disposes them (all, or only those for given building ids).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BUILDING_PALETTE, type MapTheme } from './buildings';
import { disposeGroup } from './meshes';
import type { OnSiteBuilding } from './collision';
import type { ThreeLayer } from './threeLayer';
import type { XY } from '../geo/local';

/** A road next to the buildings: a point on it and its direction, in the plot's local frame. */
export interface RoadHint {
  origin: XY;
  dir: XY;
}
/** Finds the road nearest to a building (centre and radius in local metres), or null. */
export type RoadResolver = (centre: XY, radius: number) => RoadHint | null;

export const DEMOLITION_VARIANTS = ['implosion', 'crane', 'minions'] as const;
export type DemolitionVariant = (typeof DEMOLITION_VARIANTS)[number];

export interface DemolitionController {
  /**
   * Demolish these buildings, each with a random variation. `onComplete` runs once every one of them has
   * finished (not when all of them were cancelled). Runs alongside any demolitions already playing.
   */
  play(buildings: OnSiteBuilding[], theme: MapTheme, onComplete?: () => void, roadHint?: RoadHint | RoadResolver): void;
  /** Stop and dispose demolitions: all of them, or those of the given building ids. */
  cancel(ids?: readonly string[]): void;
  /** Ids of the buildings being demolished right now. */
  activeIds(): string[];
  /** Dev / test hook: always use this variation (null: random again). */
  forceVariant(v: DemolitionVariant | null): void;
}

/** Durations (s) of the three variations. */
export const VARIANT_DURATION: Record<DemolitionVariant, number> = { implosion: 1.4, crane: 2.85, minions: 3.0 };
/** Delay between the starts of buildings demolished together (s). */
export const STAGGER_S = 0.18;

const GRAVITY = 26; // m/s², a bit over g so the short animations read as heavy
const AMBER = 0xf59e0b;
const FLASH = 0xff7a1a;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInCubic = (t: number) => t * t * t;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeInQuad = (t: number) => t * t;
const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t);

/** Small deterministic PRNG for the debris and crowd layout of one building. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function ringArea(r: XY[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function pointIn(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance along the ray `o + t·d` (d unit) to the first ring edge it crosses, or null. */
function rayToRings(o: XY, d: XY, rings: XY[][]): number | null {
  let best: number | null = null;
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < 1e-9) continue;
      const ax = a[0] - o[0];
      const ay = a[1] - o[1];
      const t = (ax * ey - ay * ex) / den;
      const u = (ax * d[1] - ay * d[0]) / den;
      if (t > 0 && u >= 0 && u <= 1 && (best == null || t < best)) best = t;
    }
  }
  return best;
}

/** Footprint centroid (area-weighted over rings) and the radius of the circle around it holding every vertex. */
export function footprintCentre(rings: XY[][]): { centre: XY; radius: number } {
  const pts = rings.flat();
  let cx = 0;
  let cy = 0;
  let A = 0;
  for (const r of rings) {
    const a = Math.abs(ringArea(r));
    const c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]);
    cx += c[0] * a;
    cy += c[1] * a;
    A += a;
  }
  const centre: XY = A > 0 ? [cx / A, cy / A] : pts[0];
  const radius = Math.max(2, ...pts.map((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1])));
  return { centre, radius };
}

/**
 * Where the crane stands and which way the road runs: on the hinted road beside the building (pushed clear
 * of the footprint, pulled in if the road is far away), else ~14 m out from the building on the side facing
 * away from `awayFrom`, with the road running across that direction.
 */
export function craneStation(centre: XY, radius: number, hint: RoadHint | null, awayFrom: XY): { pos: XY; roadDir: XY } {
  const norm = (v: XY): XY | null => {
    const l = Math.hypot(v[0], v[1]);
    return l > 1e-6 ? [v[0] / l, v[1] / l] : null;
  };
  if (hint) {
    const dir = norm(hint.dir);
    if (dir) {
      const k = (centre[0] - hint.origin[0]) * dir[0] + (centre[1] - hint.origin[1]) * dir[1];
      const q: XY = [hint.origin[0] + dir[0] * k, hint.origin[1] + dir[1] * k];
      const out = norm([q[0] - centre[0], q[1] - centre[1]]) ?? [-dir[1], dir[0]];
      const dist = clamp(Math.hypot(q[0] - centre[0], q[1] - centre[1]), radius + 6, radius + 30);
      return { pos: [centre[0] + out[0] * dist, centre[1] + out[1] * dist], roadDir: dir };
    }
  }
  const out = norm([centre[0] - awayFrom[0], centre[1] - awayFrom[1]]) ?? [0, -1];
  const dist = radius + 14;
  return { pos: [centre[0] + out[0] * dist, centre[1] + out[1] * dist], roadDir: [-out[1], out[0]] };
}

// ── Shared pieces ──────────────────────────────────────────────────────────

interface Replica {
  /** Pivot at the footprint centroid on the ground; scale.z collapses towards the ground. */
  pivot: THREE.Group;
  centre: XY;
  radius: number;
  height: number;
  rings: XY[][];
  material: THREE.MeshLambertMaterial;
}

function buildReplica(b: OnSiteBuilding, theme: MapTheme): Replica {
  const pal = BUILDING_PALETTE[theme];
  const { centre, radius } = footprintCentre(b.rings);
  const height = Math.max(2, b.height);
  const base = Math.max(0, Math.min(b.base, height - 1));
  const pivot = new THREE.Group();
  pivot.position.set(centre[0], centre[1], 0);
  const material = new THREE.MeshLambertMaterial({
    color: b.estimated ? pal.estimated : pal.measured,
    emissive: new THREE.Color(AMBER).multiplyScalar(theme === 'dark' ? 0.06 : 0.03),
    transparent: true,
    opacity: Math.max(0.6, b.estimated ? pal.estimatedOpacity : pal.measuredOpacity),
  });
  const edgeMat = new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.85 });
  for (const r of b.rings) {
    if (r.length < 3) continue;
    const ccw = ringArea(r) < 0 ? r.slice().reverse() : r;
    const shape = new THREE.Shape(ccw.map(([x, y]) => new THREE.Vector2(x - centre[0], y - centre[1])));
    const geom = new THREE.ExtrudeGeometry(shape, { depth: height - base, bevelEnabled: false });
    geom.translate(0, 0, base);
    const mesh = new THREE.Mesh(geom, material);
    mesh.renderOrder = 1;
    pivot.add(mesh);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 30), edgeMat);
    edges.renderOrder = 2;
    pivot.add(edges);
  }
  return { pivot, centre, radius, height, rings: b.rings, material };
}

/** A random point inside the footprint (rejection sampling; the centroid if unlucky). */
function pointInFootprint(rep: Replica, rnd: () => number): XY {
  for (let tries = 0; tries < 12; tries++) {
    const q: XY = [rep.centre[0] + (rnd() * 2 - 1) * rep.radius, rep.centre[1] + (rnd() * 2 - 1) * rep.radius];
    if (rep.rings.some((r) => pointIn(q, r))) return q;
  }
  return rep.centre;
}

interface Particle {
  p: THREE.Vector3;
  v: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  size: number;
  start: number;
  /** Seconds it lives before shrinking away (Infinity: until the set fades). */
  life: number;
}

/** Instanced flying debris: ballistic, damped bounce on the ground, shrinks away at the end. */
class Debris {
  readonly parts: Particle[] = [];
  mesh: THREE.InstancedMesh | null = null;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  add(p: Particle) {
    this.parts.push(p);
  }

  build(geom: THREE.BufferGeometry, mat: THREE.Material, root: THREE.Object3D, renderOrder = 1) {
    const mesh = new THREE.InstancedMesh(geom, mat, Math.max(1, this.parts.length));
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this.hidden);
    root.add(mesh);
    this.mesh = mesh;
  }

  /** `fade` 1 → 0 shrinks every particle (the set's own exit). */
  update(t: number, dt: number, fade: number) {
    const mesh = this.mesh;
    if (!mesh) return;
    this.parts.forEach((r, i) => {
      const age = t - r.start;
      if (age < 0 || age > r.life) {
        mesh.setMatrixAt(i, this.hidden);
        return;
      }
      r.v.z -= GRAVITY * dt;
      r.p.addScaledVector(r.v, dt);
      const half = r.size * 0.5;
      if (r.p.z < half) {
        r.p.z = half;
        r.v.z = Math.abs(r.v.z) * 0.25;
        r.v.x *= 0.6;
        r.v.y *= 0.6;
        r.spin.multiplyScalar(0.5);
      }
      r.rot.x += r.spin.x * dt;
      r.rot.y += r.spin.y * dt;
      r.rot.z += r.spin.z * dt;
      const grow = clamp01(age / 0.08);
      const lifeK = Number.isFinite(r.life) ? 1 - clamp01((age - r.life * 0.6) / (r.life * 0.4)) : 1;
      this.q.setFromEuler(r.rot);
      this.s.setScalar(r.size * grow * fade * lifeK);
      this.m.compose(r.p, this.q, this.s);
      mesh.setMatrixAt(i, this.m);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}

interface Puff {
  origin: THREE.Vector3;
  dir: THREE.Vector2;
  dist: number;
  rise: number;
  size: number;
  start: number;
  /** Seconds to reach full spread. */
  dur: number;
}

/** Instanced dust puffs billowing outward and up; overall opacity set per frame. */
class Dust {
  readonly puffs: Puff[] = [];
  mesh: THREE.InstancedMesh | null = null;
  material: THREE.MeshLambertMaterial | null = null;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private pos = new THREE.Vector3();
  private hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  add(p: Puff) {
    this.puffs.push(p);
  }

  build(theme: MapTheme, root: THREE.Object3D) {
    const color = theme === 'dark' ? 0xb9ab97 : 0xd8cdbb;
    const mat = new THREE.MeshLambertMaterial({
      color,
      emissive: new THREE.Color(color).multiplyScalar(0.25),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat, Math.max(1, this.puffs.length));
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this.hidden);
    root.add(mesh);
    this.mesh = mesh;
    this.material = mat;
  }

  update(t: number, opacity: number) {
    const mesh = this.mesh;
    if (!mesh || !this.material) return;
    this.puffs.forEach((d, i) => {
      const k = clamp01((t - d.start) / d.dur);
      if (t < d.start) {
        mesh.setMatrixAt(i, this.hidden);
        return;
      }
      const out = easeOutCubic(k);
      this.pos.set(d.origin.x + d.dir.x * d.dist * out, d.origin.y + d.dir.y * d.dist * out, d.origin.z + d.rise * out);
      const sz = d.size * (0.4 + 1.1 * out);
      this.s.set(sz, sz, sz * 0.7);
      this.m.compose(this.pos, this.q, this.s);
      mesh.setMatrixAt(i, this.m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    this.material.opacity = opacity;
  }
}

/** Puffs in a ring around the base of a building. */
function dustRing(dust: Dust, rep: Replica, rnd: () => number, n: number, start: number, spread: number, dur: number) {
  for (let k = 0; k < n; k++) {
    const ang = (k / n) * Math.PI * 2 + rnd() * 0.5;
    const dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
    dust.add({
      origin: new THREE.Vector3(rep.centre[0] + dir.x * rep.radius * 0.6, rep.centre[1] + dir.y * rep.radius * 0.6, 0.5),
      dir,
      dist: rep.radius * (0.5 + rnd() * 0.6) + 4,
      rise: 3 + rnd() * Math.min(10, rep.height * 0.25),
      size: Math.max(2.5, rep.radius * (0.28 + rnd() * 0.2)),
      start: start + rnd() * spread,
      dur,
    });
  }
}

/** Rubble thrown outward from inside the footprint between `t0` and `t1`. */
function rubbleBurst(debris: Debris, rep: Replica, rnd: () => number, n: number, t0: number, t1: number) {
  for (let k = 0; k < n; k++) {
    const p = pointInFootprint(rep, rnd);
    const out = new THREE.Vector2(p[0] - rep.centre[0], p[1] - rep.centre[1]);
    if (out.lengthSq() < 1e-4) out.set(rnd() - 0.5, rnd() - 0.5);
    out.normalize();
    const speed = 4 + rnd() * 7 + rep.radius * 0.15;
    debris.add({
      p: new THREE.Vector3(p[0], p[1], rep.height * (0.15 + rnd() * 0.55)),
      v: new THREE.Vector3(out.x * speed, out.y * speed, 2 + rnd() * 6),
      rot: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
      spin: new THREE.Vector3((rnd() - 0.5) * 14, (rnd() - 0.5) * 14, (rnd() - 0.5) * 14),
      size: 0.5 + rnd() * 1.3 + Math.min(1.2, rep.radius * 0.02),
      start: lerp(t0, t1, rnd()),
      life: Infinity,
    });
  }
}

function rubbleMaterial(theme: MapTheme) {
  return new THREE.MeshLambertMaterial({ color: new THREE.Color(BUILDING_PALETTE[theme].measured).lerp(new THREE.Color(AMBER), 0.18) });
}

function flashRing(radius: number, centre: XY): THREE.Mesh {
  const flash = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.85, radius * 1.05, 48),
    new THREE.MeshBasicMaterial({
      color: FLASH,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );
  flash.position.set(centre[0], centre[1], 0.35);
  flash.renderOrder = 4;
  return flash;
}

/** One building's animation: `update(t, dt)` for 0 ≤ t ≤ duration. */
interface Scene {
  root: THREE.Group;
  duration: number;
  update(t: number, dt: number): void;
}

interface BuildContext {
  theme: MapTheme;
  rnd: () => number;
  /** Where the crane parks: road hint for this building, or null. */
  road: RoadHint | null;
  /** Centroid of everything demolished in the same call (the crane parks on the far side of it). */
  groupCentre: XY;
}

// ── Variation 1: controlled implosion ─────────────────────────────────────

function implosionScene(b: OnSiteBuilding, ctx: BuildContext): Scene {
  const { theme, rnd } = ctx;
  const T_RUMBLE = 0.25;
  const T_COLLAPSE_END = 1.12;
  const T_END = VARIANT_DURATION.implosion;
  const RUMBLE_AMP = 0.25;
  const RUMBLE_HZ = 22;
  const root = new THREE.Group();
  root.name = 'demolition-implosion';
  const rep = buildReplica(b, theme);
  const flash = flashRing(rep.radius, rep.centre);
  root.add(rep.pivot, flash);

  const debris = new Debris();
  rubbleBurst(debris, rep, rnd, Math.round(clamp(24 + (rep.radius * rep.radius) / 40, 32, 80)), T_RUMBLE + 0.05, T_RUMBLE + 0.4);
  debris.build(new THREE.BoxGeometry(1, 1, 1), rubbleMaterial(theme), root);
  const dust = new Dust();
  dustRing(dust, rep, rnd, 18, T_RUMBLE + 0.05, 0.15, T_END - T_RUMBLE - 0.1);
  dust.build(theme, root);

  return {
    root,
    duration: T_END,
    update(t, dt) {
      const c = clamp01((t - T_RUMBLE) / (T_COLLAPSE_END - T_RUMBLE));
      const amp = t < T_RUMBLE ? RUMBLE_AMP * (1 - 0.6 * clamp01(t / T_RUMBLE)) : RUMBLE_AMP * 0.4 * Math.max(0, 1 - 2 * c);
      rep.pivot.position.x = rep.centre[0] + amp * Math.sin(t * Math.PI * 2 * RUMBLE_HZ);
      rep.pivot.position.y = rep.centre[1] + amp * Math.cos(t * Math.PI * 2 * RUMBLE_HZ * 1.37);
      const e = easeInOut(easeInCubic(c) * 0.35 + c * 0.65);
      rep.pivot.scale.z = Math.max(0.02, 1 - 0.98 * e);
      rep.pivot.position.z = -0.6 * e;
      rep.pivot.visible = t < T_END;
      const f = clamp01(t / (T_RUMBLE + 0.15));
      (flash.material as THREE.MeshBasicMaterial).opacity = 0.9 * Math.sin(Math.PI * f) * (1 - f * 0.4);
      const fs = 1 + easeOutCubic(f) * 0.6;
      flash.scale.set(fs, fs, 1);
      flash.visible = f < 1;
      const fade = 1 - clamp01((t - T_COLLAPSE_END) / (T_END - T_COLLAPSE_END));
      debris.update(t, dt, fade);
      const rise = clamp01((t - T_RUMBLE) / 0.25);
      dust.update(t, (theme === 'dark' ? 0.32 : 0.42) * easeOutCubic(rise) * fade * fade);
    },
  };
}

// ── Variation 2: wrecking-ball crane on the nearby road ───────────────────

const CRANE_YELLOW = 0xf59e0b;
const CRANE_DARK = 0x1e293b;
/** Boom foot: radial offset from the slewing centre and height above the ground. */
const BOOM_FOOT_R = 1.0;
const BOOM_FOOT_Z = 4.3;

interface CraneRig {
  root: THREE.Group;
  turret: THREE.Group;
  boom: THREE.Group;
  beacon: THREE.Mesh;
  materials: THREE.Material[];
}

/** Yellow-and-black tracked lattice crane, chassis along +x, boom of length `L` along the boom group's +x. */
function buildCrane(L: number): CraneRig {
  const yellow = new THREE.MeshLambertMaterial({ color: CRANE_YELLOW, transparent: true });
  const dark = new THREE.MeshLambertMaterial({ color: CRANE_DARK, transparent: true });
  const glass = new THREE.MeshLambertMaterial({ color: 0x0f172a, emissive: 0x38bdf8, emissiveIntensity: 0.15, transparent: true });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true });
  const box = (w: number, d: number, h: number, mat: THREE.Material, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat);
    m.position.set(x, y, z);
    return m;
  };
  const root = new THREE.Group();
  // Undercarriage: two crawler tracks with sprocket wheels, and the car body.
  for (const side of [-1, 1]) {
    root.add(box(7, 1.1, 1.1, dark, 0, side * 1.55, 0.55));
    for (let k = -1; k <= 1; k++) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.2, 14), dark);
      w.position.set(k * 2.6, side * 1.55, 0.55);
      root.add(w);
    }
  }
  root.add(box(5.6, 2.2, 0.8, yellow, 0, 0, 1.45));
  // Upper works: slewing turret with cab, machinery house, counterweight and beacon.
  const turret = new THREE.Group();
  turret.position.z = 1.85;
  turret.add(box(4.2, 3.0, 1.7, yellow, -0.5, 0, 0.85));
  turret.add(box(2.0, 1.4, 2.0, yellow, 1.7, -1.0, 1.0));
  turret.add(box(1.4, 1.42, 0.9, glass, 1.9, -1.0, 1.45));
  turret.add(box(1.4, 3.1, 1.6, dark, -3.0, 0, 0.9));
  // black/yellow hazard stripes on the counterweight
  for (let k = -1; k <= 1; k++) turret.add(box(1.42, 0.35, 1.62, yellow, -3.0, k * 1.0, 0.9));
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), beaconMat);
  beacon.position.set(1.7, -1.0, 2.25);
  turret.add(beacon);
  // A-frame mast behind the boom foot.
  turret.add(box(0.3, 0.3, 2.6, dark, -1.6, 0.9, 2.6));
  turret.add(box(0.3, 0.3, 2.6, dark, -1.6, -0.9, 2.6));
  // Boom: four chords and zig-zag lacing, pivoting at its foot.
  const boom = new THREE.Group();
  boom.position.set(BOOM_FOOT_R, 0, BOOM_FOOT_Z - turret.position.z);
  const half = 0.42;
  const chord = new THREE.BoxGeometry(L, 0.16, 0.16);
  for (const sy of [-1, 1])
    for (const sz of [-1, 1]) {
      const c = new THREE.Mesh(chord, yellow);
      c.position.set(L / 2, sy * half, sz * half);
      boom.add(c);
    }
  const bays = Math.max(4, Math.round(L / 2.4));
  const bay = L / bays;
  const diagLen = Math.hypot(bay, 2 * half);
  const diag = new THREE.BoxGeometry(diagLen, 0.08, 0.08);
  for (let i = 0; i < bays; i++) {
    const flip = i % 2 ? 1 : -1;
    for (const sy of [-1, 1]) {
      const d = new THREE.Mesh(diag, dark);
      d.position.set((i + 0.5) * bay, sy * half, 0);
      d.rotation.y = flip * Math.atan2(2 * half, bay);
      boom.add(d);
    }
    for (const sz of [-1, 1]) {
      const d = new THREE.Mesh(diag, dark);
      d.position.set((i + 0.5) * bay, 0, sz * half);
      d.rotation.z = flip * Math.atan2(2 * half, bay);
      boom.add(d);
    }
  }
  // Boom tip sheave.
  const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.5, 14), dark);
  sheave.position.set(L, 0, 0);
  boom.add(sheave);
  turret.add(boom);
  root.add(turret);
  root.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).renderOrder = 1) : null));
  return { root, turret, boom, beacon, materials: [yellow, dark, glass, beaconMat] };
}

/** Pendulum angle keyframes (rad, + towards the building) over the swing phase. */
function swingAngle(t: number, hit: number): number {
  const keys: [number, number, (x: number) => number][] = [
    [0.65, 0, easeOutQuad],
    [0.8, -0.95, easeOutQuad], // wind back
    [0.98, hit, easeInQuad], // impact 1
    [1.13, -0.7, easeOutQuad], // rebound
    [1.32, hit, easeInQuad], // impact 2
    [1.55, -0.25, easeOutQuad],
    [2.0, 0.12, easeInOut],
    [2.45, 0, easeInOut],
  ];
  if (t <= keys[0][0]) return 0;
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, ease] = keys[i];
    const [t0, v0] = keys[i - 1];
    if (t <= t1) return lerp(v0, v1, ease((t - t0) / (t1 - t0)));
  }
  return 0;
}

export const CRANE_IMPACTS = [0.98, 1.32] as const;

function craneScene(b: OnSiteBuilding, ctx: BuildContext): Scene {
  const { theme, rnd } = ctx;
  const T_END = VARIANT_DURATION.crane;
  const root = new THREE.Group();
  root.name = 'demolition-crane';
  const rep = buildReplica(b, theme);
  root.add(rep.pivot);

  // Where the crane parks, and the geometry of the swing.
  const station = craneStation(rep.centre, rep.radius, ctx.road, ctx.groupCentre);
  const park = new THREE.Vector2(...station.pos);
  const roadDir = new THREE.Vector2(...station.roadDir);
  const chassisYaw = Math.atan2(roadDir.y, roadDir.x);
  const toB = new THREE.Vector2(rep.centre[0] - park.x, rep.centre[1] - park.y);
  const distC = Math.max(1, toB.length());
  const u = toB.clone().divideScalar(distC); // horizontal unit vector, crane → building
  const wall = rayToRings([park.x, park.y], [u.x, u.y], rep.rings) ?? Math.max(4, distC - rep.radius * 0.7);
  const ballR = clamp(rep.height * 0.035, 0.9, 1.6);
  const hitZ = clamp(rep.height * 0.72, 3, 45);
  const cable = clamp(hitZ * 0.35, 5, 10);
  const hitPhi = 0.42;
  const reach = Math.max(4, wall - ballR * 0.5 - cable * Math.sin(hitPhi));
  const tipZ = hitZ + cable * Math.cos(hitPhi);
  const L = clamp(Math.hypot(reach - BOOM_FOOT_R, tipZ - BOOM_FOOT_Z), 10, 80);
  const theta = Math.atan2(tipZ - BOOM_FOOT_Z, reach - BOOM_FOOT_R);
  const yawTarget = Math.atan2(u.y, u.x) - chassisYaw;
  // Building falls away from the crane.
  const tiltAxis = new THREE.Vector3(-u.y, u.x, 0);

  const crane = buildCrane(L);
  root.add(crane.root);
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(ballR, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.85, roughness: 0.35, transparent: true }),
  );
  ball.renderOrder = 1;
  root.add(ball);
  const cableGeom = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  const cableMat = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true });
  const cableLine = new THREE.Line(cableGeom, cableMat);
  cableLine.frustumCulled = false;
  root.add(cableLine);
  const fadeMats: (THREE.Material & { opacity: number })[] = [
    ...(crane.materials as (THREE.Material & { opacity: number })[]),
    ball.material as THREE.MeshStandardMaterial,
    cableMat,
  ];

  // Impacts: flash, sparks and wall chips at the point the ball strikes.
  const impact = new THREE.Vector3(park.x + u.x * (wall - ballR * 0.3), park.y + u.y * (wall - ballR * 0.3), hitZ);
  const flashes = CRANE_IMPACTS.map(() => {
    const f = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ color: FLASH, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    f.position.copy(impact);
    f.renderOrder = 4;
    f.visible = false;
    root.add(f);
    return f;
  });
  const sparks = new Debris();
  const chips = new Debris();
  for (const th of CRANE_IMPACTS) {
    for (let k = 0; k < 26; k++) {
      const a = rnd() * Math.PI * 2;
      const back = -u.x * (4 + rnd() * 10);
      const backY = -u.y * (4 + rnd() * 10);
      sparks.add({
        p: impact.clone(),
        v: new THREE.Vector3(back + Math.cos(a) * 6, backY + Math.sin(a) * 6, 2 + rnd() * 9),
        rot: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
        spin: new THREE.Vector3(rnd() * 20, rnd() * 20, rnd() * 20),
        size: 0.18 + rnd() * 0.22,
        start: th,
        life: 0.35 + rnd() * 0.25,
      });
    }
    for (let k = 0; k < 16; k++) {
      const a = rnd() * Math.PI * 2;
      chips.add({
        p: impact.clone().add(new THREE.Vector3((rnd() - 0.5) * 2, (rnd() - 0.5) * 2, (rnd() - 0.5) * 2)),
        v: new THREE.Vector3(-u.x * (3 + rnd() * 6) + Math.cos(a) * 3, -u.y * (3 + rnd() * 6) + Math.sin(a) * 3, 1 + rnd() * 5),
        rot: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
        spin: new THREE.Vector3((rnd() - 0.5) * 14, (rnd() - 0.5) * 14, (rnd() - 0.5) * 14),
        size: 0.4 + rnd() * 0.9,
        start: th + rnd() * 0.05,
        life: Infinity,
      });
    }
  }
  // Collapse rubble.
  rubbleBurst(chips, rep, rnd, Math.round(clamp(20 + (rep.radius * rep.radius) / 50, 28, 70)), 1.75, 2.2);
  sparks.build(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: 0xffc04d, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    root,
    4,
  );
  chips.build(new THREE.BoxGeometry(1, 1, 1), rubbleMaterial(theme), root);
  const dust = new Dust();
  dustRing(dust, rep, rnd, 20, 1.65, 0.3, 0.9);
  dust.build(theme, root);

  const tipPos = new THREE.Vector3();
  const cablePos = cableGeom.getAttribute('position') as THREE.BufferAttribute;

  return {
    root,
    duration: T_END,
    update(t, dt) {
      // Crane: drive in (0–0.65), park, drive off (2.45–2.85).
      const driveIn = easeOutCubic(clamp01(t / 0.65));
      const driveOff = easeInQuad(clamp01((t - 2.45) / 0.4));
      const along = -24 * (1 - driveIn) + 22 * driveOff;
      const cx = park.x + roadDir.x * along;
      const cy = park.y + roadDir.y * along;
      crane.root.position.set(cx, cy, 0);
      crane.root.rotation.z = chassisYaw;
      // Slew towards the building while arriving; boom up from transport angle.
      const slew = easeInOut(clamp01((t - 0.3) / 0.35));
      const yaw = yawTarget * slew;
      crane.turret.rotation.z = yaw;
      const lower = easeInOut(clamp01((t - 2.45) / 0.35)) * 0.25;
      const th = lerp(0.35, theta, easeInOut(clamp01(t / 0.6))) - lower;
      crane.boom.rotation.y = -th;
      crane.beacon.visible = Math.floor(t * 6) % 2 === 0;
      const opacity = Math.min(clamp01(t / 0.15), 1 - clamp01((t - 2.6) / 0.25));
      for (const m of fadeMats) m.opacity = opacity;

      // Boom tip and the ball hanging from it, swinging in the vertical plane towards the building.
      const yawW = chassisYaw + yaw;
      const r = BOOM_FOOT_R + L * Math.cos(th);
      tipPos.set(cx + Math.cos(yawW) * r, cy + Math.sin(yawW) * r, BOOM_FOOT_Z + L * Math.sin(th));
      const phi = swingAngle(t, hitPhi);
      const sway = t < 0.65 ? -0.25 * Math.sin(t * 9) * (1 - driveIn) : 0; // swinging from the drive
      ball.position.set(
        tipPos.x + Math.cos(yawW) * cable * Math.sin(phi + sway),
        tipPos.y + Math.sin(yawW) * cable * Math.sin(phi + sway),
        tipPos.z - cable * Math.cos(phi + sway),
      );
      cablePos.setXYZ(0, tipPos.x, tipPos.y, tipPos.z);
      cablePos.setXYZ(1, ball.position.x, ball.position.y, ball.position.z + ballR * 0.9);
      cablePos.needsUpdate = true;

      // Building: shudder at each impact, tilt away, then come down.
      let push = 0;
      CRANE_IMPACTS.forEach((ti, i) => {
        const a = t - ti;
        if (a >= 0) push += (0.35 + i * 0.15) * Math.exp(-a * 7) * Math.cos(a * 38);
        const f = flashes[i];
        const k = clamp01(a / 0.28);
        f.visible = a >= 0 && k < 1;
        f.scale.setScalar(0.6 + easeOutCubic(k) * (2.5 + ballR * 1.5));
        (f.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - k);
      });
      const tilt =
        0.035 * clamp01((t - CRANE_IMPACTS[0]) / 0.1) +
        0.03 * clamp01((t - CRANE_IMPACTS[1]) / 0.1) +
        0.06 * easeInOut(clamp01((t - 1.55) / 0.35));
      rep.pivot.quaternion.setFromAxisAngle(tiltAxis, tilt * (1 - clamp01((t - 2.1) / 0.3)));
      rep.pivot.position.set(rep.centre[0] + u.x * push, rep.centre[1] + u.y * push, 0);
      const c = clamp01((t - 1.7) / 0.7);
      const e = easeInOut(easeInCubic(c) * 0.4 + c * 0.6);
      rep.pivot.scale.z = Math.max(0.02, 1 - 0.98 * e);
      rep.pivot.position.z = -0.6 * e;
      rep.pivot.visible = t < 2.55;

      const fade = 1 - clamp01((t - 2.45) / 0.4);
      sparks.update(t, dt, 1);
      chips.update(t, dt, fade);
      dust.update(t, (theme === 'dark' ? 0.34 : 0.44) * easeOutCubic(clamp01((t - 1.65) / 0.3)) * fade * fade);
    },
  };
}

// ── Variation 3: hammer crew ──────────────────────────────────────────────

export const MINION_COUNT = 100;
const MINION_YELLOW = 0xfacc15;
const MINION_BLUE = 0x2563eb;
const MINION_SILVER = 0xcbd5e1;
const MINION_DARK = 0x111827;
/** Hammer pivot (the hand), in the worker's frame: x forward, z up. */
const HAND = new THREE.Vector3(0.3, 0, 0.62);

/** The six geometry layers of one worker (z up, facing +x, feet at z = 0), and the hammer. */
function minionGeometries() {
  // Built y-up like three's primitives, then turned z-up (rotateX(π/2) maps y → z, z → −y).
  const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z);
  const body = new THREE.CapsuleGeometry(0.3, 0.5, 6, 16);
  at(body, 0, 0.67, 0);
  const overallsParts = [
    at(new THREE.SphereGeometry(0.312, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), 0, 0.42, 0),
    at(new THREE.CylinderGeometry(0.312, 0.312, 0.22, 16, 1, true), 0, 0.53, 0),
    at(new THREE.BoxGeometry(0.06, 0.22, 0.3), 0.29, 0.72, 0),
    at(new THREE.BoxGeometry(0.05, 0.3, 0.05).rotateX(0.45), 0.29, 0.86, 0.12),
    at(new THREE.BoxGeometry(0.05, 0.3, 0.05).rotateX(-0.45), 0.29, 0.86, -0.12),
  ];
  const goggleParts = [-1, 1].map((s) => at(new THREE.TorusGeometry(0.105, 0.034, 8, 20).rotateY(Math.PI / 2), 0.3, 1.0, s * 0.11));
  const eyeParts = [-1, 1].map((s) => at(new THREE.SphereGeometry(0.095, 12, 8).scale(0.45, 1, 1), 0.3, 1.0, s * 0.11));
  const darkParts = [
    // pupils
    ...[-1, 1].map((s) => at(new THREE.SphereGeometry(0.038, 8, 6), 0.335, 1.0, s * 0.11)),
    // goggle strap around the head
    at(new THREE.CylinderGeometry(0.306, 0.306, 0.07, 20, 1, true), 0, 1.0, 0),
    // boots
    ...[-1, 1].map((s) => at(new THREE.BoxGeometry(0.24, 0.12, 0.16), 0.04, 0.06, s * 0.13)),
  ];
  const strip = (g: THREE.BufferGeometry) => {
    // mergeGeometries needs matching attributes: keep position + normal only.
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    return g;
  };
  const merge = (parts: THREE.BufferGeometry[]) => {
    const m = mergeGeometries(parts.map(strip))!;
    parts.forEach((p) => p.dispose());
    return m.rotateX(Math.PI / 2);
  };
  const colored = (g: THREE.BufferGeometry, hex: number) => {
    strip(g);
    const c = new THREE.Color(hex);
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  };
  // Hammer around the hand pivot: handle up (+y), head across the top along x (the strike direction).
  const hammerParts = [
    colored(at(new THREE.CylinderGeometry(0.028, 0.028, 0.62, 8), 0, 0.31, 0), 0x8b5a2b),
    colored(at(new THREE.BoxGeometry(0.3, 0.14, 0.14), 0.04, 0.64, 0), 0x4b5563),
  ];
  const hammer = mergeGeometries(hammerParts)!.rotateX(Math.PI / 2);
  hammerParts.forEach((p) => p.dispose());
  return {
    layers: [
      { geom: strip(body).rotateX(Math.PI / 2), mat: new THREE.MeshLambertMaterial({ color: MINION_YELLOW }) },
      { geom: merge(overallsParts), mat: new THREE.MeshLambertMaterial({ color: MINION_BLUE }) },
      { geom: merge(goggleParts), mat: new THREE.MeshStandardMaterial({ color: MINION_SILVER, metalness: 0.9, roughness: 0.25 }) },
      { geom: merge(eyeParts), mat: new THREE.MeshBasicMaterial({ color: 0xffffff }) },
      { geom: merge(darkParts), mat: new THREE.MeshLambertMaterial({ color: MINION_DARK }) },
    ],
    hammer: { geom: hammer, mat: new THREE.MeshLambertMaterial({ vertexColors: true }) },
  };
}

interface Worker {
  start: THREE.Vector2;
  spot: THREE.Vector2;
  /** Outward unit normal of the wall it works on. */
  out: THREE.Vector2;
  yaw: number;
  phase: number;
  delay: number;
}

/** Spots along the walls (outward of every ring, in rows when the walls are short), and starting points ~12 m out. */
function layoutWorkers(rep: Replica, rnd: () => number, n: number): Worker[] {
  const edges: { a: XY; b: XY; len: number; out: THREE.Vector2 }[] = [];
  for (const r0 of rep.rings) {
    if (r0.length < 3) continue;
    const r = ringArea(r0) < 0 ? r0.slice().reverse() : r0; // CCW: outward normal is (dy, −dx)
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const b = r[(i + 1) % r.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.05) continue;
      edges.push({ a, b, len, out: new THREE.Vector2((b[1] - a[1]) / len, -(b[0] - a[0]) / len) });
    }
  }
  const perim = edges.reduce((s, e) => s + e.len, 0);
  if (!edges.length || perim <= 0) return [];
  const perRow = Math.max(10, Math.min(n, Math.floor(perim / 0.75)));
  const workers: Worker[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, n - row * perRow);
    let s = (((i % perRow) + 0.5 + row * 0.5) / inRow) * perim;
    s %= perim;
    let e = edges[0];
    for (const ed of edges) {
      if (s <= ed.len) {
        e = ed;
        break;
      }
      s -= ed.len;
    }
    const k = clamp01(s / e.len);
    const off = 0.7 + row * 0.85;
    const spot = new THREE.Vector2(lerp(e.a[0], e.b[0], k) + e.out.x * off, lerp(e.a[1], e.b[1], k) + e.out.y * off);
    const far = 10 + rnd() * 4;
    const jitter = (rnd() - 0.5) * 4;
    const start = new THREE.Vector2(spot.x + e.out.x * far - e.out.y * jitter, spot.y + e.out.y * far + e.out.x * jitter);
    workers.push({ start, spot, out: e.out, yaw: Math.atan2(-e.out.y, -e.out.x), phase: rnd() * Math.PI * 2, delay: rnd() * 0.14 });
  }
  return workers;
}

function minionScene(b: OnSiteBuilding, ctx: BuildContext): Scene {
  const { theme, rnd } = ctx;
  const T_ARRIVE = 0.6;
  const T_FLAT = 2.35;
  const T_END = VARIANT_DURATION.minions;
  const root = new THREE.Group();
  root.name = 'demolition-minions';
  const rep = buildReplica(b, theme);
  root.add(rep.pivot);

  const workers = layoutWorkers(rep, rnd, MINION_COUNT);
  const g = minionGeometries();
  const bodyLayers = g.layers.map(({ geom, mat }) => {
    const m = new THREE.InstancedMesh(geom, mat, Math.max(1, workers.length));
    m.frustumCulled = false;
    m.renderOrder = 1;
    root.add(m);
    return m;
  });
  const hammers = new THREE.InstancedMesh(g.hammer.geom, g.hammer.mat, Math.max(1, workers.length));
  hammers.frustumCulled = false;
  hammers.renderOrder = 1;
  root.add(hammers);

  // Floor-by-floor crumble while the crew hammers (0.75–2.3 s).
  const floors = Math.max(2, Math.round(rep.height / 3.3));
  const crumble = (t: number) => {
    const k = clamp01((t - 0.75) / (2.3 - 0.75)) * floors;
    const done = Math.floor(k);
    const drop = done + easeInOut(clamp01((k - done) * 2.5));
    return Math.max(0.02, 1 - (0.98 * Math.min(floors, drop)) / floors);
  };

  // Masonry chips knocked off the walls near the current top, and the dust ring rising around the base.
  const chips = new Debris();
  const nChips = 110;
  for (let k = 0; k < nChips && workers.length; k++) {
    const w = workers[Math.floor(rnd() * workers.length)];
    const ts = lerp(T_ARRIVE + 0.05, 2.3, rnd());
    const z = Math.max(0.6, rep.height * crumble(ts) * (0.35 + rnd() * 0.65));
    const wallX = w.spot.x - w.out.x * 0.7;
    const wallY = w.spot.y - w.out.y * 0.7;
    const sp = 2 + rnd() * 5;
    chips.add({
      p: new THREE.Vector3(wallX, wallY, z),
      v: new THREE.Vector3(w.out.x * sp + (rnd() - 0.5) * 3, w.out.y * sp + (rnd() - 0.5) * 3, 1.5 + rnd() * 4),
      rot: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
      spin: new THREE.Vector3((rnd() - 0.5) * 16, (rnd() - 0.5) * 16, (rnd() - 0.5) * 16),
      size: 0.22 + rnd() * 0.5,
      start: ts,
      life: Infinity,
    });
  }
  chips.build(new THREE.BoxGeometry(1, 1, 1), rubbleMaterial(theme), root);
  const dust = new Dust();
  dustRing(dust, rep, rnd, 22, 0.8, 1.2, 1.4);
  dust.build(theme, root);

  const m = new THREE.Matrix4();
  const hm = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const hand = new THREE.Matrix4();
  const swing = new THREE.Matrix4();

  return {
    root,
    duration: T_END,
    update(t, dt) {
      workers.forEach((w, i) => {
        let x: number;
        let y: number;
        let z: number;
        let hammerAngle: number;
        let scale = 1;
        if (t < T_ARRIVE) {
          // Scurry in with little hops.
          const k = easeOutQuad(clamp01((t - w.delay) / (T_ARRIVE - w.delay)));
          x = lerp(w.start.x, w.spot.x, k);
          y = lerp(w.start.y, w.spot.y, k);
          z = Math.abs(Math.sin(t * Math.PI * 7 + w.phase)) * 0.35 * (1 - k * 0.6);
          hammerAngle = -0.5 + 0.2 * Math.sin(t * 12 + w.phase);
          scale = easeOutCubic(clamp01((t - w.delay) / 0.12));
        } else if (t < T_FLAT) {
          // Hammer at ~10 Hz, hopping, phase-staggered.
          x = w.spot.x;
          y = w.spot.y;
          const ph = t * Math.PI * 2 * 10 + w.phase;
          z = Math.abs(Math.sin(ph * 0.5)) * 0.16;
          hammerAngle = -0.6 + 1.9 * (0.5 + 0.5 * Math.sin(ph));
        } else {
          // Celebrate, then scurry off and shrink away.
          const j = clamp01((t - T_FLAT) / 0.32);
          const away = easeInQuad(clamp01((t - 2.62) / 0.38));
          x = w.spot.x + w.out.x * away * 9;
          y = w.spot.y + w.out.y * away * 9;
          z = Math.sin(Math.PI * j) * (0.8 + 0.25 * Math.sin(w.phase)) + Math.abs(Math.sin(t * Math.PI * 7 + w.phase)) * 0.25 * away;
          hammerAngle = -1.2 * Math.sin(Math.PI * j) - 0.5 * (1 - Math.sin(Math.PI * j));
          scale = 1 - clamp01((t - 2.75) / 0.25);
        }
        pos.set(x, y, z);
        q.setFromAxisAngle(zAxis, w.yaw + (t < T_ARRIVE ? 0.15 * Math.sin(t * 20 + w.phase) : 0));
        s.setScalar(Math.max(1e-4, scale));
        m.compose(pos, q, s);
        for (const layer of bodyLayers) layer.setMatrixAt(i, m);
        hand.makeTranslation(HAND.x, HAND.y, HAND.z);
        swing.makeRotationAxis(yAxis, hammerAngle);
        hm.copy(m).multiply(hand).multiply(swing);
        hammers.setMatrixAt(i, hm);
      });
      for (const layer of bodyLayers) layer.instanceMatrix.needsUpdate = true;
      hammers.instanceMatrix.needsUpdate = true;

      // Building: shakes under the hammering and crumbles floor by floor.
      const shaking = t > T_ARRIVE && t < T_FLAT ? 0.12 : 0;
      rep.pivot.position.set(rep.centre[0] + shaking * Math.sin(t * 61), rep.centre[1] + shaking * Math.cos(t * 47), 0);
      rep.pivot.scale.z = crumble(t);
      rep.pivot.visible = t < T_FLAT + 0.15;

      const fade = 1 - clamp01((t - 2.5) / 0.5);
      chips.update(t, dt, fade);
      dust.update(t, (theme === 'dark' ? 0.3 : 0.4) * easeOutCubic(clamp01((t - 0.8) / 0.4)) * fade * fade);
    },
  };
}

const BUILDERS: Record<DemolitionVariant, (b: OnSiteBuilding, ctx: BuildContext) => Scene> = {
  implosion: implosionScene,
  crane: craneScene,
  minions: minionScene,
};

// ── Controller ────────────────────────────────────────────────────────────

interface PlayGroup {
  remaining: number;
  completed: number;
  onComplete?: () => void;
}

interface Running {
  id: string;
  variant: DemolitionVariant;
  scene: Scene;
  /** performance.now() at which this building's animation starts. */
  t0: number;
  last: number;
  group: PlayGroup;
}

export function createDemolitionController(three: ThreeLayer): DemolitionController {
  const running = new Set<Running>();
  let raf = 0;
  let forced: DemolitionVariant | null = null;

  const finish = (r: Running, completed: boolean, silent = false) => {
    if (!running.delete(r)) return;
    r.scene.root.removeFromParent();
    disposeGroup(r.scene.root);
    const g = r.group;
    g.remaining--;
    if (completed) g.completed++;
    if (g.remaining === 0 && g.completed > 0 && !silent) g.onComplete?.();
  };

  const frame = () => {
    raf = 0;
    const now = performance.now(); // same clock as the start times (rAF stamps can predate a play() in the frame)
    for (const r of [...running]) {
      const t = (now - r.t0) / 1000;
      if (t < 0) continue; // staggered start: the replica stands still until then
      const dt = clamp(t - r.last, 0, 0.05);
      r.last = t;
      r.scene.update(Math.min(t, r.scene.duration), dt);
      if (t >= r.scene.duration) finish(r, true);
    }
    three.repaint();
    if (running.size) raf = requestAnimationFrame(frame);
  };

  const cancel = (ids?: readonly string[]) => {
    const only = ids ? new Set(ids) : null;
    for (const r of [...running]) if (!only || only.has(r.id)) finish(r, false, !only);
    if (!running.size && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    three.repaint();
  };

  const play: DemolitionController['play'] = (buildings, theme, onComplete, roadHint) => {
    const valid = buildings.filter((b) => b.rings.some((r) => r.length >= 3 && Math.abs(ringArea(r)) > 0.5));
    if (!valid.length) {
      onComplete?.();
      return;
    }
    // A building already coming down starts over.
    cancel(valid.map((b) => b.id));
    const centres = valid.map((b) => footprintCentre(b.rings).centre);
    const groupCentre: XY = [
      centres.reduce((s, c) => s + c[0], 0) / centres.length,
      centres.reduce((s, c) => s + c[1], 0) / centres.length,
    ];
    const group: PlayGroup = { remaining: 0, completed: 0, onComplete };
    const now = performance.now();
    // The tallest goes first: it reads as the main event.
    const order = valid.slice().sort((a, b) => b.height - a.height);
    order.forEach((b, i) => {
      const variant = forced ?? DEMOLITION_VARIANTS[Math.floor(Math.random() * 3)];
      const { centre, radius } = footprintCentre(b.rings);
      const road = typeof roadHint === 'function' ? roadHint(centre, radius) : (roadHint ?? null);
      // One building alone gets a crane parked away from the plot origin (the plot's first vertex area).
      const away: XY = valid.length > 1 ? groupCentre : [0, 0];
      const scene = BUILDERS[variant](b, {
        theme,
        rnd: mulberry32(hashString(`${b.id}|${variant}`)),
        road,
        groupCentre: away,
      });
      scene.update(0, 0);
      three.root.add(scene.root);
      group.remaining++;
      running.add({ id: b.id, variant, scene, t0: now + i * STAGGER_S * 1000, last: 0, group });
    });
    three.repaint();
    if (!raf) raf = requestAnimationFrame(frame);
  };

  return {
    play,
    cancel,
    activeIds: () => [...new Set([...running].map((r) => r.id))],
    forceVariant: (v) => {
      forced = v;
    },
  };
}
