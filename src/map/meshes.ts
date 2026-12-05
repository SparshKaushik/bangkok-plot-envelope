// three.js mesh builders. Input polygons are in local metres (x east, y north); z is up.
import * as THREE from 'three';
import earcut from 'earcut';
import type { XY } from '../geo/local';

/** Vertical prism over a simple ring (open, any winding) from z0 to z1. */
export function prismGeometry(ring: XY[], z0: number, z1: number): THREE.BufferGeometry {
  const n = ring.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const flat = ring.flatMap((p) => p);
  const tris = earcut(flat);
  // top
  for (const p of ring) pos.push(p[0], p[1], z1);
  for (let i = 0; i < tris.length; i += 3) idx.push(tris[i], tris[i + 1], tris[i + 2]);
  // bottom
  const bo = pos.length / 3;
  for (const p of ring) pos.push(p[0], p[1], z0);
  for (let i = 0; i < tris.length; i += 3) idx.push(bo + tris[i], bo + tris[i + 2], bo + tris[i + 1]);
  // walls (separate verts for flat shading)
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const o = pos.length / 3;
    pos.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z1);
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Closed outline at height z as a line loop. */
export function outline(ring: XY[], z: number, color: number, opacity = 1): THREE.LineLoop {
  const g = new THREE.BufferGeometry().setFromPoints(ring.map((p) => new THREE.Vector3(p[0], p[1], z)));
  return new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
