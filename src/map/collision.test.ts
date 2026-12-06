import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as THREE from 'three';
import type { Map as MLMap } from 'maplibre-gl';
import {
  boxGap,
  detectCollisions,
  extractMapBuildings,
  mergeById,
  ringsBox,
  ringToRingDistance,
  type ContextBuilding,
  type OnSiteBuilding,
} from './collision';
import { buildingLayerState, BUILDING_PALETTE, COLLISION_COLORS, isMapTheme } from './buildings';
import {
  BULK_DUST_RINGS_MAX,
  BULK_HEROES,
  BULK_MAX_CRANES,
  BULK_MAX_CREWS,
  BULK_PUFFS_PER_RING,
  BULK_RUBBLE_MAX,
  BULK_THRESHOLD,
  craneStation,
  createDemolitionController,
  crewSize,
  DEMOLITION_VARIANTS,
  footprintCentre,
  MAX_ACTIVE_CRANES,
  MAX_ACTIVE_CREWS,
  MINION_COUNT,
  pickHeroes,
  STAGGER_S,
  VARIANT_DURATION,
  type DemolitionVariant,
} from './demolition';
import type { ThreeLayer } from './threeLayer';
import { buildPlot } from '../geo/plot';
import type { LngLat, XY } from '../geo/local';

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

  it('scans 500 buildings (inside, straddling, nearby and far) in under 50 ms with exact results', () => {
    const plot = rect(0, 0, 400, 300);
    const bs: ContextBuilding[] = [];
    // 250 wholly inside: 10 × 10 m.
    for (let i = 0; i < 25; i++) for (let j = 0; j < 10; j++) bs.push(bldg(`in-${i}-${j}`, [rect(5 + i * 15, 5 + j * 25, 15 + i * 15, 15 + j * 25)]));
    // 50 straddling the east edge: 10 × 5 m, 4 m of it inside (20 m², 40 %).
    for (let k = 0; k < 50; k++) bs.push(bldg(`edge-${k}`, [rect(396, 2 + k * 5.9, 406, 7 + k * 5.9)]));
    // 100 neighbours north of the plot, 0.5 / 1.5 / 2.5 m clear.
    for (let k = 0; k < 100; k++) bs.push(bldg(`near-${k}`, [rect(k * 4, 300.5 + (k % 3), k * 4 + 3, 310 + (k % 3))]));
    // 100 too far: 3.5 m south of the plot, and well away to the west.
    for (let k = 0; k < 50; k++) bs.push(bldg(`south-${k}`, [rect(k * 8, -13.5, k * 8 + 5, -3.5)]));
    for (let k = 0; k < 50; k++) bs.push(bldg(`west-${k}`, [rect(-60 - (k % 10) * 20, (k % 5) * 50, -50 - (k % 10) * 20, (k % 5) * 50 + 10)]));
    expect(bs).toHaveLength(500);

    let r = detectCollisions(plot, bs);
    const ms: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      r = detectCollisions(plot, bs);
      ms.push(performance.now() - t0);
    }
    ms.sort((a, b) => a - b);
    expect(ms[2]).toBeLessThan(50); // median of 5

    expect(r.onSite).toHaveLength(300);
    const inside = r.onSite.slice(0, 250);
    expect(inside.every((b) => b.id.startsWith('in-') && Math.abs(b.overlapArea - 100) < 1e-6 && b.overlapRatio === 1)).toBe(true);
    const edge = r.onSite.slice(250);
    expect(edge.every((b) => b.id.startsWith('edge-') && Math.abs(b.overlapArea - 20) < 1e-6 && Math.abs(b.overlapRatio - 0.4) < 1e-9)).toBe(true);
    expect(r.nearby).toHaveLength(100);
    expect(r.nearby.every((n) => n.id.startsWith('near-') && !n.encroaches)).toBe(true);
    const clear = r.nearby.map((n) => Math.round(n.clearanceM * 10) / 10);
    expect(clear).toEqual([...Array(34).fill(0.5), ...Array(33).fill(1.5), ...Array(33).fill(2.5)]);
    for (const n of r.nearby) expect(n.clearanceM).toBeCloseTo(0.5 + (Number(n.id.slice(5)) % 3), 9);
  });

  it('never throws on malformed buildings and still reports the good ones', () => {
    const bad = [
      bldg('nan', [
        [
          [NaN, 0],
          [10, 0],
          [10, 10],
        ],
      ]),
      bldg('inf', [
        [
          [Infinity, 5],
          [12, 5],
          [12, 12],
        ],
      ]),
      bldg('short', [
        [
          [1, 1],
          [2, 2],
        ],
      ]),
      bldg('empty', []),
      bldg('spike', [
        [
          [20, 20],
          [1e300, 20],
          [22, 25],
        ],
      ]),
      bldg('null-point', [[[5, 5], null as unknown as XY, [6, 6]]]),
      null as unknown as ContextBuilding,
      { id: 'no-rings' } as unknown as ContextBuilding,
      bldg('ok', [rect(5, 5, 15, 15)]),
    ];
    expect(() => detectCollisions(PLOT, bad)).not.toThrow();
    expect(detectCollisions(PLOT, bad).onSite.map((b) => b.id)).toContain('ok');
    expect(() => mergeById(bad)).not.toThrow();
    expect(() => detectCollisions([[NaN, 0], [1, 0], [1, 1]] as XY[], bad)).not.toThrow();
  });
});

describe('bounding boxes', () => {
  it('bounds the finite points and measures the gap between boxes', () => {
    expect(ringsBox([rect(0, 0, 10, 5), [[NaN, 100], [20, -3]] as XY[]])).toEqual({ x0: 0, y0: -3, x1: 20, y1: 5 });
    const a = ringsBox([rect(0, 0, 10, 10)]);
    expect(boxGap(a, ringsBox([rect(13, 14, 20, 20)]))).toBeCloseTo(5, 9); // 3-4-5
    expect(boxGap(a, ringsBox([rect(5, 5, 20, 20)]))).toBe(0);
    expect(boxGap(a, ringsBox([]))).toBe(Infinity);
  });
});

describe('extractMapBuildings', () => {
  // A ~43 × 33 m plot in Bangkok; features are built in its local frame and handed back as lng/lat.
  const local = buildPlot([
    [100.53, 13.73],
    [100.5304, 13.73],
    [100.5304, 13.7303],
    [100.53, 13.7303],
  ]);
  const ll = (r: XY[]): LngLat[] => [...r, r[0]].map(local.frame.toLngLat);
  const [cx, cy] = [0, 0]; // the frame origin is the plot centroid
  const poly = (id: string | undefined, r: XY[], props: Record<string, unknown> = {}) => ({
    id: undefined,
    properties: { ...(id != null ? { id } : {}), height: 12, ...props },
    geometry: { type: 'Polygon', coordinates: [ll(r)] },
  });
  const fakeMap = (feats: unknown[]) =>
    ({ getSource: (s: string) => (s === 'overture-buildings' ? {} : undefined), querySourceFeatures: () => feats }) as unknown as MLMap;

  it('keeps buildings near the plot, merges tile pieces, drops repeats and skips malformed features', () => {
    const throwing = {
      properties: { id: 'boom' },
      get geometry(): never {
        throw new Error('corrupt tile');
      },
    };
    const feats = [
      poly('a', rect(cx - 5, cy - 5, cx + 5, cy + 5), { '@name': 'Shophouse' }),
      poly('a', rect(cx - 5, cy - 5, cx + 5, cy + 5), { '@name': 'Shophouse' }), // same piece from another tile
      poly('b', rect(cx + 10, cy - 4, cx + 16, cy + 4), { height: 30 }),
      poly('b', rect(cx + 16, cy - 4, cx + 22, cy + 4), { height: 33 }), // the other half, across a tile border
      poly('far', rect(cx + 900, cy, cx + 910, cy + 10)),
      {
        properties: { id: 'multi' },
        geometry: { type: 'MultiPolygon', coordinates: [[ll(rect(cx - 30, cy + 20, cx - 22, cy + 28))], [ll(rect(cx + 2000, cy, cx + 2010, cy + 10))]] },
      },
      poly(undefined, rect(cx - 45, cy - 14, cx - 40, cy - 9)), // no id: kept apart, never merged
      poly(undefined, rect(cx - 45, cy + 9, cx - 40, cy + 14)),
      throwing,
      { properties: { id: 'null-geom' }, geometry: null },
      { properties: { id: 'point' }, geometry: { type: 'Point', coordinates: [100.53, 13.73] } },
      { properties: { id: 'short' }, geometry: { type: 'Polygon', coordinates: [[[100.53, 13.73], [100.5301, 13.73], [100.53, 13.73]]] } },
      { properties: { id: 'junk' }, geometry: { type: 'Polygon', coordinates: [[null, 'x', 3, {}]] } },
    ];
    let out: ContextBuilding[] = [];
    expect(() => (out = extractMapBuildings(fakeMap(feats), local))).not.toThrow();
    const byId = new Map(out.map((b) => [b.id, b]));
    expect([...byId.keys()].sort()).toEqual(['a', 'anon-0', 'anon-1', 'b', 'multi']);
    expect(byId.get('a')!.rings).toHaveLength(1);
    expect(byId.get('a')!.name).toBe('Shophouse');
    expect(byId.get('b')!.rings).toHaveLength(1); // the halves unioned into one footprint
    expect(byId.get('b')!.height).toBe(33);
    expect(byId.get('multi')!.rings).toHaveLength(1); // only the polygon near the plot
    // Feeds detectCollisions as before.
    const r = detectCollisions(local.xy, out);
    expect(r.onSite.map((b) => b.id).sort()).toEqual(['a', 'b']);
  });

  it('copes with a huge tile load (20 000 features) quickly', () => {
    const feats = Array.from({ length: 20000 }, (_, k) => {
      const x = (k % 200) * 25 - 2500;
      const y = Math.floor(k / 200) * 25 - 1250;
      return poly(`f${k}`, rect(x, y, x + 12, y + 12));
    });
    const t0 = performance.now();
    const out = extractMapBuildings(fakeMap(feats), local);
    expect(performance.now() - t0).toBeLessThan(2000);
    // Only buildings within the margin of the plot's box come back.
    expect(out.length).toBeGreaterThan(20);
    expect(out.length).toBeLessThan(200);
    expect(extractMapBuildings({ getSource: () => undefined } as unknown as MLMap, local)).toEqual([]);
    const broken = { getSource: () => ({}), querySourceFeatures: () => { throw new Error('style not loaded'); } } as unknown as MLMap;
    expect(extractMapBuildings(broken, local)).toEqual([]);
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

/** The literal id list of an `['in', ['get', 'id'], ['literal', ids]]` filter. */
const idsOf = (f: unknown): string[] => ((f as unknown[])[2] as unknown[])[1] as string[];
/** Ids hidden by a base-layer filter (`['all', hasMeasured, ['!', ['in', …]]]`), [] when nothing is hidden. */
const hiddenOf = (f: unknown): string[] => {
  const a = f as unknown[];
  if (a[0] !== 'all') return [];
  return idsOf((a[2] as unknown[])[1]);
};

describe('buildingLayerState', () => {
  it('draws each building in exactly one layer: hover over on-site over nearby, demolished in none', () => {
    const st = buildingLayerState(['gone'], { onSiteIds: ['a', 'b', 'gone'], nearbyIds: ['b', 'c', 'gone'], hoveredId: 'a' });
    expect(st.ids).toEqual({ onSite: ['b'], nearby: ['c'], hover: ['a'] });
    expect(idsOf(st.onSite)).toEqual(['b']);
    expect(idsOf(st.nearby)).toEqual(['c']);
    expect(idsOf(st.hover)).toEqual(['a']);
    expect(hiddenOf(st.measured).sort()).toEqual(['a', 'b', 'c', 'gone']);
    expect(hiddenOf(st.estimated).sort()).toEqual(['a', 'b', 'c', 'gone']);
  });

  it('colours the hovered building rose on site and cyan as a neighbour; never highlights a demolished one', () => {
    expect(buildingLayerState([], { onSiteIds: ['a'], nearbyIds: ['n'], hoveredId: 'a' }).hoverColor).toBe(COLLISION_COLORS.hoverOnSite);
    expect(buildingLayerState([], { onSiteIds: ['a'], nearbyIds: ['n'], hoveredId: 'n' }).hoverColor).toBe(COLLISION_COLORS.hoverNearby);
    expect(buildingLayerState(['a'], { onSiteIds: ['a'], nearbyIds: [], hoveredId: 'a' }).ids.hover).toEqual([]);
  });

  it('hides nothing with no highlights and no demolitions', () => {
    const st = buildingLayerState([], { onSiteIds: [], nearbyIds: [], hoveredId: null });
    expect(st.measured).toEqual(['any', ['has', 'height'], ['has', 'num_floors']]);
    expect(st.ids).toEqual({ onSite: [], nearby: [], hover: [] });
  });
});

describe('map themes', () => {
  it('knows the satellite theme and styles its buildings as sunlit architectural stone', () => {
    expect(isMapTheme('satellite')).toBe(true);
    expect(isMapTheme('sepia')).toBe(false);
    expect(BUILDING_PALETTE.satellite).toMatchObject({
      measured: '#d6d3cc',
      measuredOpacity: 0.88,
      estimated: '#c3c8d0',
      estimatedOpacity: 0.74,
    });
  });
});

describe('craneStation', () => {
  it('parks on the hinted road beside the building, along the road', () => {
    // Building centred at (0, 0), radius 10; road along x at y = -25.
    const s = craneStation([0, 0], 10, { origin: [-50, -25], dir: [2, 0] }, [0, 0]);
    expect(s.pos[0]).toBeCloseTo(0, 6);
    expect(s.pos[1]).toBeCloseTo(-25, 6);
    expect(s.roadDir).toEqual([1, 0]);
  });

  it('keeps clear of the footprint when the road runs through it, and pulls in from a far road', () => {
    const near = craneStation([0, 0], 10, { origin: [0, 2], dir: [1, 0] }, [0, 0]);
    expect(Math.hypot(...near.pos)).toBeCloseTo(16, 6);
    const far = craneStation([0, 0], 10, { origin: [0, -200], dir: [1, 0] }, [0, 0]);
    expect(Math.hypot(...far.pos)).toBeCloseTo(40, 6);
  });

  it('without a road, stands ~14 m out on the side away from the given point', () => {
    const s = craneStation([30, 0], 5, null, [0, 0]);
    expect(s.pos).toEqual([49, 0]);
    expect(Math.abs(s.roadDir[0])).toBeCloseTo(0, 9); // road runs across the outward direction
  });
});

describe('footprintCentre', () => {
  it('finds the centroid and the enclosing radius', () => {
    const { centre, radius } = footprintCentre([rect(0, 0, 20, 10)]);
    expect(centre[0]).toBeCloseTo(10, 9);
    expect(centre[1]).toBeCloseTo(5, 9);
    expect(radius).toBeCloseTo(Math.hypot(10, 5), 9);
  });
});

describe('createDemolitionController', () => {
  let now = 0;
  let queue: FrameRequestCallback[] = [];
  const step = (ms: number) => {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + 16);
      const q = queue;
      queue = [];
      q.forEach((f) => f(now));
    }
  };
  let origRAF: typeof globalThis.requestAnimationFrame | undefined;
  let origCAF: typeof globalThis.cancelAnimationFrame | undefined;
  let nowSpy: ReturnType<typeof spyOn> | null = null;
  let randSpy: ReturnType<typeof spyOn> | null = null;
  beforeEach(() => {
    now = 1000;
    queue = [];
    origRAF = globalThis.requestAnimationFrame;
    origCAF = globalThis.cancelAnimationFrame;
    nowSpy = spyOn(performance, 'now').mockImplementation(() => now);
    globalThis.requestAnimationFrame = ((f: FrameRequestCallback) => (queue.push(f), queue.length)) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
  });
  afterEach(() => {
    nowSpy?.mockRestore();
    nowSpy = null;
    randSpy?.mockRestore();
    randSpy = null;
    if (origRAF === undefined) delete (globalThis as Record<string, unknown>).requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRAF;
    if (origCAF === undefined) delete (globalThis as Record<string, unknown>).cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCAF;
  });

  const fakeThree = () => {
    const root = new THREE.Group();
    return { layer: { root, repaint: () => {} } as unknown as ThreeLayer, root };
  };
  const onSite = (id: string, ring: XY[], height = 24): OnSiteBuilding => ({
    ...bldg(id, [ring], { height }),
    overlapArea: 100,
    overlapRatio: 1,
  });
  const meshCount = (o: THREE.Object3D, name: string) => o.getObjectByName(name);

  it.each(DEMOLITION_VARIANTS.map((v) => [v]))('plays the %s variation to the end, then disposes and completes', (v) => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant(v as DemolitionVariant);
    const done = mock();
    ctl.play([onSite('a', rect(0, 0, 20, 14))], 'satellite', done, { origin: [-40, -12], dir: [1, 0] });
    expect(root.children).toHaveLength(1);
    expect(meshCount(root, `demolition-${v}`)).toBeTruthy();
    if (v === 'minions') {
      const inst = root.children[0].children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
      // body, overalls, goggles, eyes, dark parts and hammers share 100 instances each; plus chips and dust
      expect(inst.filter((m) => m.count === MINION_COUNT)).toHaveLength(6);
    }
    step(VARIANT_DURATION[v as DemolitionVariant] * 1000 - 100);
    expect(done).not.toHaveBeenCalled();
    expect(ctl.activeIds()).toEqual(['a']);
    step(200);
    expect(done).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
    expect(ctl.activeIds()).toEqual([]);
  });

  it('runs overlapping plays concurrently, staggering buildings in one call', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('implosion');
    const first = mock();
    const second = mock();
    ctl.play([onSite('a', rect(0, 0, 10, 10), 30), onSite('b', rect(20, 0, 30, 10), 10)], 'dark', first);
    step(300);
    ctl.play([onSite('c', rect(40, 0, 50, 10))], 'dark', second);
    expect(root.children).toHaveLength(3);
    expect(ctl.activeIds().sort()).toEqual(['a', 'b', 'c']);
    // 'a' (tallest) ends at 1.4 s, 'b' 180 ms later; the first call completes only then.
    step(1400 - 300 + 50);
    expect(ctl.activeIds().sort()).toEqual(['b', 'c']);
    expect(first).not.toHaveBeenCalled();
    step(STAGGER_S * 1000);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    step(400);
    expect(second).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);
  });

  it('cancels only the given ids, or everything without completing', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    const done = mock();
    ctl.play([onSite('a', rect(0, 0, 10, 10)), onSite('b', rect(20, 0, 30, 10))], 'light', done);
    ctl.cancel(['a']);
    expect(ctl.activeIds()).toEqual(['b']);
    expect(root.children).toHaveLength(1);
    step(3500);
    expect(done).toHaveBeenCalledTimes(1); // 'b' finished
    const later = mock();
    ctl.play([onSite('c', rect(0, 0, 10, 10))], 'light', later);
    ctl.cancel();
    step(3500);
    expect(later).not.toHaveBeenCalled();
    expect(root.children).toHaveLength(0);
  });

  /** `n` on-site buildings, 12 × 12 m on a 20 m grid 20 wide, heights varying. */
  const grid = (n: number, prefix = 'g') =>
    Array.from({ length: n }, (_, k) => {
      const x = (k % 20) * 20;
      const y = Math.floor(k / 20) * 20;
      return onSite(`${prefix}${k}`, rect(x, y, x + 12, y + 12), 8 + ((k * 7) % 45));
    });
  /** Objects that cost a draw call. */
  const drawables = (o: THREE.Object3D) => {
    let n = 0;
    o.traverse((c) => {
      if ((c as THREE.Mesh).isMesh || (c as THREE.Line).isLine || (c as THREE.Points).isPoints) n++;
    });
    return n;
  };
  const named = (root: THREE.Object3D, name: string) => root.children.filter((c) => c.name === name);
  /** Every geometry, material and instanced mesh under `root`, and which of them have been disposed since. */
  const trackDisposal = (root: THREE.Object3D) => {
    const all = new Set<THREE.EventDispatcher<{ dispose: object }>>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) all.add(m.geometry as THREE.EventDispatcher<{ dispose: object }>);
      for (const mat of ([] as THREE.Material[]).concat((m.material as THREE.Material | THREE.Material[] | undefined) ?? []))
        all.add(mat as THREE.EventDispatcher<{ dispose: object }>);
      if ((o as THREE.InstancedMesh).isInstancedMesh) all.add(o as unknown as THREE.EventDispatcher<{ dispose: object }>);
    });
    const gone = new Set<unknown>();
    for (const x of all) x.addEventListener('dispose', () => gone.add(x));
    return { total: all.size, left: () => [...all].filter((x) => !gone.has(x)).length };
  };

  it('keeps a normal batch (up to 12) as one animation per building', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('implosion');
    ctl.play(grid(BULK_THRESHOLD), 'dark');
    expect(root.children).toHaveLength(BULK_THRESHOLD);
    expect(named(root, 'demolition-implosion')).toHaveLength(BULK_THRESHOLD);
    ctl.cancel();
    expect(root.children).toHaveLength(0);
  });

  it('demolishes 250 buildings as a dozen heroes plus one merged implosion: few draw calls, done within 4 s, nothing left', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    const done = mock();
    const buildings = grid(250);
    const t0 = Date.now();
    ctl.play(buildings, 'satellite', done);
    const buildMs = Date.now() - t0;
    expect(buildMs).toBeLessThan(1000); // was ~0.6 s cold for one replica + rig per building

    const cranes = named(root, 'demolition-crane');
    const crews = named(root, 'demolition-minions');
    const bulk = named(root, 'demolition-bulk');
    expect(cranes).toHaveLength(BULK_MAX_CRANES);
    expect(crews).toHaveLength(BULK_MAX_CREWS);
    expect(bulk).toHaveLength(1);
    expect(root.children).toHaveLength(cranes.length + crews.length + 1);
    const g = bulk[0];
    const featured = (g.getObjectByName('demolition-bulk-flash') as THREE.InstancedMesh).count;
    expect(cranes.length + crews.length + featured).toBe(BULK_HEROES);
    // The merged group: body, rubble, dust (+ the featured heroes' base flashes).
    expect(drawables(g)).toBe(4);
    expect((g.getObjectByName('demolition-bulk-rubble') as THREE.InstancedMesh).count).toBeLessThanOrEqual(BULK_RUBBLE_MAX);
    expect((g.getObjectByName('demolition-bulk-dust') as THREE.InstancedMesh).count).toBeLessThanOrEqual(BULK_DUST_RINGS_MAX * BULK_PUFFS_PER_RING);
    expect(drawables(root)).toBeLessThanOrEqual(80);
    expect(ctl.activeIds().sort()).toEqual(buildings.map((b) => b.id).sort());

    const disposal = trackDisposal(root);
    let elapsed = 0;
    let maxDrawables = 0;
    let frameMs = 0;
    while (!done.mock.calls.length && elapsed < 10000) {
      const w = Date.now();
      step(16);
      frameMs += Date.now() - w;
      elapsed += 16;
      maxDrawables = Math.max(maxDrawables, drawables(root));
    }
    expect(done).toHaveBeenCalledTimes(1);
    expect(elapsed).toBeLessThanOrEqual(4000);
    expect(maxDrawables).toBeLessThanOrEqual(80);
    expect(frameMs / (elapsed / 16)).toBeLessThan(8); // CPU per frame, far inside a 60 fps budget
    expect(root.children).toHaveLength(0);
    expect(ctl.activeIds()).toEqual([]);
    expect(disposal.total).toBeGreaterThan(50);
    expect(disposal.left()).toBe(0);
  });

  it('gives each of three bulk crews a smaller swarm', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('minions');
    ctl.play(grid(60), 'dark');
    const crews = named(root, 'demolition-minions');
    expect(crews).toHaveLength(BULK_MAX_CREWS);
    for (const crew of crews) {
      const inst = crew.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
      expect(inst.filter((m) => m.count === crewSize(3))).toHaveLength(6);
    }
    expect(crewSize(3)).toBe(60);
    expect(crewSize(1)).toBe(MINION_COUNT);
    ctl.cancel();
  });

  it('never runs more than 4 cranes or 4 crews at once, across overlapping calls', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('crane');
    for (let i = 0; i < 6; i++) ctl.play([onSite(`c${i}`, rect(i * 40, 0, i * 40 + 10, 10))], 'dark');
    expect(named(root, 'demolition-crane')).toHaveLength(MAX_ACTIVE_CRANES);
    expect(named(root, 'demolition-implosion')).toHaveLength(2);
    ctl.forceVariant('minions');
    ctl.play(grid(6, 'm'), 'dark');
    expect(named(root, 'demolition-minions')).toHaveLength(MAX_ACTIVE_CREWS);
    // A bulk batch on top: no crane or crew slot left, so every hero is an implosion in the merged group.
    ctl.forceVariant(null);
    ctl.play(grid(40, 'k'), 'dark');
    expect(named(root, 'demolition-crane')).toHaveLength(MAX_ACTIVE_CRANES);
    expect(named(root, 'demolition-minions')).toHaveLength(MAX_ACTIVE_CREWS);
    expect((root.getObjectByName('demolition-bulk-flash') as THREE.InstancedMesh).count).toBe(BULK_HEROES);
    // Once they are done (the 4th crew started at 3 × 180 ms and lasts 3 s), cranes are available again.
    step(4000);
    expect(root.children).toHaveLength(0);
    ctl.forceVariant('crane');
    ctl.play([onSite('again', rect(0, 0, 10, 10))], 'dark');
    expect(named(root, 'demolition-crane')).toHaveLength(1);
    ctl.cancel();
  });

  it('drops restored buildings from a running bulk group, and cancels it cleanly', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('implosion');
    const done = mock();
    ctl.play(grid(100), 'light', done);
    expect(root.children).toHaveLength(1); // every implosion, heroes included, in the merged group
    const body = root.getObjectByName('demolition-bulk-body') as THREE.Mesh;
    const demo = body.geometry.getAttribute('aDemo') as THREE.BufferAttribute;
    const hiddenVertices = () => {
      let n = 0;
      for (let i = 0; i < demo.count; i++) if (demo.getW(i) === 0) n++;
      return n;
    };
    expect(hiddenVertices()).toBe(0);
    step(400);
    ctl.cancel(['g5', 'g6']);
    expect(ctl.activeIds()).toHaveLength(98);
    expect(ctl.activeIds()).not.toContain('g5');
    // Each 12 × 12 m box: 4 walls × 6 vertices + 2 roof triangles.
    expect(hiddenVertices()).toBe(2 * 30);
    expect(root.children).toHaveLength(1);
    step(3000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(root.children).toHaveLength(0);

    // Cancelling every id of the group, or everything, disposes it without completing.
    const later = mock();
    const ids = grid(30, 'z').map((b) => b.id);
    ctl.play(grid(30, 'z'), 'light', later);
    const disposal = trackDisposal(root);
    ctl.cancel(ids);
    expect(root.children).toHaveLength(0);
    expect(disposal.left()).toBe(0);
    ctl.play(grid(30, 'y'), 'light', later);
    ctl.cancel();
    step(3500);
    expect(later).not.toHaveBeenCalled();
    expect(root.children).toHaveLength(0);
  });

  it("runs the bulk collapse in three's Lambert vertex shader, on the group's own clock", () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    ctl.forceVariant('implosion');
    ctl.play(grid(20), 'dark');
    const body = root.getObjectByName('demolition-bulk-body') as THREE.Mesh;
    const mat = body.material as THREE.MeshLambertMaterial;
    expect(mat.vertexColors).toBe(true);
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('attribute vec4 aDemo;');
    expect(shader.vertexShader).toMatch(/#include <begin_vertex>\s*\{\s*float bdT = uDemoTime - aDemo\.x;/);
    const clock = shader.uniforms.uDemoTime as { value: number };
    step(800);
    expect(clock.value).toBeCloseTo(0.8, 1);
    ctl.cancel();
  });

  it('picks the biggest buildings as heroes, spread over the batch', () => {
    const field = Array.from({ length: 400 }, (_, k) => onSite(`p${k}`, rect((k % 20) * 20, Math.floor(k / 20) * 20, (k % 20) * 20 + 12, Math.floor(k / 20) * 20 + 12), 12));
    const heroes = pickHeroes(field);
    expect(heroes).toHaveLength(BULK_HEROES);
    expect(new Set(heroes.map((h) => h.id)).size).toBe(BULK_HEROES);
    let closest = Infinity;
    const cs = heroes.map((h) => footprintCentre(h.rings).centre);
    cs.forEach((a, i) => cs.slice(i + 1).forEach((b) => (closest = Math.min(closest, Math.hypot(a[0] - b[0], a[1] - b[1])))));
    expect(closest).toBeGreaterThanOrEqual(60); // a 392 m square shared by 12: ~113 m apiece
    const tower = onSite('tower', rect(200, 200, 230, 230), 150);
    expect(pickHeroes([...field, tower])[0].id).toBe('tower');
    expect(pickHeroes(field.slice(0, 5))).toHaveLength(5);
  });

  it('picks the variation from Math.random per building', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    const roll = (randSpy = spyOn(Math, 'random'));
    for (const [r, name] of [
      [0.1, 'demolition-implosion'],
      [0.5, 'demolition-crane'],
      [0.9, 'demolition-minions'],
    ] as const) {
      roll.mockReturnValue(r);
      ctl.play([onSite(name, rect(0, 0, 10, 10))], 'dark');
      expect(root.children.at(-1)?.name).toBe(name);
    }
    expect(ctl.activeIds()).toHaveLength(3);
    ctl.cancel();
    expect(root.children).toHaveLength(0);
  });
});
