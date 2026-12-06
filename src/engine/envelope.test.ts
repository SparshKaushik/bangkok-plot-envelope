import { describe, expect, it } from 'bun:test';
import { analyseSite } from './analysis';
import { buildEnvelope, envelopePlate, heightAt, pathsArea, setbackFootprint } from './envelope';
import { DEFAULT_TOGGLES, type EdgeSpec, type SiteInput } from './types';
import type { XY } from '../geo/local';

const rect: XY[] = [
  [0, 0],
  [40, 0],
  [40, 50],
  [0, 50],
];
const road = (W: number): EdgeSpec => ({ kind: 'road', roadWidth: W, isPublic: true, roadName: 'Rd', roadKey: 'r' });
const priv: EdgeSpec = { kind: 'private' };
const mk = (over: Partial<SiteInput> = {}): SiteInput => ({
  plot: rect,
  edges: [road(12), priv, priv, priv],
  zone: 'ย.7',
  stationDistance: null,
  type: 'condo',
  toggles: { ...DEFAULT_TOGGLES },
  ...over,
});

describe('envelope kernel', () => {
  it('regime B: rectangle footprint, flat 23 m cap', () => {
    const input = mk();
    const env = buildEnvelope(input, analyseSite(input), 'B');
    expect(env.available).toBe(true);
    expect(env.footprintArea).toBeCloseTo(34 * 45.8, 0);
    expect(env.maxHeight).toBeCloseTo(23, 3);
    expect(env.volume).toBeCloseTo(34 * 45.8 * 23, -1);
  });
  it('regime C: 6 m insets, 2:1 plane from the far road boundary', () => {
    const input = mk();
    const a = analyseSite(input);
    const env = buildEnvelope(input, a, 'C');
    expect(env.footprintArea).toBeCloseTo(28 * 38, 0);
    expect(env.maxHeight).toBeCloseTo(2 * (12 + 44), 1);
    expect(heightAt(env.planes, [20, 6])).toBeCloseTo(36, 3);
    expect(env.volume / 78736).toBeGreaterThan(0.995);
    expect(env.volume / 78736).toBeLessThan(1.005);
    expect(pathsArea(envelopePlate(env, 50))).toBeCloseTo(28 * 31, 0);
  });
  it('regime C unavailable on an 8 m soi (R10)', () => {
    const input = mk({ edges: [road(8), priv, priv, priv] });
    const env = buildEnvelope(input, analyseSite(input), 'C');
    expect(env.available).toBe(false);
  });
  it('on a narrow 6 m soi, the plane cuts the B envelope below 23 m near the road', () => {
    // W = 6: setback 3 m; plane h = 2(y + 6) → 18 m at the building line, reaches 23 m at y = 5.5
    const input = mk({ edges: [road(6), priv, priv, priv] });
    const env = buildEnvelope(input, analyseSite(input), 'B');
    expect(heightAt(env.planes, [20, 3])).toBeCloseTo(18, 3);
    expect(heightAt(env.planes, [20, 30])).toBeCloseTo(23, 3);
    expect(env.regions.length).toBe(2);
    // plate at 20 m starts at y = 4
    expect(pathsArea(envelopePlate(env, 20))).toBeCloseTo(34 * (47 - 4), 0);
  });
  it('concave L-shaped plot: reflex corner handled by true distance', () => {
    const L: XY[] = [
      [0, 0],
      [40, 0],
      [40, 20],
      [20, 20],
      [20, 40],
      [0, 40],
    ];
    const fp = setbackFootprint(L, [6, 2, 2, 2, 2, 2]);
    const area = pathsArea(fp);
    // bottom arm 36 × 12 + vertical arm 16 × 20 (a 90° reflex corner is unaffected by rounding)
    expect(Math.abs(area - 752)).toBeLessThan(1.5); // arc approximation tolerance
  });
  it('setbacks that consume the plot give an unavailable envelope', () => {
    const sliver: XY[] = [
      [0, 0],
      [40, 0],
      [40, 5],
      [0, 5],
    ];
    const input = mk({ plot: sliver });
    const env = buildEnvelope(input, analyseSite(input), 'B');
    expect(env.available).toBe(false);
  });
});
