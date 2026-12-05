// Thin three.js custom layer for MapLibre 6. Shares MapLibre's WebGL2 context and depth
// buffer (renderingMode '3d'), so envelopes are correctly hidden behind real buildings.
// All geometry is built in local metres (x east, y north, z up) around `origin`, and a single
// model matrix maps it into mercator space, which avoids float32 jitter.
import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';

export class ThreeLayer implements CustomLayerInterface {
  readonly id: string;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  readonly scene = new THREE.Scene();
  /** Root group in local metres. Add meshes here. */
  readonly root = new THREE.Group();
  private camera = new THREE.Camera();
  private renderer: THREE.WebGLRenderer | null = null;
  private map: MLMap | null = null;
  private model = new THREE.Matrix4();
  private origin: LngLat = [100.5, 13.7];

  constructor(id = 'three-layer') {
    this.id = id;
    this.scene.add(this.root);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.2);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-0.5, -0.8, 1.2); // light from the south-east, high sun
    this.scene.add(sun);
  }

  setOrigin(origin: LngLat) {
    this.origin = origin;
    this.updateModel();
    this.map?.triggerRepaint();
  }

  getOrigin(): LngLat {
    return this.origin;
  }

  private updateModel() {
    const mc = MercatorCoordinate.fromLngLat(this.origin, 0);
    const s = mc.meterInMercatorCoordinateUnits();
    // local y (north) -> mercator -y (mercator y grows southward)
    this.model.makeTranslation(mc.x, mc.y, mc.z).scale(new THREE.Vector3(s, -s, s));
  }

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
    this.renderer.autoClear = false;
    this.updateModel();
  }

  onRemove() {
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }

  render(_gl: WebGL2RenderingContext | WebGLRenderingContext, options: CustomRenderMethodInput) {
    if (!this.renderer) return;
    const m = new THREE.Matrix4().fromArray(options.defaultProjectionData.mainMatrix as unknown as number[]);
    this.camera.projectionMatrix = m.multiply(this.model);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    this.renderer.resetState();
  }

  repaint() {
    this.map?.triggerRepaint();
  }
}
