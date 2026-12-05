// three.js meshes for envelopes: lifted roof regions (earcut) + boundary walls, translucent with crisp edges.
import * as THREE from 'three';
import earcut from 'earcut';
import type { Envelope } from '../engine/envelope';
import { planeZ } from '../engine/envelope';
import { pointInRing, type XY } from '../geo/local';

function onFootprintBoundary(env: Envelope, a: XY, b: XY): boolean {
  // midpoint nudged to the right of a→b (outside for a CCW ring)
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return false;
  const m: XY = [(a[0] + b[0]) / 2 + (dy / L) * 0.02, (a[1] + b[1]) / 2 - (dx / L) * 0.02];
  return !env.footprint.some((r) => pointInRing(m, r));
}

export function envelopeGeometry(env: Envelope): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const reg of env.regions) {
    const ring = reg.ring;
    const o = pos.length / 3;
    for (const p of ring) pos.push(p[0], p[1], planeZ(reg.plane, p));
    const tris = earcut(ring.flatMap((p) => p));
    for (let i = 0; i < tris.length; i += 3) idx.push(o + tris[i], o + tris[i + 1], o + tris[i + 2]);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (!onFootprintBoundary(env, a, b)) continue;
      const ha = planeZ(reg.plane, a);
      const hb = planeZ(reg.plane, b);
      const w = pos.length / 3;
      pos.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], hb, a[0], a[1], ha);
      idx.push(w, w + 1, w + 2, w, w + 2, w + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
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

export function envelopeObject(env: Envelope, style: EnvelopeStyle): THREE.Group {
  const group = new THREE.Group();
  const geom = envelopeGeometry(env);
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
    }),
  );
  mesh.renderOrder = 2;
  group.add(mesh);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geom, 25),
    new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.92 }),
  );
  edges.renderOrder = 3;
  group.add(edges);
  // setback footprint on the ground, dashed
  for (const r of env.footprint) {
    const g = new THREE.BufferGeometry().setFromPoints(r.map((p) => new THREE.Vector3(p[0], p[1], 0.15)));
    const line = new THREE.LineLoop(g, new THREE.LineDashedMaterial({ color: edgeColor, dashSize: 1.4, gapSize: 0.8, transparent: true, opacity: 0.95 }));
    line.computeLineDistances();
    group.add(line);
  }
  return group;
}
