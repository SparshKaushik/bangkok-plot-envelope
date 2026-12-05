// three.js mesh builders. Input polygons are in local metres (x east, y north); z is up.
import * as THREE from 'three';
import type { XY } from '../geo/local';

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
