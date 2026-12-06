// Hostile inputs: the engine must never throw, never return NaN, and must say why when nothing fits.
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Group, InstancedMesh, Mesh } from 'three';
import { analyseSite } from './analysis';
import { buildEnvelope } from './envelope';
import { MAX_TOWER_FLOORS, MAX_TOWERS_PHASE, PHASE_PODIUM, generateDesigns } from './designs';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput } from './types';
import { signedArea, type XY } from '../geo/local';
import { designObject } from '../map/designMesh';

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

// Giant plots (5–25 ha, irregular and concave): designs stay sensible and fast for every building type.
describe('giant plots', () => {
  const TYPES: BuildingType[] = ['condo', 'mixed', 'dorm', 'hotel', 'office'];
  const L: XY[] = [
    [0, 0],
    [500, 0],
    [500, 180],
    [180, 180],
    [180, 500],
    [0, 500],
  ];
  const star: XY[] = Array.from({ length: 24 }, (_, i) => {
    const r = i % 2 ? 160 : 290;
    const th = (2 * Math.PI * i) / 24;
    return [r * Math.cos(th), r * Math.sin(th)] as XY;
  });
  const cases: [string, XY[], EdgeSpec[], number | null][] = [
    ['10 ha rectangle', rect(400, 250), [road(40), priv, priv, priv], 100],
    ['25 ha corner square', rect(500, 500), [road(40), road(20), priv, priv], null],
    ['17 ha L-shape', L, [road(30), priv, priv, priv, priv, priv], 300],
    ['15 ha concave star', star, star.map((_, i) => (i < 3 ? road(30) : priv)), 300],
  ];
  /** Twice the area over the perimeter: a w × d block gives ≥ min(w, d) / 2, a razor strip ≈ its width. */
  const thickness = (r: XY[]) => {
    let per = 0;
    for (let i = 0; i < r.length; i++) per += Math.hypot(r[(i + 1) % r.length][0] - r[i][0], r[(i + 1) % r.length][1] - r[i][1]);
    return (2 * Math.abs(signedArea(r))) / per;
  };
  for (const [label, plot, edges, st] of cases)
    for (const type of TYPES)
      it(`${label}, ${type}: never empty, no pancake or sliver, under 250 ms`, () => {
        // best of 3: wall-clock on a shared box measures the scheduler as much as the code
        let best = Infinity;
        let out = run(plot, edges, type, st);
        for (let i = 0; i < 3 && (best = Math.min(best, out.ms)) >= 250; i++) out = run(plot, edges, type, st);
        expect(best).toBeLessThan(250);
        const { designs } = out;
        expect(designs.some((d) => d.feasible)).toBe(true);
        for (const d of designs) {
          expect(d.totals, `${d.name}: ${d.reason}`).toBeTruthy();
          const t = d.totals!;
          expect(t.gfa).toBeGreaterThan(1000);
          if (d.feasible) expect(d.floors.length, d.name).toBeGreaterThanOrEqual(2); // no one-storey pancake
          for (const f of d.floors)
            for (const r of f.rings) expect(thickness(r), `${d.name} level ${f.level}`).toBeGreaterThan(6);
          if (d.id === 'tower') {
            const tf = d.floors.filter((f) => f.part === 'tower');
            if (tf.length) {
              expect(tf.length).toBeLessThanOrEqual(MAX_TOWER_FLOORS);
              expect(tf[0].rings.length).toBeLessThanOrEqual(MAX_TOWERS_PHASE);
              for (const r of tf[0].rings) expect(signedArea(r)).toBeGreaterThan(500);
            }
            expect(t.footprint).toBeLessThanOrEqual(PHASE_PODIUM + 1);
          } else expect(t.deck).toBeLessThan(23);
        }
      });

  describe('3D massing budget', () => {
    // designMesh paints its facades on canvases; Node has none, so hand it an inert 2D context
    let stubbed = false;
    beforeAll(() => {
      if (typeof document !== 'undefined') return;
      const ctx = new Proxy(
        {},
        {
          get: (_t, k) =>
            k === 'createLinearGradient' || k === 'createRadialGradient'
              ? () => ({ addColorStop() {} })
              : k === 'measureText'
                ? () => ({ width: 10 })
                : () => {},
          set: () => true,
        },
      );
      (globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };
      stubbed = true;
    });
    afterAll(() => {
      if (stubbed) delete (globalThis as { document?: unknown }).document;
    });
    for (const [label, plot, edges, st] of cases.filter(([l]) => /25 ha|star/.test(l)))
      for (const type of TYPES)
        it(`${label}, ${type}: massing mesh under 120 ms and 80k vertices`, () => {
          for (const d of run(plot, edges, type, st).designs) {
            if (!d.floors.length) continue;
            // best of 3, as above
            let ms = Infinity;
            let g!: Group;
            for (let i = 0; i < 3 && ms >= 120; i++) {
              const t0 = performance.now();
              g = designObject(d, type, plot);
              ms = Math.min(ms, performance.now() - t0);
            }
            expect(ms, d.name).toBeLessThan(120);
            // merged building geometry; trees and shrubs are instanced (one shared mesh each), counted apart
            let merged = 0;
            let planted = 0;
            g.traverse((o) => {
              const pos = (o as Mesh).geometry?.getAttribute('position');
              if (!pos) return;
              if ((o as InstancedMesh).isInstancedMesh) planted += (o as InstancedMesh).count * pos.count;
              else merged += pos.count;
            });
            expect(merged, `${d.name} vertices`).toBeLessThan(80_000);
            expect(planted, `${d.name} planting instance-vertices`).toBeLessThan(100_000);
          }
        });
  });
});
