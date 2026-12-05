import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildPlot } from '../geo/plot';
import type { LngLat } from '../geo/local';
import {
  EARTH_RADIUS,
  MAX_VFOV,
  MIN_VFOV,
  STREET_NEAR_OFFSET,
  STREET_QUERY_OFFSET,
  STREET_VIEW_EYE_HEIGHT,
  STREET_VIEW_MIN_ZOOM,
  acrossRoadOffset,
  alignmentShift,
  applyStreetViewPov,
  bearingDeg,
  distanceMeters,
  distanceToRings,
  latLngOffsetMeters,
  pickInitialStreetPoint,
  pickStreetViewpoints,
  pointSegmentDistance,
  povDirection,
  streetViewEffectiveZoom,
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

describe('Street View FOV (long-axis law, measured against live Google WebGL)', () => {
  const LAND = 1440 / 900;
  const HALF_PORTRAIT = 720 / 900;
  const PHONE = 390 / 844;

  it('matches the optical measurements on a 1440x900 landscape viewport', () => {
    expect(streetViewVerticalFovDeg(1, LAND)).toBeCloseTo(64.01, 1); // measured 63.99°
    expect(streetViewHorizontalFovDeg(1, LAND)).toBeCloseTo(90, 6); // measured 89.98°
    expect(streetViewVerticalFovDeg(2, LAND)).toBeCloseTo(34.71, 1); // measured 34.70°
    expect(streetViewHorizontalFovDeg(2, LAND)).toBeCloseTo(53.13, 1); // measured 53.12°
  });

  it('clamps zoom 0 to the ~0.94 floor (≈66° vertical, NOT 110°)', () => {
    const v = streetViewVerticalFovDeg(0, LAND);
    expect(Math.abs(v - 66.08)).toBeLessThan(0.3); // measured 66.08°
    expect(streetViewEffectiveZoom(0)).toBe(STREET_VIEW_MIN_ZOOM);
    expect(streetViewVerticalFovDeg(-3, LAND)).toBeCloseTo(v, 9);
    expect(streetViewHorizontalFovDeg(0)).toBeCloseTo((2 * Math.atan(Math.pow(2, 1 - STREET_VIEW_MIN_ZOOM))) / DEG, 9); // ≈ 92.4°
  });

  it('anchors 90° to the VERTICAL axis on portrait viewports', () => {
    expect(streetViewVerticalFovDeg(1, HALF_PORTRAIT)).toBeCloseTo(90, 6); // measured 90.25°
    expect(streetViewHorizontalFovDeg(1, HALF_PORTRAIT)).toBeCloseTo(77.32, 1); // measured 77.56°
    expect(streetViewVerticalFovDeg(1, PHONE)).toBeCloseTo(90, 6); // measured 90.32°
    expect(streetViewHorizontalFovDeg(1, PHONE)).toBeCloseTo(49.6, 0); // measured 49.26°
  });

  it('is continuous across the square aspect', () => {
    expect(streetViewVerticalFovDeg(1, 1)).toBeCloseTo(90, 9);
    expect(streetViewVerticalFovDeg(1, 1 + 1e-9)).toBeCloseTo(streetViewVerticalFovDeg(1, 1 - 1e-9), 6);
  });

  it('converts landscape horizontal to vertical through tan, not linearly', () => {
    const a = 16 / 9;
    expect(streetViewVerticalFovDeg(1, a)).toBeCloseTo((2 * Math.atan(1 / a)) / DEG, 9); // ≈ 58.7°
  });

  it('hFov and vFov agree with three.js aspect for both orientations', () => {
    for (const a of [LAND, 16 / 9, HALF_PORTRAIT, PHONE]) {
      const { hFovDeg, vFovDeg } = streetViewFov(1.5, a);
      expect(Math.tan((hFovDeg / 2) * DEG)).toBeCloseTo(Math.tan((vFovDeg / 2) * DEG) * a, 9);
    }
  });

  it('narrows monotonically (non-increasing) as zoom increases', () => {
    for (const a of [1.6, PHONE]) {
      let prevH = Infinity;
      let prevV = Infinity;
      for (let z = 0; z <= 4; z += 0.25) {
        const h = streetViewHorizontalFovDeg(z, a);
        const v = streetViewVerticalFovDeg(z, a);
        expect(h).toBeLessThanOrEqual(prevH);
        expect(v).toBeLessThanOrEqual(prevV);
        prevH = h;
        prevV = v;
      }
      expect(streetViewVerticalFovDeg(2, a)).toBeLessThan(streetViewVerticalFovDeg(1, a));
    }
  });

  it('clamps to [10, 110] and survives bad input', () => {
    expect(streetViewVerticalFovDeg(0, 0.05)).toBeLessThanOrEqual(MAX_VFOV);
    expect(streetViewVerticalFovDeg(8, 2)).toBe(MIN_VFOV);
    expect(streetViewVerticalFovDeg(NaN, NaN)).toBeCloseTo(90, 9);
    expect(streetViewVerticalFovDeg(1, -3)).toBeCloseTo(90, 9);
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
    // and with vFov = 90° that is NDC y = -eye/20 exactly. The old 110° vFov put it at ~ -0.0875.
    const cam = svCamera(0, 0, 1, 390 / 844);
    expect(toNdc(cam, 0, 20, 0).y).toBeCloseTo(-STREET_VIEW_EYE_HEIGHT / 20, 6);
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

describe('pickInitialStreetPoint / pickStreetViewpoints', () => {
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
    const v = pickStreetViewpoints(dot, []);
    expect(v.near.edgeIndex).toBe(-1);
    expect(v.across.queryPos).toEqual(dot.ref);
  });

  it('acrossRoadOffset is 0.9 x width clamped to [22, 44], defaulting to a 20 m road', () => {
    expect(acrossRoadOffset(undefined)).toBe(22); // 20 * 0.9 = 18 -> 22
    expect(acrossRoadOffset(12)).toBe(22);
    expect(acrossRoadOffset(40)).toBeCloseTo(36, 9);
    expect(acrossRoadOffset(80)).toBe(44);
    expect(acrossRoadOffset(NaN)).toBe(22);
    expect(acrossRoadOffset(-5)).toBe(22);
  });

  it('returns near (8 m) and across (road-width based) points on the same frontage', () => {
    const v = pickStreetViewpoints(plot, [1, 2], { 2: 40 });
    expect(v.roadWidth).toBe(40);
    expect(v.near.edgeIndex).toBe(2);
    expect(v.across.edgeIndex).toBe(2);
    expect(plot.frame.toXY(v.near.queryPos)[1]).toBeCloseTo(15 + 8, 3);
    expect(plot.frame.toXY(v.across.queryPos)[1]).toBeCloseTo(15 + 36, 3);
    expect(plot.frame.toXY(v.across.queryPos)[0]).toBeCloseTo(0, 3);
    expect(v.across.heading).toBeCloseTo(180, 1);
    expect(v.near).toEqual(pickInitialStreetPoint(plot, [1, 2]));
  });

  it('ignores widths of other edges and defaults to 20 m', () => {
    const v = pickStreetViewpoints(plot, [1], { 2: 40 });
    expect(v.roadWidth).toBe(20);
    expect(plot.frame.toXY(v.across.queryPos)[0]).toBeCloseTo(20 + 22, 3);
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
