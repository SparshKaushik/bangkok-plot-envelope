// three.js mesh builders. Input polygons are in local metres (x east, y north); z is up.
import * as THREE from 'three';
import type { XY } from '../geo/local';

export function outline(ring: XY[], z: number, color: number, opacity = 1): THREE.LineLoop {
  const g = new THREE.BufferGeometry().setFromPoints(ring.map((p) => new THREE.Vector3(p[0], p[1], z)));
  return new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
}

const TEXTURE_SLOTS = ['map', 'roughnessMap', 'emissiveMap', 'alphaMap', 'normalMap', 'bumpMap'] as const;

/** Is this material / texture shared through a cache (`userData.shared`)? Those outlive any one group. */
const isShared = (x: { userData?: Record<string, unknown> } | null | undefined) => !!x?.userData?.shared;

function disposeMaterial(mat: THREE.Material) {
  if (isShared(mat)) return;
  const slots = mat as unknown as Record<string, THREE.Texture | null | undefined>;
  for (const k of TEXTURE_SLOTS) {
    const tex = slots[k];
    if (tex && !isShared(tex)) tex.dispose();
  }
  mat.dispose();
}

/** Free GPU resources of everything under `g`, except cached shared materials and textures. */
export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}
