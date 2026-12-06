import { describe, expect, it } from 'bun:test';
import * as THREE from 'three';
import { buildPlot } from '../geo/plot';
import type { LngLat } from '../geo/local';
import {
  BLIND_SETTLE_MS,
  CLICK_MAX_MS,
  CLICK_SLOP_PX,
  EARTH_RADIUS,
  FLY_SETTLE_MS,
  IMAGERY_SETTLE_MS,
  MAX_VFOV,
  MIN_VFOV,
  NAV_INTENT_MS,
  NO_MOVE_SETTLE_MS,
  SETTLE_MIN_FRAMES,
  STREET_NEAR_OFFSET,
  STREET_QUERY_OFFSET,
  STREET_VIEW_EYE_HEIGHT,
  STREET_VIEW_MAX_VFOV,
  STREET_VIEW_MAX_ZOOM,
  STREET_VIEW_MIN_VFOV,
  STREET_VIEW_MIN_ZOOM,
  TRANSITION_MAX_MS,
  VIEWPOINT_REQUERY_M,
  alignmentShift,
  applyStreetViewPov,
  bearingDeg,
  distanceMeters,
  distanceToRings,
  frontageEdge,
  isClick,
  isMoveStep,
  latLngOffsetMeters,
  nearSideOffset,
  panoramaSettled,
  parseStreetViewTileUrl,
  pickInitialStreetPoint,
  pickNearSideViewpoint,
  pointSegmentDistance,
  povDirection,
  sameViewpoint,
  streetViewEffectiveZoom,
  streetViewFocalPx,
  streetViewFov,
  streetViewHorizontalFovDeg,
  streetViewUrl,
  streetViewVerticalFovDeg,
} from './streetViewMath';

const DEG = Math.PI / 180;
const BKK: LngLat = [100.5018, 13.7563]; // Bangkok
const mPerDegLat = EARTH_RADIUS * DEG;

/** World point -> NDC through the camera's own matrices (view, then projection + w divide). */
function toNdc(camera: THREE.PerspectiveCamera, x: number, y: number, z: number) {
  const v = new THREE.Vector4(x, y, z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  return { x: v.x / v.w, y: v.y / v.w, z: v.z / v.w, w: v.w };
}

function svCamera(heading: number, pitch = 0, zoom = 1, aspect = 16 / 9, offset = 0) {
  const cam = new THREE.PerspectiveCamera(60, aspect, 0.5, 5000);
  cam.position.set(0, 0, STREET_VIEW_EYE_HEIGHT);
  applyStreetViewPov(cam, heading, pitch, zoom, aspect, offset);
  return cam;
}

/** World point -> CSS pixel on a W x H viewport (y down), or null when behind the camera. */
function toPx(camera: THREE.PerspectiveCamera, W: number, H: number, x: number, y: number, z: number) {
  const n = toNdc(camera, x, y, z);
  if (n.w <= 0) return null;
  return [((n.x + 1) / 2) * W, ((1 - n.y) / 2) * H] as const;
}

describe('latLngOffsetMeters', () => {
  it('is zero at the origin', () => {
    expect(latLngOffsetMeters(BKK, BKK)).toEqual([0, 0]);
  });
  it('maps lat delta to north metres and lng delta to cos(lat)-scaled east metres', () => {
    const [x, y] = latLngOffsetMeters(BKK, [BKK[0], BKK[1] + 0.001]);
    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(0.001 * mPerDegLat, 6); // ~111.2 m
    const [x2, y2] = latLngOffsetMeters(BKK, [BKK[0] + 0.001, BKK[1]]);
    expect(y2).toBeCloseTo(0, 9);
    expect(x2).toBeCloseTo(0.001 * mPerDegLat * Math.cos(BKK[1] * DEG), 6); // ~108.0 m at 13.76°N
    expect(x2).toBeGreaterThan(107.9);
    expect(x2).toBeLessThan(108.1);
  });
  it('is antisymmetric to well under a millimetre at plot scale', () => {
    const t: LngLat = [BKK[0] + 0.0007, BKK[1] - 0.0004];
    const a = latLngOffsetMeters(BKK, t);
    const b = latLngOffsetMeters(t, BKK);
    expect(a[0] + b[0]).toBeCloseTo(0, 3);
    expect(a[1] + b[1]).toBeCloseTo(0, 6);
  });
});

describe('bearingDeg', () => {
  const d = 0.001;
  it.each([
    [[0, d], 0],
    [[d, 0], 90],
    [[0, -d], 180],
    [[-d, 0], 270],
  ] as const)('cardinal offset %j -> %d°', (off, want) => {
    expect(bearingDeg(BKK, [BKK[0] + off[0], BKK[1] + off[1]])).toBeCloseTo(want, 3);
  });
  it('agrees with the local metric frame for a diagonal', () => {
    const t: LngLat = [BKK[0] + 0.0003, BKK[1] + 0.0002];
    const [x, y] = latLngOffsetMeters(BKK, t);
    expect(bearingDeg(BKK, t)).toBeCloseTo((Math.atan2(x, y) / DEG + 360) % 360, 2);
  });
  it('stays in [0, 360)', () => {
    const b = bearingDeg(BKK, [BKK[0] - 1e-6, BKK[1] + 0.01]);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(360);
    expect(bearingDeg(BKK, BKK)).toBe(0);
  });
});

/**
 * Focal lengths (CSS px) decomposed from Google's live WebGL Street View model-view-projection
 * uniform in Chromium, Dec 2026 (desktop UA unless noted). [width, height, zoom, f].
 * z5 is requested 5 — Google clamps it to 4.
 */
const MEASURED: [number, number, number, number][] = [
  [1440, 900, 0, 450.0],
  [1440, 900, 0.25, 450.0],
  [1440, 900, 0.5, 509.12],
  [1440, 900, 0.75, 605.45],
  [1440, 900, 0.94, 690.67],
  [1440, 900, 1, 720.0],
  [1440, 900, 1.25, 856.23],
  [1440, 900, 1.5, 1018.23],
  [1440, 900, 2, 1440.0],
  [1440, 900, 2.5, 2036.47],
  [1440, 900, 3, 2880.0],
  [1440, 900, 4, 3418.09],
  [1440, 900, 5, 3418.09],
  [1280, 720, 0, 360.0],
  [1280, 720, 0.25, 380.55],
  [1280, 720, 0.75, 538.17],
  [1280, 720, 1, 640.0],
  [1280, 720, 2, 1280.0],
  [1280, 720, 3, 2560.0],
  [1280, 720, 4, 2734.47],
  [800, 1200, 0, 600.0],
  [800, 1200, 1.5, 600.0],
  [800, 1200, 2, 800.0],
  [800, 1200, 2.5, 1131.37],
  [800, 1200, 4, 3200.0],
  // portrait phone (DPR 1 desktop UA and DPR 3 mobile UA gave identical CSS-px focal lengths)
  [390, 844, 0, 422.0],
  [390, 844, 1, 422.0],
  [390, 844, 2, 422.0],
  [390, 844, 2.5, 551.54],
  [390, 844, 3, 780.0],
  [390, 844, 4, 1560.0],
  // landscape phone, DPR 3 mobile UA
  [844, 390, 0, 211.0],
  [844, 390, 0.5, 298.4],
  [844, 390, 1, 422.0],
  [844, 390, 2, 844.0],
  [844, 390, 3, 1481.17],
];

describe('Street View projection (measured from Google’s live WebGL MVP matrix)', () => {
  it.each(MEASURED)('%i x %i at zoom %d: focal length %d px', (W, H, zoom, f) => {
    expect(Math.abs(streetViewFocalPx(zoom, W, H) - f)).toBeLessThan(0.01);
  });

  it('a three.js camera from applyStreetViewPov projects with exactly that focal length', () => {
    // A point θ off the view axis must land f·tanθ px from the centre — horizontally and vertically.
    for (const [W, H, zoom, f] of MEASURED) {
      const cam = svCamera(0, 0, zoom, W / H);
      const eye = STREET_VIEW_EYE_HEIGHT;
      for (const deg of [5, 12, 20]) {
        const t = Math.tan(deg * DEG);
        const right = toPx(cam, W, H, 100 * t, 100, eye)!;
        expect(Math.abs(right[0] - (W / 2 + f * t))).toBeLessThan(0.02);
        expect(Math.abs(right[1] - H / 2)).toBeLessThan(0.02);
        const up = toPx(cam, W, H, 0, 100, eye + 100 * t)!;
        expect(Math.abs(up[1] - (H / 2 - f * t))).toBeLessThan(0.02);
      }
    }
  });

  it('is width-anchored: tan(hFov/2) = 2^(1 - zoom) until the vertical clamp binds', () => {
    expect(streetViewHorizontalFovDeg(1, 1440 / 900)).toBeCloseTo(90, 9);
    expect(streetViewHorizontalFovDeg(2, 1440 / 900)).toBeCloseTo((2 * Math.atan(0.5)) / DEG, 9); // 53.13°
    expect(streetViewHorizontalFovDeg(0, 844 / 390)).toBeCloseTo((2 * Math.atan(2)) / DEG, 9); // 126.87°: no clamp
    expect(streetViewVerticalFovDeg(1, 1440 / 900)).toBeCloseTo(64.01, 2); // measured 64.011°
  });

  it('clamps the vertical FOV to [15°, 90°] — the floor the old 0.94-zoom law got wrong', () => {
    expect(STREET_VIEW_MAX_VFOV).toBe(90);
    expect(STREET_VIEW_MIN_VFOV).toBe(15);
    expect(MAX_VFOV).toBe(90);
    expect(MIN_VFOV).toBe(15);
    // 1440x900 zoom 0: vFov 90°, hFov 115.99° (the old law froze it at 66° / 92.4°)
    expect(streetViewVerticalFovDeg(0, 1.6)).toBeCloseTo(90, 9);
    expect(streetViewHorizontalFovDeg(0, 1.6)).toBeCloseTo(115.989, 2);
    // 1440x900 zoom 4: vFov 15° (measured), not 8.9°
    expect(streetViewVerticalFovDeg(4, 1.6)).toBeCloseTo(15, 9);
    // portrait phone: zoom does nothing until ~2.1, then narrows
    const phone = 390 / 844;
    expect(streetViewVerticalFovDeg(0, phone)).toBeCloseTo(90, 9);
    expect(streetViewVerticalFovDeg(2, phone)).toBeCloseTo(90, 9);
    expect(streetViewVerticalFovDeg(3, phone)).toBeCloseTo(56.829, 2);
  });

  it('clamps zoom to [0, 4] and survives bad input', () => {
    expect(STREET_VIEW_MIN_ZOOM).toBe(0);
    expect(STREET_VIEW_MAX_ZOOM).toBe(4);
    expect(streetViewEffectiveZoom(-3)).toBe(0);
    expect(streetViewEffectiveZoom(9)).toBe(4);
    expect(streetViewEffectiveZoom(NaN)).toBe(1);
    expect(streetViewEffectiveZoom(1.37)).toBe(1.37);
    expect(streetViewFocalPx(NaN, 1440, 900)).toBeCloseTo(720, 9);
    expect(streetViewVerticalFovDeg(1, NaN)).toBeCloseTo(90, 9); // aspect 1
    expect(streetViewVerticalFovDeg(1, -3)).toBeCloseTo(90, 9);
    expect(Number.isFinite(streetViewFocalPx(1, 0, 0))).toBe(true);
  });

  it('hFov and vFov agree with three.js aspect for both orientations', () => {
    for (const a of [1.6, 16 / 9, 0.8, 390 / 844, 844 / 390]) {
      for (const z of [0, 0.5, 1, 2.5, 4]) {
        const { hFovDeg, vFovDeg } = streetViewFov(z, a);
        expect(Math.tan((hFovDeg / 2) * DEG)).toBeCloseTo(Math.tan((vFovDeg / 2) * DEG) * a, 9);
      }
    }
  });

  it('narrows monotonically (non-increasing) as zoom increases, continuously', () => {
    for (const a of [1.6, 1, 390 / 844, 844 / 390]) {
      let prev = Infinity;
      for (let z = -1; z <= 5; z += 0.05) {
        const v = streetViewVerticalFovDeg(z, a);
        expect(v).toBeLessThanOrEqual(prev + 1e-12);
        if (prev !== Infinity) expect(prev - v).toBeLessThan(3); // no jumps
        prev = v;
      }
    }
  });
});

describe('spinning in place keeps a world point pixel-locked', () => {
  // Google draws direction d at  centre + f·(x_cam, -y_cam) / z_cam  with the POV's yaw-then-pitch
  // camera (no roll). The overlay must put the same world point on the same pixel for every POV.
  const googlePx = (W: number, H: number, zoom: number, heading: number, pitch: number, d: number[]) => {
    const f = streetViewFocalPx(zoom, W, H);
    const fwd = povDirection(heading, pitch);
    const h = heading * DEG;
    const right = [Math.cos(h), -Math.sin(h), 0];
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const zc = dot(fwd, d);
    return [W / 2 + (f * dot(right, d)) / zc, H / 2 - (f * dot(up, d)) / zc];
  };
  const corner = [-18, 34, 41]; // a tower corner 18 m left, 34 m ahead, 41 m up from the road, metres

  it.each([
    [1440, 900],
    [1280, 720],
    [390, 844],
  ])('%i x %i: heading -30..+30, pitch 0..20, zoom 0..3', (W, H) => {
    const eye = STREET_VIEW_EYE_HEIGHT;
    const d = [corner[0], corner[1], corner[2] - eye];
    for (const zoom of [0, 0.5, 1, 2, 3])
      for (const dh of [-30, -10, 0, 10, 30])
        for (const pitch of [0, 10, 20]) {
          const heading = 330 + dh;
          const cam = svCamera(heading, pitch, zoom, W / H);
          const ours = toPx(cam, W, H, corner[0], corner[1], corner[2]);
          const theirs = googlePx(W, H, zoom, heading, pitch, d);
          expect(ours).not.toBeNull();
          expect(Math.hypot(ours![0] - theirs[0], ours![1] - theirs[1])).toBeLessThan(0.01);
        }
  });
});

describe('povDirection (+X east, +Y north, +Z up)', () => {
  const close = (v: number[], w: number[]) => v.forEach((c, i) => expect(c).toBeCloseTo(w[i], 12));
  it('heading 0 looks north', () => close(povDirection(0, 0), [0, 1, 0]));
  it('heading 90 looks east', () => close(povDirection(90, 0), [1, 0, 0]));
  it('heading 180 looks south', () => close(povDirection(180, 0), [0, -1, 0]));
  it('heading 270 looks west', () => close(povDirection(270, 0), [-1, 0, 0]));
  it('pitch +90 looks straight up', () => close(povDirection(37, 90), [0, 0, 1]));
  it('pitch -90 looks straight down', () => close(povDirection(37, -90), [0, 0, -1]));
  it('is a unit vector', () => {
    const [x, y, z] = povDirection(123.4, -17);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
  });
});

describe('applyStreetViewPov projection (handedness proof)', () => {
  const eye = STREET_VIEW_EYE_HEIGHT;

  it('uses Z-up and puts the look target at the screen centre', () => {
    const cam = svCamera(0);
    expect(cam.up.toArray()).toEqual([0, 0, 1]);
    const c = toNdc(cam, 0, 100, eye);
    expect(c.x).toBeCloseTo(0, 9);
    expect(c.y).toBeCloseTo(0, 9);
    expect(c.w).toBeGreaterThan(0); // in front
  });

  it('facing north: east is right, west is left, above eye is up, below is down', () => {
    const cam = svCamera(0);
    expect(toNdc(cam, 10, 50, eye).x).toBeGreaterThan(0);
    expect(toNdc(cam, -10, 50, eye).x).toBeLessThan(0);
    expect(toNdc(cam, 0, 50, eye + 20).y).toBeGreaterThan(0);
    expect(toNdc(cam, 0, 50, 0).y).toBeLessThan(0); // ground ahead sits below the horizon
    expect(toNdc(cam, 0, -50, eye).w).toBeLessThan(0); // south is behind the camera
  });

  it('facing east: north is left, south is right', () => {
    const cam = svCamera(90);
    expect(toNdc(cam, 50, 10, eye).x).toBeLessThan(0);
    expect(toNdc(cam, 50, -10, eye).x).toBeGreaterThan(0);
    expect(toNdc(cam, 50, 0, eye + 5).y).toBeGreaterThan(0);
    expect(toNdc(cam, 50, 0, eye).x).toBeCloseTo(0, 9);
  });

  it('facing south: east is left (mirror of facing north)', () => {
    const cam = svCamera(180);
    expect(toNdc(cam, 10, -50, eye).x).toBeLessThan(0);
    expect(toNdc(cam, -10, -50, eye).x).toBeGreaterThan(0);
  });

  it('positive pitch tilts the view up: a point at eye level drops below centre', () => {
    const cam = svCamera(0, 20);
    expect(toNdc(cam, 0, 50, eye).y).toBeLessThan(0);
    const up = povDirection(0, 20);
    expect(toNdc(cam, up[0] * 50, up[1] * 50, eye + up[2] * 50).y).toBeCloseTo(0, 9);
  });

  it('the horizontal FOV edge lands exactly on NDC x = ±1 (aspect-correct)', () => {
    for (const [zoom, aspect] of [
      [1, 16 / 9],
      [2, 4 / 3],
      [0.5, 2],
    ]) {
      const cam = svCamera(0, 0, zoom, aspect);
      const half = (streetViewHorizontalFovDeg(zoom, aspect) / 2) * DEG;
      const d = 100;
      expect(toNdc(cam, d * Math.tan(half), d, eye).x).toBeCloseTo(1, 6);
      expect(toNdc(cam, -d * Math.tan(half), d, eye).x).toBeCloseTo(-1, 6);
    }
  });

  it('landscape 1440x900 zoom 1: 45° off-axis hits x = ±1, 32° up/down hits y = ±1', () => {
    const aspect = 1440 / 900;
    const cam = svCamera(0, 0, 1, aspect);
    const d = 100;
    expect(toNdc(cam, d, d, eye).x).toBeCloseTo(1, 6);
    expect(toNdc(cam, -d, d, eye).x).toBeCloseTo(-1, 6);
    const tanV = 1 / aspect; // tan(vFov / 2)
    expect(toNdc(cam, 0, d, eye + d * tanV).y).toBeCloseTo(1, 6);
    expect(toNdc(cam, 0, d, eye - d * tanV).y).toBeCloseTo(-1, 6);
  });

  it.each([
    ['720x900', 720 / 900],
    ['390x844', 390 / 844],
  ])('portrait %s zoom 1: 45° up/down hits y = ±1, 45° sideways is OFF screen', (_name, aspect) => {
    const cam = svCamera(0, 0, 1, aspect);
    const d = 100;
    expect(toNdc(cam, 0, d, eye + d).y).toBeCloseTo(1, 6);
    expect(toNdc(cam, 0, d, eye - d).y).toBeCloseTo(-1, 6);
    expect(toNdc(cam, d * aspect, d, eye).x).toBeCloseTo(1, 6);
    expect(toNdc(cam, -d * aspect, d, eye).x).toBeCloseTo(-1, 6);
    expect(Math.abs(toNdc(cam, d, d, eye).x)).toBeGreaterThan(1);
  });

  it('portrait: the road at the building base projects where Google draws it (no float)', () => {
    // 20 m ahead on a 390x844 phone: ground (z = 0) sits eye/20 below the horizon in tan space,
    // and with vFov = 90° that is NDC y = -eye/20 exactly — at zoom 1 AND zoom 2 (Google's clamp).
    for (const zoom of [0, 1, 2]) {
      const cam = svCamera(0, 0, zoom, 390 / 844);
      expect(toNdc(cam, 0, 20, 0).y).toBeCloseTo(-STREET_VIEW_EYE_HEIGHT / 20, 6);
    }
  });

  it('heading offset rotates clockwise: +5° makes a dead-ahead point move left', () => {
    const cam = svCamera(0, 0, 1, 16 / 9, 5);
    expect(toNdc(cam, 0, 100, eye).x).toBeLessThan(0);
    const [x, y] = povDirection(5, 0);
    expect(toNdc(cam, x * 100, y * 100, eye).x).toBeCloseTo(0, 9);
  });

  it('zooming in spreads off-axis points farther from centre', () => {
    const a = toNdc(svCamera(0, 0, 1), 10, 50, eye + 3);
    const b = toNdc(svCamera(0, 0, 2), 10, 50, eye + 3);
    expect(Math.abs(b.x)).toBeGreaterThan(Math.abs(a.x));
    expect(Math.abs(b.y)).toBeGreaterThan(Math.abs(a.y));
  });

  it('does not degenerate at pitch ±90', () => {
    for (const p of [90, -90]) {
      const cam = svCamera(45, p);
      cam.matrixWorld.elements.forEach((e) => expect(Number.isFinite(e)).toBe(true));
    }
  });
});

describe('pickInitialStreetPoint / pickNearSideViewpoint (near side only)', () => {
  // 40 m (E-W) x 30 m (N-S) plot around BKK; edges CCW from the SW corner: 0 = south, 1 = east, 2 = north, 3 = west
  const kx = mPerDegLat * Math.cos(BKK[1] * DEG);
  const ll = (x: number, y: number): LngLat => [BKK[0] + x / kx, BKK[1] + y / mPerDegLat];
  const plot = buildPlot([ll(-20, -15), ll(20, -15), ll(20, 15), ll(-20, 15)]);

  it('defaults to the near curb: 8 m into the street off the frontage, looking back at the plot', () => {
    expect(STREET_QUERY_OFFSET).toBe(8);
    expect(STREET_NEAR_OFFSET).toBe(8);
    const p = pickInitialStreetPoint(plot, [1]); // east road
    const [x, y] = plot.frame.toXY(p.queryPos);
    expect(x).toBeCloseTo(28, 3); // 20 m edge + 8 m out
    expect(y).toBeCloseTo(0, 3);
    expect(p.heading).toBeCloseTo(270, 1); // looking west at the plot
    expect(p.edgeIndex).toBe(1);
    expect(p.target).toEqual(plot.ref);
  });

  it('still honours an explicit offset (backward compatible)', () => {
    const [x] = plot.frame.toXY(pickInitialStreetPoint(plot, [1], 20).queryPos);
    expect(x).toBeCloseTo(40, 3);
  });

  it('prefers the longest road frontage', () => {
    const p = pickInitialStreetPoint(plot, [1, 2]); // east is 30 m, north is 40 m
    const [x, y] = plot.frame.toXY(p.queryPos);
    expect(p.edgeIndex).toBe(2);
    expect(frontageEdge(plot, [1, 2])?.index).toBe(2);
    expect(x).toBeCloseTo(0, 3);
    expect(y).toBeCloseTo(23, 3);
    expect(p.heading).toBeCloseTo(180, 1);
  });

  it('falls back to the longest edge when no (valid) road edge is given', () => {
    const p = pickInitialStreetPoint(plot, [99, -1]);
    expect([0, 2]).toContain(p.edgeIndex);
    expect(distanceMeters(p.queryPos, p.target)).toBeCloseTo(23, 1);
  });

  it('degenerate plot: queries at the reference point', () => {
    const dot = buildPlot([BKK, BKK, BKK]);
    const v = pickNearSideViewpoint(dot, []);
    expect(v.edgeIndex).toBe(-1);
    expect(v.queryPos).toEqual(dot.ref);
    expect(frontageEdge(dot, [])).toBeNull();
  });

  it('nearSideOffset: middle of the near half of the road (width / 4, clamped 4-10 m), else 8 m', () => {
    expect(nearSideOffset(undefined)).toBe(8);
    expect(nearSideOffset(null)).toBe(8);
    expect(nearSideOffset(NaN)).toBe(8);
    expect(nearSideOffset(-5)).toBe(8);
    expect(nearSideOffset(6)).toBe(4); // narrow soi: just past its centreline
    expect(nearSideOffset(29.3)).toBeCloseTo(7.325, 9); // Pridi Banomyong
    expect(nearSideOffset(80)).toBe(10); // never into the far carriageway of an arterial
  });

  it('uses the frontage road width only', () => {
    const v = pickNearSideViewpoint(plot, [1, 2], { 2: 24, 1: 80 });
    expect(v.edgeIndex).toBe(2);
    expect(plot.frame.toXY(v.queryPos)[1]).toBeCloseTo(15 + 6, 3);
    expect(plot.frame.toXY(v.queryPos)[0]).toBeCloseTo(0, 3);
    expect(v.heading).toBeCloseTo(180, 1);
    // unknown width on the frontage -> the 8 m default, identical to pickInitialStreetPoint
    expect(pickNearSideViewpoint(plot, [1, 2], { 1: 40 })).toEqual(pickInitialStreetPoint(plot, [1, 2]));
    expect(pickNearSideViewpoint(plot, [1, 2])).toEqual(pickInitialStreetPoint(plot, [1, 2]));
  });
});

describe('alignmentShift', () => {
  const close = (v: number[], w: number[]) => v.forEach((c, i) => expect(c).toBeCloseTo(w[i], 12));
  it('looking north: +lateral moves east (right), +depth moves north (farther)', () => {
    close(alignmentShift(0, 30, 2, 0), [2, 0]);
    close(alignmentShift(0, 30, 0, 3), [0, 3]);
  });
  it('looking east: +lateral moves south (right)', () => close(alignmentShift(30, 0, 2, 0), [0, -2]));
  it('looking west: +lateral moves north (right), depth is along the view', () => close(alignmentShift(-30, 0, 1, 4), [-4, 1]));
  it('zero nudges and degenerate vectors are safe', () => {
    close(alignmentShift(5, 5, 0, 0), [0, 0]);
    close(alignmentShift(0, 0, 1, 2), [1, 2]);
  });
  it('lateral shift moves the model right on screen, depth pushes it toward the horizon', () => {
    const cam = svCamera(270); // looking west
    const [sx, sy] = alignmentShift(-30, 0, 3, 0);
    expect(toNdc(cam, -30 + sx, sy, STREET_VIEW_EYE_HEIGHT).x).toBeGreaterThan(0);
    const [dx, dy] = alignmentShift(-30, 0, 0, 10);
    expect(toNdc(cam, -30 + dx, dy, 0).y).toBeGreaterThan(toNdc(cam, -30, 0, 0).y);
  });
});

describe('distance helpers', () => {
  const sq: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  it('pointSegmentDistance handles interior, endpoints and zero-length segments', () => {
    expect(pointSegmentDistance([5, 3], [0, 0], [10, 0])).toBeCloseTo(3, 12);
    expect(pointSegmentDistance([-3, 4], [0, 0], [10, 0])).toBeCloseTo(5, 12);
    expect(pointSegmentDistance([3, 4], [0, 0], [0, 0])).toBeCloseTo(5, 12);
  });
  it('distanceToRings is the nearest outline distance', () => {
    expect(distanceToRings([25, 5], [sq])).toBeCloseTo(15, 12);
    expect(distanceToRings([5, 8], [sq])).toBeCloseTo(2, 12);
    expect(distanceToRings([0, 0], [])).toBe(Infinity);
  });
});

describe('streetViewUrl', () => {
  it('builds a Maps URLs API pano link with lat,lng order', () => {
    const u = new URL(streetViewUrl([100.5, 13.75], -90));
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/@');
    expect(u.searchParams.get('map_action')).toBe('pano');
    expect(u.searchParams.get('viewpoint')).toBe('13.7500000,100.5000000');
    expect(u.searchParams.get('heading')).toBe('270.0');
  });
});

describe('parseStreetViewTileUrl', () => {
  const base = 'https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=apiv3&panoid=cBFkWEbBwqZEvG6vL-DaZQ&output=tile';
  it('reads the panorama id and zoom of a tile request', () => {
    expect(parseStreetViewTileUrl(`${base}&x=1&y=2&zoom=4&nbt=1&fover=2`)).toEqual({ pano: 'cBFkWEbBwqZEvG6vL-DaZQ', zoom: 4 });
    expect(parseStreetViewTileUrl(`${base}&x=0&y=0&zoom=0&nbt=1`)).toEqual({ pano: 'cBFkWEbBwqZEvG6vL-DaZQ', zoom: 0 });
  });
  it('decodes escaped ids, treats a missing zoom as the base tile, ignores other URLs', () => {
    expect(parseStreetViewTileUrl('https://x.test/t?panoid=CAoSLEFG%2BMV9&zoom=2')).toEqual({ pano: 'CAoSLEFG+MV9', zoom: 2 });
    expect(parseStreetViewTileUrl('https://x.test/t?panoid=abc')).toEqual({ pano: 'abc', zoom: 0 });
    expect(parseStreetViewTileUrl('https://maps.googleapis.com/maps/api/js?key=K&v=weekly')).toBeNull();
    expect(parseStreetViewTileUrl('https://x.test/t?mypanoid=abc&zoom=3')).toBeNull();
  });
});

describe('panoramaSettled (when the overlay may return after a move)', () => {
  // Timelines below are real sequences recorded in Chromium against live Street View (ms after the
  // overlay was hidden on pano_changed).
  const moved = { hiddenAt: 0, locationSynced: true, moved: true, tilesObservable: true, imagery: true, frames: 60 };

  it('link move, base tile still loading: waits for the imagery, then for the detail request', () => {
    // fly frames 23-101, location 133, scene steps 1421 & 1553 around the zoom-0 tile (1527),
    // Google's first frame of the new panorama 1919, first detail tile requested ~1930.
    expect(panoramaSettled({ ...moved, now: 600, lastStep: 101, imagery: false })).toBe(false);
    expect(panoramaSettled({ ...moved, now: 1500, lastStep: 1421, imagery: false })).toBe(false);
    expect(panoramaSettled({ ...moved, now: 1900, lastStep: 1553 })).toBe(false); // imagery, no detail yet
    expect(panoramaSettled({ ...moved, now: 2600, lastStep: 1553, detailStart: 1930 })).toBe(true);
  });

  it('prefetched neighbour: a pause in the fly is not the end of the move', () => {
    // fly frames until 491, scene steps 850/852, first frame 855: showing at 491 + 300 used to flicker.
    expect(panoramaSettled({ ...moved, now: 800, lastStep: 491 })).toBe(false);
    expect(panoramaSettled({ ...moved, now: 1300, lastStep: 852, detailStart: 870 })).toBe(true);
  });

  it('detail requested before this move (an earlier visit) does not count as on screen', () => {
    expect(panoramaSettled({ ...moved, hiddenAt: 10_000, now: 10_800, lastStep: 10_400, detailStart: 2_000 })).toBe(false);
  });

  it('revisit served from Google’s cache (no requests): returns after the steps have been quiet a while', () => {
    // fly frames until 80, scene steps 1350/1355 (1.27 s later), first frame 1362.
    expect(panoramaSettled({ ...moved, now: 1300, lastStep: 80 })).toBe(false);
    expect(panoramaSettled({ ...moved, now: 1355 + IMAGERY_SETTLE_MS, lastStep: 1355 })).toBe(true);
    expect(panoramaSettled({ ...moved, now: 1355 + IMAGERY_SETTLE_MS - 1, lastStep: 1355 })).toBe(false);
  });

  it('never returns while getPosition() is still the old panorama, or with no imagery for the new one', () => {
    expect(panoramaSettled({ ...moved, now: 5000, lastStep: 100, locationSynced: false, detailStart: 200 })).toBe(false);
    // a 6 s zoom-0 tile: Google held a fly frame the whole time
    expect(panoramaSettled({ ...moved, now: 5900, lastStep: 346, imagery: false })).toBe(false);
  });

  it('click-to-go flies before pano_changed: no early return while the panorama has not changed yet', () => {
    // fly frames until 1396, pano_changed only at 3597 (slow device)
    expect(panoramaSettled({ ...moved, moved: false, now: 2321, lastStep: 1396 })).toBe(false);
    expect(panoramaSettled({ ...moved, moved: false, now: 1396 + NO_MOVE_SETTLE_MS, lastStep: 1396 })).toBe(true);
  });

  it('needs FLY_SETTLE_MS without a fly frame even once the detail was requested', () => {
    expect(panoramaSettled({ ...moved, now: 700, lastStep: 700 - FLY_SETTLE_MS + 1, detailStart: 600 })).toBe(false);
    expect(panoramaSettled({ ...moved, now: 700, lastStep: 700 - FLY_SETTLE_MS, detailStart: 600 })).toBe(true);
  });

  it('waits for rendered frames: a GPU stall holds the last fly frame on screen while timers run on', () => {
    // hidden 19, fly frame drawn 282, scene step 3087, then no frame rendered until 5166, where Google
    // drew the new panorama: at 4637 the time-based rule alone would already have shown the overlay.
    const stall = { ...moved, hiddenAt: 19, lastStep: 3087 };
    expect(panoramaSettled({ ...stall, now: 4637, frames: 0 })).toBe(false);
    expect(panoramaSettled({ ...stall, now: 5166, frames: SETTLE_MIN_FRAMES - 1 })).toBe(false);
    expect(panoramaSettled({ ...stall, now: 6648, frames: SETTLE_MIN_FRAMES })).toBe(true);
    // the cap still applies (a background tab renders no frames at all)
    expect(panoramaSettled({ ...stall, now: 19 + TRANSITION_MAX_MS, frames: 0 })).toBe(true);
  });

  it('falls back to time when tile requests are not observable, and never waits past the cap', () => {
    expect(panoramaSettled({ ...moved, tilesObservable: false, imagery: false, now: 1000 + BLIND_SETTLE_MS - 1, lastStep: 1000 })).toBe(false);
    expect(panoramaSettled({ ...moved, tilesObservable: false, imagery: false, now: 1000 + BLIND_SETTLE_MS, lastStep: 1000 })).toBe(true);
    expect(panoramaSettled({ ...moved, locationSynced: false, imagery: false, now: TRANSITION_MAX_MS, lastStep: TRANSITION_MAX_MS })).toBe(true);
  });
});

describe('isClick (click-to-go vs looking around)', () => {
  it('a press released in place, quickly, is a click', () => {
    expect(CLICK_SLOP_PX).toBe(8);
    expect(CLICK_MAX_MS).toBe(800);
    expect(isClick(0, 0, 70)).toBe(true);
    expect(isClick(5, -5, 300)).toBe(true); // 7.07 px of hand jitter
  });
  it('moving past the slop or holding too long is not', () => {
    expect(isClick(8, 0, 70)).toBe(false);
    expect(isClick(-300, 0, 70)).toBe(false); // a flick
    expect(isClick(0, 0, 800)).toBe(false); // a long press
  });
});

describe('isMoveStep (which repeated POVs are fly-through frames)', () => {
  // Recorded on Chaloem Phrakiat R.9 (1440x900 / 960x600 desktop, 390x844 touch): every held-still
  // pointer move of a drag re-emits pov_changed with an unchanged POV, exactly like a fly frame. The
  // overlay hid for 2-5 s whenever such a drag came within 2.5 s of a step (or of a tap).
  const ev = { same: true, dragging: false, hidden: false, sinceIntent: Infinity };

  it('a repeated POV right after a click / arrow key / panorama change starts the move', () => {
    expect(isMoveStep({ ...ev, sinceIntent: 300 })).toBe(true);
    expect(isMoveStep({ ...ev, sinceIntent: NAV_INTENT_MS - 1 })).toBe(true);
  });

  it('every repeated POV keeps a move in progress hidden', () => {
    expect(isMoveStep({ ...ev, hidden: true })).toBe(true);
  });

  it('never while a pointer is down: a drag holding still is the user looking around', () => {
    expect(isMoveStep({ ...ev, dragging: true, sinceIntent: 300 })).toBe(false); // look around right after a step
    expect(isMoveStep({ ...ev, dragging: true, hidden: true })).toBe(false); // looking around while hidden must not extend it
  });

  it('not without a pending intent (zoom-animation ends, drags long after any click, settled moves)', () => {
    expect(isMoveStep(ev)).toBe(false); // intent consumed: intentAt = -Infinity, so sinceIntent = Infinity
    expect(isMoveStep({ ...ev, sinceIntent: NAV_INTENT_MS })).toBe(false);
  });

  it('a changed view is never a step', () => {
    expect(isMoveStep({ ...ev, same: false, hidden: true, sinceIntent: 10 })).toBe(false);
  });
});

describe('sameViewpoint (when the viewer may re-query Street View)', () => {
  const kx = mPerDegLat * Math.cos(BKK[1] * DEG);
  const ll = (x: number, y: number): LngLat => [BKK[0] + x / kx, BKK[1] + y / mPerDegLat];
  const plot = buildPlot([ll(-20, -15), ll(20, -15), ll(20, 15), ll(-20, 15)]);

  it('a road width arriving later keeps the session (the near-side query moves at most 4 m)', () => {
    expect(VIEWPOINT_REQUERY_M).toBe(5);
    const unknown = pickNearSideViewpoint(plot, [2]); // 8 m default offset
    for (const w of [6, 16, 24, 29.3, 40, 80]) expect(sameViewpoint(unknown, pickNearSideViewpoint(plot, [2], { 2: w }))).toBe(true);
    // a fresh plot object for the same outline (a parent re-render)
    expect(sameViewpoint(unknown, pickNearSideViewpoint(buildPlot(plot.ringLngLat), [2]))).toBe(true);
  });

  it('another frontage or another plot re-queries', () => {
    const north = pickNearSideViewpoint(plot, [2]);
    expect(sameViewpoint(north, pickNearSideViewpoint(plot, [1]))).toBe(false); // the east road
    expect(sameViewpoint(north, pickNearSideViewpoint(plot, []))).toBe(false); // roads unknown yet: longest edge
    const moved = buildPlot(plot.ringLngLat.map(([x, y]) => [x + 0.0002, y] as LngLat)); // ~22 m east
    expect(sameViewpoint(north, pickNearSideViewpoint(moved, [2]))).toBe(false);
  });
});
