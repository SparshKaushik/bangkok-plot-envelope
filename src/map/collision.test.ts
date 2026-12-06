import { describe, expect, it } from 'vitest';
import { detectCollisions, mergeById, ringToRingDistance, type ContextBuilding } from './collision';
import type { XY } from '../geo/local';

const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

const bldg = (id: string, rings: XY[][], extra: Partial<ContextBuilding> = {}): ContextBuilding => ({
  id,
  height: 20,
  base: 0,
  estimated: false,
  rings,
  ...extra,
});

/** 40 × 30 m plot. */
const PLOT = rect(0, 0, 40, 30);

describe('detectCollisions', () => {
  it('returns nothing for an empty or degenerate plot', () => {
    const b = [bldg('a', [rect(5, 5, 15, 15)])];
    expect(detectCollisions([], b)).toEqual({ onSite: [], nearby: [] });
    expect(
      detectCollisions(
        [
          [0, 0],
          [10, 0],
        ],
        b,
      ),
    ).toEqual({ onSite: [], nearby: [] });
  });

  it('returns nothing when there are no buildings', () => {
    expect(detectCollisions(PLOT, [])).toEqual({ onSite: [], nearby: [] });
  });

  it('flags a building fully inside the plot as on site', () => {
    const r = detectCollisions(PLOT, [bldg('in', [rect(5, 5, 15, 15)], { name: 'Shophouse' })]);
    expect(r.nearby).toEqual([]);
    expect(r.onSite).toHaveLength(1);
    const b = r.onSite[0];
    expect(b.id).toBe('in');
    expect(b.name).toBe('Shophouse');
    expect(b.overlapArea).toBeCloseTo(100, 3);
    expect(b.overlapRatio).toBeCloseTo(1, 6);
  });

  it('flags a building straddling the boundary as on site with its partial overlap', () => {
    // 10 × 10 building, 4 m inside the plot's east edge: 40 m² in, 40 %.
    const r = detectCollisions(PLOT, [bldg('straddle', [rect(36, 10, 46, 20)])]);
    expect(r.onSite).toHaveLength(1);
    expect(r.onSite[0].overlapArea).toBeCloseTo(40, 3);
    expect(r.onSite[0].overlapRatio).toBeCloseTo(0.4, 4);
    expect(r.nearby).toEqual([]);
  });

  it('counts a big building with a small share inside as on site by area (>= 4 m²)', () => {
    // 100 × 20 building, 0.5 m inside: 10 m² but only 0.5 % of it.
    const r = detectCollisions(PLOT, [bldg('big', [rect(39.5, 5, 139.5, 25)])]);
    expect(r.onSite.map((b) => b.id)).toEqual(['big']);
    expect(r.onSite[0].overlapRatio).toBeLessThan(0.12);
  });

  it('treats a sliver overlap as an encroaching neighbour, not on site', () => {
    // 60 × 10 building, 0.1 m inside: 1 m², ~0.17 % of it.
    const r = detectCollisions(PLOT, [bldg('sliver', [rect(39.9, 10, 99.9, 20)])]);
    expect(r.onSite).toEqual([]);
    expect(r.nearby).toEqual([{ id: 'sliver', name: undefined, height: 20, clearanceM: 0, encroaches: true }]);
  });

  it('lists a close neighbour (< 3 m) with its clearance', () => {
    const r = detectCollisions(PLOT, [bldg('close', [rect(41.8, 5, 55, 25)], { height: 32 })]);
    expect(r.onSite).toEqual([]);
    expect(r.nearby).toHaveLength(1);
    expect(r.nearby[0].id).toBe('close');
    expect(r.nearby[0].height).toBe(32);
    expect(r.nearby[0].encroaches).toBe(false);
    expect(r.nearby[0].clearanceM).toBeCloseTo(1.8, 6);
  });

  it('measures diagonal clearance to a corner', () => {
    // nearest corner (43, 33) is (3, 3) from the plot corner (40, 30): 4.24 m
    expect(detectCollisions(PLOT, [bldg('diag', [rect(43, 33, 50, 40)])]).nearby).toEqual([]);
    expect(detectCollisions(PLOT, [bldg('diag', [rect(43, 33, 50, 40)])], 5).nearby[0].clearanceM).toBeCloseTo(Math.hypot(3, 3), 6);
  });

  it('ignores a distant neighbour (> 5 m)', () => {
    const r = detectCollisions(PLOT, [bldg('far', [rect(46, 5, 60, 25)]), bldg('farther', [rect(-200, -200, -180, -180)])]);
    expect(r).toEqual({ onSite: [], nearby: [] });
  });

  it('respects a custom near distance', () => {
    const b = [bldg('n', [rect(44, 5, 60, 25)])];
    expect(detectCollisions(PLOT, b).nearby).toEqual([]);
    expect(detectCollisions(PLOT, b, 5).nearby.map((n) => n.clearanceM)).toEqual([expect.closeTo(4, 6)]);
  });

  it('treats a building touching the boundary from outside as a 0 m neighbour', () => {
    const r = detectCollisions(PLOT, [bldg('touch', [rect(40, 5, 50, 25)])]);
    expect(r.onSite).toEqual([]);
    expect(r.nearby).toHaveLength(1);
    expect(r.nearby[0].clearanceM).toBeCloseTo(0, 9);
    expect(r.nearby[0].encroaches).toBe(false);
  });

  it('flags a building that covers the whole plot', () => {
    const r = detectCollisions(PLOT, [bldg('cover', [rect(-10, -10, 60, 50)])]);
    expect(r.onSite).toHaveLength(1);
    expect(r.onSite[0].overlapArea).toBeCloseTo(1200, 2);
  });

  it('merges a building split across vector tiles into one footprint', () => {
    // A 20 × 10 building cut by a tile border at x = 30: two pieces with the same id.
    const pieces = [bldg('split', [rect(20, 10, 30, 20)], { height: 18 }), bldg('split', [rect(30, 10, 40, 20)], { height: 18 })];
    const r = detectCollisions(PLOT, pieces);
    expect(r.onSite).toHaveLength(1);
    expect(r.onSite[0].overlapArea).toBeCloseTo(200, 3);
    expect(r.onSite[0].overlapRatio).toBeCloseTo(1, 6);
    expect(r.onSite[0].rings).toHaveLength(1); // unioned into one ring
  });

  it('merges split pieces across the plot boundary before classifying', () => {
    // Inside piece is 6 m² of a 66 m² building: on site because of the area threshold, reported once.
    const pieces = [bldg('x', [rect(39, 0, 45, 6)]), bldg('x', [rect(45, 0, 50, 6)]), bldg('x', [rect(45, 0, 51, 6)])];
    const r = detectCollisions(PLOT, pieces);
    expect(r.onSite).toHaveLength(1);
    expect(r.onSite[0].overlapArea).toBeCloseTo(6, 3);
    expect(r.onSite[0].overlapRatio).toBeCloseTo(6 / 72, 4);
  });

  it('reports on-site buildings by overlap and neighbours by clearance', () => {
    const r = detectCollisions(PLOT, [
      bldg('small', [rect(2, 2, 6, 6)]),
      bldg('large', [rect(10, 10, 30, 25)]),
      bldg('n2', [rect(42.5, 0, 50, 10)]),
      bldg('n1', [rect(41, 15, 50, 25)]),
    ]);
    expect(r.onSite.map((b) => b.id)).toEqual(['large', 'small']);
    expect(r.nearby.map((b) => b.id)).toEqual(['n1', 'n2']);
  });

  it('works with a clockwise plot ring and a concave plot', () => {
    const cw = PLOT.slice().reverse();
    expect(detectCollisions(cw, [bldg('in', [rect(5, 5, 15, 15)])]).onSite).toHaveLength(1);
    // L-shaped plot: the notch (20..40, 15..30) is outside.
    const L: XY[] = [
      [0, 0],
      [40, 0],
      [40, 15],
      [20, 15],
      [20, 30],
      [0, 30],
    ];
    const r = detectCollisions(L, [bldg('notch', [rect(25, 20, 35, 28)]), bldg('leg', [rect(25, 2, 35, 10)])]);
    expect(r.onSite.map((b) => b.id)).toEqual(['leg']);
    expect(r.nearby.map((b) => b.id)).toEqual([]); // notch building is 5 m from the inner edges
  });
});

describe('mergeById', () => {
  it('keeps distinct ids apart and takes the tallest height of split pieces', () => {
    const out = mergeById([
      bldg('a', [rect(0, 0, 5, 5)], { height: 10 }),
      bldg('a', [rect(5, 0, 10, 5)], { height: 12, name: 'Tower A' }),
      bldg('b', [rect(20, 0, 25, 5)]),
    ]);
    expect(out.map((b) => b.id).sort()).toEqual(['a', 'b']);
    const a = out.find((b) => b.id === 'a')!;
    expect(a.height).toBe(12);
    expect(a.name).toBe('Tower A');
    expect(a.rings).toHaveLength(1);
  });

  it('drops degenerate rings', () => {
    expect(
      mergeById([
        bldg('z', [
          [
            [0, 0],
            [1, 1],
            [2, 2],
          ],
        ]),
      ]),
    ).toEqual([]);
  });
});

describe('ringToRingDistance', () => {
  it('is zero for crossing rings and the gap otherwise', () => {
    expect(ringToRingDistance(rect(0, 0, 10, 10), rect(5, 5, 15, 15))).toBe(0);
    expect(ringToRingDistance(rect(0, 0, 10, 10), rect(12, 0, 20, 10))).toBeCloseTo(2, 9);
  });
});
