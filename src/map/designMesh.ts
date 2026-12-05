// Concept-design massing: one merged mesh, floors coloured by use, with floor lines.
import * as THREE from 'three';
import earcut from 'earcut';
import type { Design, Floor } from '../engine/designs';
import type { BuildingType } from '../engine/types';

const MAIN: Record<BuildingType, number> = { condo: 0xfdf6ec, hotel: 0xffe3c2, office: 0xd8e9fb };
const PARKING = 0xb9bec5;
const GROUND = 0x8d8577;

function floorColor(f: Floor, type: BuildingType): THREE.Color {
  if (f.use === 'ground') return new THREE.Color(GROUND);
  if (f.use === 'parking') return new THREE.Color(PARKING);
  return new THREE.Color(MAIN[type]);
}

export function designObject(d: Design, type: BuildingType): THREE.Group {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const gap = 0.12; // visible slab joint between floors
  for (const f of d.floors) {
    const c = floorColor(f, type);
    const z0 = f.z0;
    const z1 = f.z1 - gap;
    for (const ring of f.rings) {
      const n = ring.length;
      if (n < 3) continue;
      const tris = earcut(ring.flatMap((p) => p));
      // top
      let o = pos.length / 3;
      for (const p of ring) {
        pos.push(p[0], p[1], z1);
        col.push(c.r, c.g, c.b);
      }
      for (let i = 0; i < tris.length; i += 3) idx.push(o + tris[i], o + tris[i + 1], o + tris[i + 2]);
      // bottom
      o = pos.length / 3;
      for (const p of ring) {
        pos.push(p[0], p[1], z0);
        col.push(c.r, c.g, c.b);
      }
      for (let i = 0; i < tris.length; i += 3) idx.push(o + tris[i], o + tris[i + 2], o + tris[i + 1]);
      // walls
      for (let i = 0; i < n; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        o = pos.length / 3;
        pos.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z1);
        for (let k = 0; k < 4; k++) col.push(c.r * 0.97, c.g * 0.97, c.b * 0.97);
        idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  mesh.renderOrder = 1;
  group.add(mesh);
  const lines = new THREE.LineSegments(
    new THREE.EdgesGeometry(g, 30),
    new THREE.LineBasicMaterial({ color: 0x5c5f66, transparent: true, opacity: 0.55 }),
  );
  group.add(lines);
  return group;
}
