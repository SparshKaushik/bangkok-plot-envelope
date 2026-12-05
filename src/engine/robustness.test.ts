// Hostile inputs: the engine must never throw, never return NaN, and must say why when nothing fits.
import { describe, expect, it } from 'vitest';
import { analyseSite } from './analysis';
import { buildEnvelope } from './envelope';
import { generateDesigns } from './designs';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput } from './types';
import type { XY } from '../geo/local';

const road = (W: number): EdgeSpec => ({ kind: 'road', roadWidth: W, isPublic: true, roadName: 'Rd', roadKey: 'r' + W });
const priv: EdgeSpec = { kind: 'private' };
const rect = (w: number, d: number): XY[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];

function run(plot: XY[], edges: EdgeSpec[], type: BuildingType = 'condo', station: number | null = null) {
  const input: SiteInput = { plot, edges, zone: 'ย.7', stationDistance: station, type, toggles: { ...DEFAULT_TOGGLES } };
  const t0 = performance.now();
  const a = analyseSite(input);
  const B = buildEnvelope(input, a, 'B');
  const C = buildEnvelope(input, a, 'C');
  const designs = generateDesigns(input, a, B, C);
  const ms = performance.now() - t0;
  for (const e of [B, C]) {
    expect(Number.isFinite(e.footprintArea)).toBe(true);
    expect(Number.isFinite(e.maxHeight)).toBe(true);
    expect(Number.isFinite(e.volume)).toBe(true);
  }
  for (const d of designs) {
    if (!d.feasible) expect(d.reason, `${d.name} infeasible without a reason`).toBeTruthy();
    if (d.totals)
      for (const [k, v] of Object.entries(d.totals)) if (typeof v === 'number') expect(Number.isFinite(v), `${d.name}.${k}`).toBe(true);
  }
  return { a, B, C, designs, ms };
}

describe('robustness', () => {
  it('tiny 6 × 6 m plot: no footprint, every design says why', () => {
    const { B, designs } = run(rect(6, 6), [road(8), priv, priv, priv]);
    expect(B.footprintArea).toBeLessThan(1);
    for (const d of designs) expect(d.feasible).toBe(false);
  });

  it('3 m wide sliver, 200 m long', () => {
    const { designs } = run(rect(3, 200), [road(10), priv, priv, priv]);
    for (const d of designs) expect(d.feasible).toBe(false);
  });

  it('degenerate: collinear points, zero area', () => {
    const { designs } = run(
      [
        [0, 0],
        [10, 0],
        [20, 0],
      ],
      [road(10), priv, priv],
    );
    for (const d of designs) expect(d.feasible).toBe(false);
  });

  it('duplicate consecutive vertices', () => {
    const { designs } = run(
      [
        [0, 0],
        [40, 0],
        [40, 0],
        [40, 50],
        [0, 50],
      ],
      [road(12), road(12), priv, priv, priv],
    );
    expect(designs[0].feasible).toBe(true);
  });

  it('no road at all: mid-rise works, high-rise explains frontage', () => {
    const { C, designs } = run(rect(40, 50), [priv, priv, priv, priv]);
    expect(C.available).toBe(false);
    expect(C.reason).toBeTruthy();
    expect(designs[0].totals).toBeTruthy();
  });

  it('corner plot with two public roads', () => {
    const { a, designs } = run(rect(60, 60), [road(30), road(12), priv, priv], 'hotel', 200);
    expect(a.governing.B).toBeTruthy();
    expect(designs.some((d) => d.feasible)).toBe(true);
  });

  it('road on every side (island block)', () => {
    const { designs } = run(rect(80, 60), [road(30), road(16), road(20), road(10)], 'office', 100);
    expect(designs.some((d) => d.feasible)).toBe(true);
  });

  it('huge 10 ha plot stays fast', () => {
    const { designs, ms } = run(rect(400, 250), [road(40), priv, priv, priv], 'condo', 100);
    expect(designs.some((d) => d.feasible)).toBe(true);
    expect(ms).toBeLessThan(1500);
  });

  it('200-vertex round plot stays fast', () => {
    const ring: XY[] = Array.from({ length: 200 }, (_, i) => [
      40 * Math.cos((2 * Math.PI * i) / 200),
      40 * Math.sin((2 * Math.PI * i) / 200),
    ]);
    const edges = ring.map((_, i) => (i < 30 ? road(20) : priv));
    // best of 3: wall-clock on a shared CI box measures the scheduler as much as the code (~300 ms here, idle)
    let best = Infinity;
    for (let i = 0; i < 3 && best >= 500; i++) {
      const { designs, ms } = run(ring, edges, 'condo', 300);
      expect(designs.some((d) => d.feasible)).toBe(true);
      expect(designs[0].tagline).toMatch(/courtyard/); // the round plot exercises the courtyard path too
      best = Math.min(best, ms);
    }
    expect(best).toBeLessThan(800);
  });

  it('very concave comb plot', () => {
    const ring: XY[] = [
      [0, 0],
      [100, 0],
      [100, 60],
      [80, 60],
      [80, 10],
      [60, 10],
      [60, 60],
      [40, 60],
      [40, 10],
      [20, 10],
      [20, 60],
      [0, 60],
    ];
    const edges = ring.map((_, i) => (i === 0 ? road(20) : priv));
    run(ring, edges, 'office', null);
  });

  it('absurd road widths are survivable', () => {
    run(rect(40, 50), [road(0), road(-5), road(1e6), road(NaN)]);
  });

  it('water edge', () => {
    const { B } = run(rect(40, 50), [road(12), { kind: 'water', waterWidth: 30, largeWater: false }, priv, priv]);
    expect(B.footprintArea).toBeGreaterThan(0);
  });
});
