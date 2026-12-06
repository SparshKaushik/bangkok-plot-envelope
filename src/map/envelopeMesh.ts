// three.js meshes for envelopes: lifted roof regions (earcut) + boundary walls, translucent with crisp edges.
// Optionally clipped at a visual cap height: the theoretical 2:1 plane of a wide road can reach 150-200 m,
// far above the massing being inspected, so the volume is cut open there with a dashed "continues" rim.
import * as THREE from 'three';
import earcut from 'earcut';
import { FillRule, intersectD, unionD } from 'clipper2-ts';
import type { Envelope, Plane } from '../engine/envelope';
import { fromPath, planeZ, toPath } from '../engine/envelope';
import { pointInRing, signedArea, type XY } from '../geo/local';

function onFootprintBoundary(env: Envelope, a: XY, b: XY): boolean {
  // midpoint nudged to the right of a→b (outside for a CCW ring)
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return false;
  const m: XY = [(a[0] + b[0]) / 2 + (dy / L) * 0.02, (a[1] + b[1]) / 2 - (dx / L) * 0.02];
  return !env.footprint.some((r) => pointInRing(m, r));
}

const PREC = 3; // mm

/** Part of `ring` where the plane is at most (`below`) or at least (`!below`) `capZ`. */
function clipRingToPlane(ring: XY[], plane: Plane, capZ: number, below: boolean): XY[][] {
  const zs = ring.map((p) => planeZ(plane, p));
  if (below ? Math.max(...zs) <= capZ : Math.min(...zs) >= capZ) return [ring];
  if (below ? Math.min(...zs) >= capZ : Math.max(...zs) <= capZ) return [];
  // The half-plane {a·x + b·y + c ≤ capZ} (or ≥) cut to the ring's bbox: Sutherland–Hodgman on a convex box.
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const m = 1;
  let poly: XY[] = [
    [Math.min(...xs) - m, Math.min(...ys) - m],
    [Math.max(...xs) + m, Math.min(...ys) - m],
    [Math.max(...xs) + m, Math.max(...ys) + m],
    [Math.min(...xs) - m, Math.max(...ys) + m],
  ];
  const f = (p: XY) => (below ? 1 : -1) * (planeZ(plane, p) - capZ); // ≤ 0 keeps
  const out: XY[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa <= 0) out.push(a);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  poly = out;
  if (poly.length < 3) return [];
  return intersectD([toPath(ring)], [toPath(poly)], FillRule.NonZero, PREC)
    .map(fromPath)
    .filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 1e-4)
    .map((r) => (signedArea(r) < 0 ? r.reverse() : r));
}

/** Push a polygon (outer ring + holes) lying in `plane`, triangulated with earcut. */
function pushRoof(pos: number[], idx: number[], rings: XY[][], plane: Plane) {
  const outers = rings.filter((r) => signedArea(r) > 0);
  const holes = rings.filter((r) => signedArea(r) < 0);
  for (const outer of outers) {
    const mine = holes.filter((h) => pointInRing(h[0], outer));
    const flat = [outer, ...mine];
    const o = pos.length / 3;
    const coords: number[] = [];
    const holeIdx: number[] = [];
    for (const r of flat) {
      if (r !== outer) holeIdx.push(coords.length / 2);
      for (const p of r) {
        coords.push(p[0], p[1]);
        pos.push(p[0], p[1], planeZ(plane, p));
      }
    }
    const tris = earcut(coords, holeIdx.length ? holeIdx : undefined);
    for (let i = 0; i < tris.length; i += 3) idx.push(o + tris[i], o + tris[i + 1], o + tris[i + 2]);
  }
}

/** Boundary wall a→b from the ground up to the plane, its top clamped at `capZ`. */
function pushWall(pos: number[], idx: number[], a: XY, b: XY, ha: number, hb: number, capZ: number) {
  const top: [number, number, number][] = [];
  if ((ha - capZ) * (hb - capZ) < 0) {
    const t = (capZ - ha) / (hb - ha);
    top.push(
      [a[0], a[1], Math.min(ha, capZ)],
      [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), capZ],
      [b[0], b[1], Math.min(hb, capZ)],
    );
  } else top.push([a[0], a[1], Math.min(ha, capZ)], [b[0], b[1], Math.min(hb, capZ)]);
  // Quad strip between the ground line and the (possibly kinked) top line.
  const w = pos.length / 3;
  for (const [x, y, z] of top) pos.push(x, y, 0, x, y, z);
  for (let i = 0; i + 1 < top.length; i++) {
    const g0 = w + 2 * i;
    const t0 = g0 + 1;
    const g1 = g0 + 2;
    const t1 = g0 + 3;
    idx.push(g0, g1, t1, g0, t1, t0);
  }
}

/**
 * Envelope surfaces: the roof planes over each region plus vertical walls on the footprint boundary.
 * With `capZ`, everything above it is cut away and left open (no lid).
 */
export function envelopeGeometry(env: Envelope, capZ = Infinity): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const capped = Number.isFinite(capZ);
  for (const reg of env.regions) {
    const ring = reg.ring;
    if (capped) {
      const kept = clipRingToPlane(ring, reg.plane, capZ, true);
      if (kept.length) pushRoof(pos, idx, kept, reg.plane);
    } else pushRoof(pos, idx, [ring], reg.plane);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!onFootprintBoundary(env, a, b)) continue;
      pushWall(pos, idx, a, b, planeZ(reg.plane, a), planeZ(reg.plane, b), capZ);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Outline (at `capZ`) of where the envelope is cut open: the union of every region's part above the cap. */
export function capOpeningRings(env: Envelope, capZ: number): XY[][] {
  const above = env.regions.flatMap((reg) => clipRingToPlane(reg.ring, reg.plane, capZ, false));
  if (!above.length) return [];
  return unionD(above.map(toPath), FillRule.NonZero, PREC)
    .map(fromPath)
    .filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 0.05);
}

export interface EnvelopeStyle {
  color: number;
  opacity: number;
  edgeColor: number;
}

/** Lift a colour to a vivid, light tone that reads as a crisp line on the dark basemap. */
function vivid(hex: number, minL: number): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return c.setHSL(hsl.h, Math.max(hsl.s, 0.72), Math.max(hsl.l, minL));
}

export interface EnvelopeOptions {
  /**
   * Visual ceiling (m). When the envelope rises above it, the volume is drawn only up to here, open at
   * the top, with a dashed rim marking that the allowed envelope continues higher. Omit for the full
   * legal envelope.
   */
  visualCapZ?: number;
}

/** Fade the volume towards the cap so the cut reads as "open sky", not a solid lid. RGBA, white tint. */
function capFadeColors(geom: THREE.BufferGeometry, capZ: number): THREE.BufferAttribute {
  const p = geom.getAttribute('position');
  const col = new Float32Array(p.count * 4);
  const fadeFrom = capZ * 0.55;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    const t = Math.min(1, Math.max(0, (z - fadeFrom) / Math.max(1, capZ - fadeFrom)));
    col.set([1, 1, 1, 1 - 0.65 * t * t * (3 - 2 * t)], i * 4);
  }
  return new THREE.BufferAttribute(col, 4);
}

/** Drop edge segments lying in the cap plane: the dashed rim draws those, the solid edges would hide it. */
function withoutCapEdges(edges: THREE.BufferGeometry, capZ: number): THREE.BufferGeometry {
  const p = edges.getAttribute('position');
  const keep: number[] = [];
  for (let i = 0; i + 1 < p.count; i += 2) {
    if (Math.abs(p.getZ(i) - capZ) < 1e-3 && Math.abs(p.getZ(i + 1) - capZ) < 1e-3) continue;
    keep.push(p.getX(i), p.getY(i), p.getZ(i), p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
  }
  edges.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
  return g;
}

export function envelopeObject(env: Envelope, style: EnvelopeStyle, opts?: EnvelopeOptions): THREE.Group {
  const group = new THREE.Group();
  const cap = opts?.visualCapZ;
  const capped = cap != null && Number.isFinite(cap) && cap > 0 && env.maxHeight > cap;
  const geom = envelopeGeometry(env, capped ? cap : Infinity);
  if (capped) geom.setAttribute('color', capFadeColors(geom, cap));
  const edgeColor = vivid(style.edgeColor, 0.64);
  const mesh = new THREE.Mesh(
    geom,
    new THREE.MeshLambertMaterial({
      color: style.color,
      // a little self-glow keeps the translucent volume vivid under the dim dusk lighting
      emissive: new THREE.Color(style.color).multiplyScalar(0.35),
      transparent: true,
      opacity: style.opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      vertexColors: capped,
    }),
  );
  mesh.renderOrder = 2;
  group.add(mesh);
  let edgeGeom = new THREE.EdgesGeometry(geom, 25) as THREE.BufferGeometry;
  if (capped) edgeGeom = withoutCapEdges(edgeGeom, cap);
  const edges = new THREE.LineSegments(edgeGeom, new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.92 }));
  edges.renderOrder = 3;
  group.add(edges);
  // setback footprint on the ground, dashed
  for (const r of env.footprint) {
    const g = new THREE.BufferGeometry().setFromPoints(r.map((p) => new THREE.Vector3(p[0], p[1], 0.15)));
    const line = new THREE.LineLoop(
      g,
      new THREE.LineDashedMaterial({ color: edgeColor, dashSize: 1.4, gapSize: 0.8, transparent: true, opacity: 0.95 }),
    );
    line.computeLineDistances();
    group.add(line);
  }
  if (capped) {
    // "Open sky above": a subtle, longer-dashed rim where the volume is cut, in a cooler tint of the edge colour.
    const rimColor = edgeColor.clone().lerp(new THREE.Color(0x67e8f9), 0.35);
    for (const r of capOpeningRings(env, cap)) {
      const g = new THREE.BufferGeometry().setFromPoints(r.map((p) => new THREE.Vector3(p[0], p[1], cap)));
      const line = new THREE.LineLoop(
        g,
        new THREE.LineDashedMaterial({ color: rimColor, dashSize: 2.2, gapSize: 1.6, transparent: true, opacity: 0.6, depthWrite: false }),
      );
      line.computeLineDistances();
      line.renderOrder = 3;
      group.add(line);
    }
  }
  group.userData.visualCapZ = capped ? cap : null;
  return group;
}
