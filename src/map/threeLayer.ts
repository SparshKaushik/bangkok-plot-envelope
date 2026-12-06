// Thin three.js custom layer for MapLibre 6. Shares MapLibre's WebGL2 context and depth
// buffer (renderingMode '3d'), so envelopes are correctly hidden behind real buildings.
// All geometry is built in local metres (x east, y north, z up) around `origin`, and a single
// model matrix maps it into mercator space, which avoids float32 jitter.
import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import type { LngLat } from '../geo/local';
import type { MapTheme } from './buildings';

export class ThreeLayer implements CustomLayerInterface {
  readonly id: string;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  readonly scene = new THREE.Scene();
  /** Root group in local metres. Add meshes here. */
  readonly root = new THREE.Group();
  private camera = new THREE.Camera();
  private renderer: THREE.WebGLRenderer | null = null;
  private gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  private map: MLMap | null = null;
  private model = new THREE.Matrix4();
  private origin: LngLat = [100.5, 13.7];

  private hemi = new THREE.HemisphereLight();
  private sun = new THREE.DirectionalLight();
  private rim = new THREE.DirectionalLight();
  private theme: MapTheme = 'dark';

  constructor(id = 'three-layer') {
    this.id = id;
    this.scene.add(this.root);
    this.sun.position.set(-0.75, -0.6, 0.85);
    this.rim.position.set(0.7, 0.8, 0.45);
    this.scene.add(this.hemi, this.sun, this.rim);
    this.setTheme('dark');
  }

  /**
   * Dark: dusk studio for the dark basemap, a cool slate sky/ground fill, a warm low key light from the
   * south-west and a cool rim from the north-east so facades and slab edges separate.
   * Light: bright daylight studio for the pale basemap, a neutral sky with warm bounce from the ground, a
   * higher white-warm sun and a soft cool rim; lower overall gain so translucent volumes don't wash out.
   * Satellite: crisp midday sun over aerial imagery: a clear-sky fill with a green-grey ground bounce, a
   * high near-white sun and a cool rim, a touch brighter than light so volumes pop off the darker photo.
   */
  setTheme(theme: MapTheme) {
    this.theme = theme;
    if (theme === 'satellite') {
      this.hemi.color.set(0xeef4ff);
      this.hemi.groundColor.set(0x8c8a78);
      this.hemi.intensity = 2.0;
      this.sun.color.set(0xfff6e8);
      this.sun.intensity = 1.9;
      this.sun.position.set(-0.45, -0.6, 1.3);
      this.rim.color.set(0xd6e6ff);
      this.rim.intensity = 0.55;
    } else if (theme === 'light') {
      this.hemi.color.set(0xf4f7fb);
      this.hemi.groundColor.set(0xb8ab98);
      this.hemi.intensity = 1.9;
      this.sun.color.set(0xfff1dc);
      this.sun.intensity = 1.7;
      this.sun.position.set(-0.55, -0.7, 1.15);
      this.rim.color.set(0xcfe0ff);
      this.rim.intensity = 0.45;
    } else {
      this.hemi.color.set(0xb4c6e4);
      this.hemi.groundColor.set(0x1c2230);
      this.hemi.intensity = 1.55;
      this.sun.color.set(0xffd6a8);
      this.sun.intensity = 2.1;
      this.sun.position.set(-0.75, -0.6, 0.85);
      this.rim.color.set(0x8fb4ff);
      this.rim.intensity = 0.75;
    }
    this.map?.triggerRepaint();
  }

  getTheme(): MapTheme {
    return this.theme;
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
    // A basemap swap (`setStyle(..., { diff: false })`) drops custom layers without calling onRemove; the
    // layer is then added again on the same context, so keep the renderer and its uploaded buffers.
    if (!this.renderer || this.gl !== gl) {
      this.renderer?.dispose();
      this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
      this.renderer.autoClear = false;
      this.gl = gl;
    }
    this.updateModel();
  }

  onRemove() {
    this.renderer?.dispose();
    this.renderer = null;
    this.gl = null;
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
