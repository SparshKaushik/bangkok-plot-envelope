import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { detectCollisions, mergeById, ringToRingDistance, type ContextBuilding, type OnSiteBuilding } from './collision';
import {
  buildingBaseHeight,
  buildingLayerState,
  BUILDING_PALETTE,
  COLLISION_COLORS,
  heightChain,
  heightInfo,
  isMapTheme,
  NO_HIGHLIGHTS,
} from './buildings';
import {
  craneStation,
  createDemolitionController,
  DEMOLITION_VARIANTS,
  footprintCentre,
  MINION_COUNT,
  STAGGER_S,
  VARIANT_DURATION,
  type DemolitionVariant,
} from './demolition';
import type { ThreeLayer } from './threeLayer';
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
    expect(st.textured).toEqual([]);
  });

  /** Ids a base-layer filter leaves to the satellite-draped layer (its `match` clause), [] when none. */
  const texturedOf = (f: unknown): string[] => {
    const a = f as unknown[];
    if (a[0] !== 'all') return [];
    const m = a.slice(2).find((c) => (c as unknown[])[0] === 'match') as unknown[] | undefined;
    if (!m) return [];
    expect(m.slice(3)).toEqual([false, true]); // listed ids hidden, everything else drawn
    return m[2] as string[];
  };

  it('leaves satellite-draped ids out of the base layers only, as one hash-lookup match clause', () => {
    const st = buildingLayerState(['gone'], { onSiteIds: ['a'], nearbyIds: ['n'], hoveredId: null }, ['t1', 't2', 't1', 'a', 'gone']);
    // ids already hidden for another reason are not repeated in the match
    expect(st.textured).toEqual(['t1', 't2']);
    expect(texturedOf(st.measured)).toEqual(['t1', 't2']);
    expect(texturedOf(st.estimated)).toEqual(['t1', 't2']);
    expect(hiddenOf(st.measured).sort()).toEqual(['a', 'gone', 'n']);
    // the highlight layers are untouched
    expect(idsOf(st.onSite)).toEqual(['a']);
    expect(idsOf(st.nearby)).toEqual(['n']);
    expect(st.ids).toEqual({ onSite: ['a'], nearby: ['n'], hover: [] });
  });

  it('with only draped ids, filters the base layers by the match alone', () => {
    const st = buildingLayerState([], NO_HIGHLIGHTS, ['t1']);
    expect(st.measured).toEqual(['all', ['any', ['has', 'height'], ['has', 'num_floors']], ['match', ['get', 'id'], ['t1'], false, true]]);
    expect(st.estimated).toEqual(['all', ['!', ['any', ['has', 'height'], ['has', 'num_floors']]], ['match', ['get', 'id'], ['t1'], false, true]]);
    // and without any, exactly the old filters
    expect(buildingLayerState([], NO_HIGHLIGHTS, []).measured).toEqual(buildingLayerState([], NO_HIGHLIGHTS).measured);
  });
});

describe('building heights', () => {
  it('shares one height chain between the style, the tooltip and the draped models', () => {
    const p = { height: 31.5, sources: '[{"property":"height","dataset":"OpenStreetMap"}]' };
    expect(heightChain(p)).toEqual({ height: 31.5, estimated: false, basis: 'mapped height' });
    expect(heightInfo(p)).toEqual({ ...heightChain(p), source: 'OpenStreetMap' });
    expect(heightChain({ num_floors: 4 }).height).toBeCloseTo(13.2, 6);
    expect(heightChain({ class: 'shophouse' })).toMatchObject({ height: 13, estimated: true });
    expect(heightChain({})).toMatchObject({ height: 8, estimated: true });
  });

  it('lifts parts by min_height, else min_floor storeys, like the extrusion base', () => {
    expect(buildingBaseHeight({ min_height: 6, min_floor: 9 })).toBe(6);
    expect(buildingBaseHeight({ min_floor: 2 })).toBeCloseTo(6.6, 6);
    expect(buildingBaseHeight({ min_height: '' })).toBe(0);
    expect(buildingBaseHeight({})).toBe(0);
  });
});

describe('map themes', () => {
  it('knows the satellite theme and styles its distant buildings as crisp sunlit stone', () => {
    expect(isMapTheme('satellite')).toBe(true);
    expect(isMapTheme('sepia')).toBe(false);
    expect(BUILDING_PALETTE.satellite).toMatchObject({
      measured: '#d2cec6',
      measuredOpacity: 0.88,
      estimated: '#bcc3ce',
      estimatedOpacity: 0.76,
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
  beforeEach(() => {
    now = 1000;
    queue = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => (queue.push(f), queue.length));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
    const done = vi.fn();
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
    const first = vi.fn();
    const second = vi.fn();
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
    const done = vi.fn();
    ctl.play([onSite('a', rect(0, 0, 10, 10)), onSite('b', rect(20, 0, 30, 10))], 'light', done);
    ctl.cancel(['a']);
    expect(ctl.activeIds()).toEqual(['b']);
    expect(root.children).toHaveLength(1);
    step(3500);
    expect(done).toHaveBeenCalledTimes(1); // 'b' finished
    const later = vi.fn();
    ctl.play([onSite('c', rect(0, 0, 10, 10))], 'light', later);
    ctl.cancel();
    step(3500);
    expect(later).not.toHaveBeenCalled();
    expect(root.children).toHaveLength(0);
  });

  it('picks the variation from Math.random per building', () => {
    const { layer, root } = fakeThree();
    const ctl = createDemolitionController(layer);
    const roll = vi.spyOn(Math, 'random');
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
