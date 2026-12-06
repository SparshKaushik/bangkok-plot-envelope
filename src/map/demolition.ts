// Animated demolition of the existing buildings on a plot (~1.3 s): rumble, pancake collapse with
// tumbling rubble and a billowing dust ring, then everything settles, is removed and disposed.
// The MapLibre extrusions are hidden by the caller; this draws temporary three.js replicas in their place,
// in the plot's local metric frame (the ThreeLayer origin).
import * as THREE from 'three';
import { BUILDING_PALETTE, type MapTheme } from './buildings';
import { disposeGroup } from './meshes';
import type { OnSiteBuilding } from './collision';
import type { ThreeLayer } from './threeLayer';
import type { XY } from '../geo/local';

export interface DemolitionController {
  play(buildings: OnSiteBuilding[], theme: MapTheme, onComplete?: () => void): void;
  cancel(): void;
}

/** Choreography (seconds). */
const T_RUMBLE = 0.25;
const T_COLLAPSE_END = 1.05;
const T_END = 1.3;
const RUMBLE_AMP = 0.25; // m
const RUMBLE_HZ = 22;
const MIN_RUBBLE = 48;
const MAX_RUBBLE = 96;
const DUST_PER_BUILDING = 18;
const MAX_DUST = 72;
const GRAVITY = 26; // m/s², a bit over g so the short animation reads as heavy
const AMBER = 0xf59e0b;
const FLASH = 0xff7a1a;

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeInCubic = (t: number) => t * t * t;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Small deterministic PRNG so a replay of the same plot looks the same. */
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

interface Replica {
  /** Pivot at the footprint centroid on the ground; scale.z collapses towards the ground. */
  pivot: THREE.Group;
  centre: XY;
  radius: number;
  height: number;
  start: number;
  end: number;
  flash: THREE.Mesh;
  rings: XY[][];
}

interface Particle {
  p: THREE.Vector3;
  v: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  size: number;
  start: number;
}

interface Puff {
  origin: THREE.Vector3;
  dir: THREE.Vector2;
  dist: number;
  rise: number;
  size: number;
  start: number;
}

export function createDemolitionController(three: ThreeLayer): DemolitionController {
  let group: THREE.Group | null = null;
  let raf = 0;

  const cancel = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (group) {
      group.removeFromParent();
      disposeGroup(group);
      group = null;
      three.repaint();
    }
  };

  const play = (buildings: OnSiteBuilding[], theme: MapTheme, onComplete?: () => void) => {
    cancel();
    const valid = buildings.filter((b) => b.rings.some((r) => r.length >= 3 && Math.abs(ringArea(r)) > 0.5));
    if (!valid.length) {
      onComplete?.();
      return;
    }
    const pal = BUILDING_PALETTE[theme];
    const rnd = mulberry32(hashString(valid.map((b) => b.id).join('|')));
    const root = new THREE.Group();
    root.name = 'demolition';
    group = root;

    // ── Replicas ────────────────────────────────────────────────────────────
    const replicas: Replica[] = [];
    const n = valid.length;
    // Stagger the collapses so the last one still ends by T_COLLAPSE_END.
    const stagger = n > 1 ? Math.min(0.12, 0.32 / (n - 1)) : 0;
    const collapseDur = T_COLLAPSE_END - T_RUMBLE - stagger * (n - 1);
    // Collapse the tallest first: it reads as the main event.
    const order = valid.slice().sort((a, b) => b.height - a.height);
    order.forEach((b, i) => {
      const pts = b.rings.flat();
      let cx = 0;
      let cy = 0;
      let A = 0;
      for (const r of b.rings) {
        const a = Math.abs(ringArea(r));
        const c = r.reduce((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]);
        cx += c[0] * a;
        cy += c[1] * a;
        A += a;
      }
      const centre: XY = A > 0 ? [cx / A, cy / A] : pts[0];
      const radius = Math.max(2, ...pts.map((p) => Math.hypot(p[0] - centre[0], p[1] - centre[1])));
      const height = Math.max(2, b.height);
      const base = Math.max(0, Math.min(b.base, height - 1));
      const pivot = new THREE.Group();
      pivot.position.set(centre[0], centre[1], 0);
      const color = b.estimated ? pal.estimated : pal.measured;
      const mat = new THREE.MeshLambertMaterial({
        color,
        emissive: new THREE.Color(AMBER).multiplyScalar(theme === 'dark' ? 0.06 : 0.03),
        transparent: true,
        opacity: b.estimated ? pal.estimatedOpacity : pal.measuredOpacity,
      });
      const edgeMat = new THREE.LineBasicMaterial({ color: AMBER, transparent: true, opacity: 0.85 });
      for (const r of b.rings) {
        if (r.length < 3) continue;
        const ccw = ringArea(r) < 0 ? r.slice().reverse() : r;
        const shape = new THREE.Shape(ccw.map(([x, y]) => new THREE.Vector2(x - centre[0], y - centre[1])));
        const geom = new THREE.ExtrudeGeometry(shape, { depth: height - base, bevelEnabled: false });
        geom.translate(0, 0, base);
        const mesh = new THREE.Mesh(geom, mat);
        mesh.renderOrder = 1;
        pivot.add(mesh);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom, 30), edgeMat);
        edges.renderOrder = 2;
        pivot.add(edges);
      }
      // Warm demolition flash ring around the base.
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
      root.add(pivot, flash);
      const start = T_RUMBLE + stagger * i;
      replicas.push({ pivot, centre, radius, height, start, end: start + collapseDur, flash, rings: b.rings });
    });

    // ── Rubble: instanced cubes thrown outward as each building comes down ───
    const totalArea = replicas.reduce((s, r) => s + r.radius * r.radius, 0);
    const rubbleCount = Math.round(Math.min(MAX_RUBBLE, Math.max(MIN_RUBBLE, 24 * n + totalArea / 40)));
    const rubble: Particle[] = [];
    replicas.forEach((rep, ri) => {
      const share =
        ri === replicas.length - 1 ? rubbleCount - rubble.length : Math.round((rubbleCount * rep.radius * rep.radius) / totalArea);
      for (let k = 0; k < share; k++) {
        // a point inside the footprint (rejection sampling; centroid if unlucky)
        let p: XY = rep.centre;
        for (let tries = 0; tries < 12; tries++) {
          const q: XY = [rep.centre[0] + (rnd() * 2 - 1) * rep.radius, rep.centre[1] + (rnd() * 2 - 1) * rep.radius];
          if (rep.rings.some((r) => pointIn(q, r))) {
            p = q;
            break;
          }
        }
        const out = new THREE.Vector2(p[0] - rep.centre[0], p[1] - rep.centre[1]);
        if (out.lengthSq() < 1e-4) out.set(rnd() - 0.5, rnd() - 0.5);
        out.normalize();
        const speed = 4 + rnd() * 7 + rep.radius * 0.15;
        rubble.push({
          p: new THREE.Vector3(p[0], p[1], rep.height * (0.15 + rnd() * 0.55)),
          v: new THREE.Vector3(out.x * speed, out.y * speed, 2 + rnd() * 6),
          rot: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
          spin: new THREE.Vector3((rnd() - 0.5) * 14, (rnd() - 0.5) * 14, (rnd() - 0.5) * 14),
          size: 0.5 + rnd() * 1.3 + Math.min(1.2, rep.radius * 0.02),
          start: rep.start + (rep.end - rep.start) * (0.05 + rnd() * 0.35),
        });
      }
    });
    const rubbleMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: new THREE.Color(pal.measured).lerp(new THREE.Color(AMBER), 0.18) }),
      rubble.length,
    );
    rubbleMesh.frustumCulled = false;
    rubbleMesh.renderOrder = 1;
    root.add(rubbleMesh);

    // ── Dust: soft puffs rising and spreading outward in a ring ───────────────
    const dustColor = theme === 'dark' ? 0xb9ab97 : 0xd8cdbb;
    const puffs: Puff[] = [];
    const perBuilding = Math.max(8, Math.min(DUST_PER_BUILDING, Math.floor(MAX_DUST / n)));
    for (const rep of replicas) {
      for (let k = 0; k < perBuilding; k++) {
        const ang = (k / perBuilding) * Math.PI * 2 + rnd() * 0.5;
        const dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang));
        puffs.push({
          origin: new THREE.Vector3(rep.centre[0] + dir.x * rep.radius * 0.6, rep.centre[1] + dir.y * rep.radius * 0.6, 0.5),
          dir,
          dist: rep.radius * (0.5 + rnd() * 0.6) + 4,
          rise: 3 + rnd() * Math.min(10, rep.height * 0.25),
          size: Math.max(2.5, rep.radius * (0.28 + rnd() * 0.2)),
          start: rep.start + 0.05 + rnd() * 0.15,
        });
      }
    }
    const dustMat = new THREE.MeshLambertMaterial({
      color: dustColor,
      emissive: new THREE.Color(dustColor).multiplyScalar(0.25),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const dustMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), dustMat, puffs.length);
    dustMesh.frustumCulled = false;
    dustMesh.renderOrder = 5;
    root.add(dustMesh);

    three.root.add(root);

    // ── Frame loop ─────────────────────────────────────────────────────────
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const t0 = performance.now();
    let last = 0;

    const frame = (now: number) => {
      if (group !== root) return; // cancelled
      const t = Math.max(0, (now - t0) / 1000);
      const dt = Math.min(0.05, t - last);
      last = t;

      // Replicas: rumble, then pancake down and sink a little.
      for (const rep of replicas) {
        const c = clamp01((t - rep.start) / (rep.end - rep.start));
        // ±0.25 m decaying to 40 % through the rumble, then dying out over the first half of the collapse.
        const amp = t < rep.start ? RUMBLE_AMP * (1 - 0.6 * clamp01(t / rep.start)) : RUMBLE_AMP * 0.4 * Math.max(0, 1 - 2 * c);
        rep.pivot.position.x = rep.centre[0] + amp * Math.sin(t * Math.PI * 2 * RUMBLE_HZ);
        rep.pivot.position.y = rep.centre[1] + amp * Math.cos(t * Math.PI * 2 * RUMBLE_HZ * 1.37);
        const e = easeInOut(easeInCubic(c) * 0.35 + c * 0.65);
        rep.pivot.scale.z = Math.max(0.02, 1 - 0.98 * e);
        rep.pivot.position.z = -0.6 * e;
        rep.pivot.visible = t < T_END;
        // Flash: quick bright ring that expands and fades through the rumble.
        const f = clamp01(t / (T_RUMBLE + 0.15));
        const fm = rep.flash.material as THREE.MeshBasicMaterial;
        fm.opacity = 0.9 * Math.sin(Math.PI * f) * (1 - f * 0.4);
        const fs = 1 + easeOutCubic(f) * 0.6;
        rep.flash.scale.set(fs, fs, 1);
        rep.flash.visible = f < 1;
      }

      // Rubble: ballistic flight with a bouncy, damped landing; shrinks away as the dust settles.
      const shrink = 1 - clamp01((t - T_COLLAPSE_END) / (T_END - T_COLLAPSE_END));
      rubble.forEach((r, i) => {
        if (t < r.start) {
          rubbleMesh.setMatrixAt(i, hidden);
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
        const grow = clamp01((t - r.start) / 0.08);
        q.setFromEuler(r.rot);
        s.setScalar(r.size * grow * shrink);
        m.compose(r.p, q, s);
        rubbleMesh.setMatrixAt(i, m);
      });
      rubbleMesh.instanceMatrix.needsUpdate = true;

      // Dust: billow outward and up, then fade to nothing by T_END.
      q.identity();
      puffs.forEach((d, i) => {
        const k = clamp01((t - d.start) / (T_END - d.start));
        if (k <= 0) {
          dustMesh.setMatrixAt(i, hidden);
          return;
        }
        const out = easeOutCubic(k);
        pos.set(d.origin.x + d.dir.x * d.dist * out, d.origin.y + d.dir.y * d.dist * out, d.origin.z + d.rise * out);
        const sz = d.size * (0.4 + 1.1 * out);
        s.set(sz, sz, sz * 0.7);
        m.compose(pos, q, s);
        dustMesh.setMatrixAt(i, m);
      });
      dustMesh.instanceMatrix.needsUpdate = true;
      const rise = clamp01((t - T_RUMBLE) / 0.25);
      const settle = 1 - clamp01((t - T_COLLAPSE_END) / (T_END - T_COLLAPSE_END));
      dustMat.opacity = (theme === 'dark' ? 0.32 : 0.42) * easeOutCubic(rise) * settle * settle;

      three.repaint();
      if (t >= T_END) {
        raf = 0;
        root.removeFromParent();
        disposeGroup(root);
        group = null;
        three.repaint();
        onComplete?.();
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  };

  return { play, cancel };
}
