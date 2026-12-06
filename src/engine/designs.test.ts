import { describe, expect, it } from 'bun:test';
import { analyseSite, requiredParking } from './analysis';
import { buildEnvelope, openPaths, pathsArea, ringsToPaths } from './envelope';
import { DESIGN, FLOOR } from './constants';
import { cutToArea, generateDesigns, MAX_TOWER_FLOORS, MAX_TOWERS_PHASE, PHASE_PODIUM, PREFERRED_PLATE, TOWER_GAP, type Design } from './designs';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput } from './types';
import { signedArea, type XY } from '../geo/local';

const road = (W: number): EdgeSpec => ({ kind: 'road', roadWidth: W, isPublic: true, roadName: 'Rd', roadKey: 'r' });
const priv: EdgeSpec = { kind: 'private' };
const rect = (w: number, d: number): XY[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];

function run(plot: XY[], edges: EdgeSpec[], type: BuildingType, station: number | null, toggles = DEFAULT_TOGGLES) {
  const input: SiteInput = { plot, edges, zone: 'ย.7', stationDistance: station, type, toggles: { ...toggles } };
  const a = analyseSite(input);
  const B = buildEnvelope(input, a, 'B');
  const C = buildEnvelope(input, a, 'C');
  return { a, designs: generateDesigns(input, a, B, C) };
}

function reconcile(d: Design) {
  const t = d.totals!;
  const sum = d.floors.reduce((s, f) => s + f.area, 0);
  expect(Math.abs(sum - t.grossAll)).toBeLessThan(0.5);
  expect(Math.abs(t.mainGross + t.parkingGross + t.lobbyGross + t.retailGross - t.grossAll)).toBeLessThan(0.5);
  expect(Math.abs(t.net + t.core - t.mainGross)).toBeLessThan(0.5);
  for (const f of d.floors) expect(Math.abs(f.mainArea + f.retailArea + f.parkingArea + f.lobbyArea - f.area)).toBeLessThan(0.5);
  expect(d.checks.find((c) => c.id === 'setbacks')?.status).toBe('pass');
  const plane = d.checks.find((c) => c.id === 'plane');
  if (plane) expect(plane.status).toBe('pass');
}

const summary = (d: Design) =>
  d.totals
    ? `${d.name}: ${d.floors.length} fl, deck ${d.totals.deck.toFixed(1)} m, GFA ${Math.round(d.totals.gfa)}, units ${d.totals.units}, park ${d.totals.parkingSupplied}/${d.totals.parkingRequired}, open ${Math.round(d.totals.openSpace)}/${Math.round(d.totals.openRequired)} ${d.feasible ? 'OK' : 'FAIL: ' + d.reason}`
    : `${d.name}: n/a (${d.reason})`;

describe('concept designs', () => {
  it('2,000 m² plot on a 12 m road, condo, no station', () => {
    const { designs } = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null);
    designs.forEach((d) => console.log(summary(d)));
    for (const d of designs.filter((x) => x.totals)) reconcile(d);
    const mid = designs[0];
    expect(mid.feasible).toBe(true);
    expect(mid.totals!.deck).toBeLessThan(23);
    expect(mid.totals!.grossAll).toBeLessThan(10000);
    const tower = designs[1];
    expect(tower.totals!.gfa).toBeLessThanOrEqual(10000.5); // condo use cap without station / 30 m road
  });
  it('4,800 m² plot on a 30 m road near a station, condo: tower reaches FAR', () => {
    const { a, designs } = run(rect(60, 80), [road(30), priv, priv, priv], 'condo', 300);
    designs.forEach((d) => console.log(summary(d)));
    for (const d of designs.filter((x) => x.totals)) reconcile(d);
    const tower = designs[1];
    expect(tower.feasible).toBe(true);
    expect(tower.totals!.gfa).toBeGreaterThan(0.85 * a.gfaFar);
    expect(tower.totals!.gfa).toBeLessThanOrEqual(a.gfaFar + 0.5);
    expect(tower.totals!.deck).toBeGreaterThan(23);
  });
  it('8 m soi: high-rise unavailable, tower fails with the R10 reason', () => {
    const { designs } = run(rect(30, 40), [road(8), priv, priv, priv], 'condo', null);
    designs.forEach((d) => console.log(summary(d)));
    expect(designs[1].feasible).toBe(false);
    expect(designs[1].reason).toMatch(/12 m frontage/);
    expect(designs[0].feasible).toBe(true);
  });
  it('hotel without station: ≤ 50 rooms', () => {
    const { designs } = run(rect(40, 50), [road(12), priv, priv, priv], 'hotel', null);
    designs.forEach((d) => console.log(summary(d)));
    for (const d of designs.filter((x) => x.totals)) {
      reconcile(d);
      expect(d.totals!.units).toBeLessThanOrEqual(50);
    }
  });
  it('office: ≤ 1,000 m² on a 12 m road with no station', () => {
    const { designs } = run(rect(40, 50), [road(12), priv, priv, priv], 'office', null);
    designs.forEach((d) => console.log(summary(d)));
    for (const d of designs.filter((x) => x.totals)) {
      reconcile(d);
      expect(d.totals!.gfa).toBeLessThanOrEqual(1000.5);
    }
  });
  it('EIA-light stays under both triggers', () => {
    const { designs } = run(rect(60, 80), [road(30), priv, priv, priv], 'condo', 300);
    const e = designs.find((d) => d.id === 'eialight')!;
    expect(e.totals!.units).toBeLessThan(80);
    expect(e.totals!.usable).toBeLessThan(4000);
    reconcile(e);
  });
  it('excluding parking from GFA lets more main-use area in', () => {
    const base = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null).designs[1];
    const ex = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null, { ...DEFAULT_TOGGLES, excludeParkingFromGfa: true })
      .designs[1];
    expect(ex.totals!.mainGross).toBeGreaterThan(base.totals!.mainGross);
  });
});

describe('review regressions', () => {
  it('leftover parking is kept: 80×50 office on 6 m + 8 m roads near a station parks fully', () => {
    const { designs } = run(rect(80, 50), [road(6), road(8), priv, priv], 'office', 100);
    const mid = designs[0];
    expect(mid.checks.find((c) => c.id === 'parking')?.status).toBe('pass');
    expect(mid.feasible).toBe(true);
  });
  it('excluding parking from GFA still keeps the mid-rise under 10,000 m² of total floor area', () => {
    for (const [type, W] of [
      ['condo', 12],
      ['office', 16],
    ] as const) {
      const { designs } = run(rect(60, 80), [road(W), priv, priv, priv], type, 100, { ...DEFAULT_TOGGLES, excludeParkingFromGfa: true });
      const mid = designs[0];
      expect(mid.totals!.grossAll).toBeLessThan(10000);
      expect(mid.checks.find((c) => c.id === 'regime')?.status).toBe('pass');
      reconcile(mid);
    }
  });
  it('relaxing toggles never shrinks the best design', () => {
    const best = (ds: Design[]) => Math.max(0, ...ds.filter((d) => d.feasible).map((d) => d.totals!.mainGross));
    const cases: [XY[], EdgeSpec[], BuildingType, number | null][] = [
      [rect(50, 50), [road(30), priv, priv, priv], 'condo', null],
      [rect(80, 50), [road(6), road(8), priv, priv], 'office', null],
      [rect(60, 60), [road(20), road(12), priv, priv], 'hotel', 800],
    ];
    for (const [plot, edges, type, st] of cases) {
      const base = best(run(plot, edges, type, st).designs);
      expect(best(run(plot, edges, type, st, { ...DEFAULT_TOGGLES, farBonusPct: 20 }).designs)).toBeGreaterThanOrEqual(base - 1);
      expect(best(run(plot, edges, type, st, { ...DEFAULT_TOGGLES, station: 'yes' }).designs)).toBeGreaterThanOrEqual(base - 1);
      expect(best(run(plot, edges, type, st, { ...DEFAULT_TOGGLES, cornerRelaxation: true }).designs)).toBeGreaterThanOrEqual(base - 1);
      // a larger podium also carries a larger lobby under the same GFA cap, so allow 1% of generator noise here
      expect(best(run(plot, edges, type, st, { ...DEFAULT_TOGGLES, fireRoadPlanted: true }).designs)).toBeGreaterThanOrEqual(0.99 * base);
    }
  });
  it('tower leaves planted open space outside the paved 6 m fire road', () => {
    for (const [plot, W, type, st] of [
      [rect(40, 50), 12, 'condo', null],
      [rect(60, 80), 30, 'condo', 300],
      [rect(60, 60), 20, 'hotel', 800],
    ] as const) {
      const tower = run(plot as XY[], [road(W), priv, priv, priv], type, st).designs.find((d) => d.id === 'tower')!;
      expect(tower.feasible).toBe(true);
      for (const id of ['planted', 'fireroad', 'osr']) expect(tower.checks.find((c) => c.id === id)?.status, id).toBe('pass');
      reconcile(tower);
    }
  });
  it('counting a grass-block fire road as planted gives the tower a larger podium', () => {
    const plot = rect(60, 80);
    const edges = [road(30), priv, priv, priv];
    const paved = run(plot, edges, 'condo', 300).designs.find((d) => d.id === 'tower')!;
    const grass = run(plot, edges, 'condo', 300, { ...DEFAULT_TOGGLES, fireRoadPlanted: true }).designs.find((d) => d.id === 'tower')!;
    expect(grass.totals!.footprint).toBeGreaterThan(paved.totals!.footprint);
  });
  it('a plot with no road edge fails a road-access check', () => {
    const { designs } = run(rect(40, 50), [priv, priv, priv, priv], 'condo', null);
    for (const d of designs.filter((x) => x.feasible)) expect(d.checks.find((c) => c.id === 'access')?.status).toBe('fail');
    const ok = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null).designs;
    for (const d of ok) expect(d.checks.find((c) => c.id === 'access')).toBeUndefined();
  });
});

// ------------------------------------------------------------------------------------- typologies

/** Plot area, signed (holes subtract). */
const ringsArea = (rs: XY[][] | undefined) => (rs ?? []).reduce((s, r) => s + signedArea(r), 0);
/** Front face (smallest distance into the plot from a road on y = 0) of a floor plate. */
const front = (rs: XY[][]) => Math.min(...rs.flat().map((p) => p[1]));

describe('courtyard mid-rise', () => {
  it('a deep plot gets a U-shaped court: one ring per floor, no holes, solid ground floor', () => {
    const { designs } = run(rect(60, 80), [road(30), priv, priv, priv], 'condo', 300);
    const mid = designs.find((d) => d.id === 'midrise')!;
    expect(mid.feasible).toBe(true);
    expect(mid.tagline).toMatch(/courtyard/);
    expect(mid.notes[0]).toMatch(/U-shaped courtyard open to the street/);
    reconcile(mid);
    expect(mid.totals!.deck).toBeLessThan(23);
    expect(mid.totals!.grossAll).toBeLessThan(10000);
    const [ground, ...upper] = mid.floors;
    expect(upper.length).toBeGreaterThan(0);
    for (const f of mid.floors) {
      expect(f.rings.length, `level ${f.level}`).toBe(1); // a single simple outer ring, never a hole
      expect(signedArea(f.rings[0])).toBeGreaterThan(0);
      expect(Math.abs(signedArea(f.rings[0]) - f.area)).toBeLessThan(0.5);
    }
    // the court is carved out above the ground floor, and open toward the road (y = 0)
    const court = ground.area - upper[0].area;
    expect(court).toBeGreaterThan(300);
    const mx = (Math.min(...ground.rings[0].map((p) => p[0])) + Math.max(...ground.rings[0].map((p) => p[0]))) / 2;
    const inside = (pt: XY, r: XY[]) => {
      let c = false;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++)
        if (r[i][1] > pt[1] !== r[j][1] > pt[1] && pt[0] < ((r[j][0] - r[i][0]) * (pt[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0])
          c = !c;
      return c;
    };
    const frontY = front(ground.rings) + 1;
    expect(inside([mx, frontY], ground.rings[0])).toBe(true);
    expect(inside([mx, frontY], upper[0].rings[0])).toBe(false); // the court's mouth on the street side
    // wings stay daylight-deep: the plate's back wing is still there
    expect(inside([mx, Math.max(...ground.rings[0].map((p) => p[1])) - 5], upper[0].rings[0])).toBe(true);
  });
  it('the court never costs more than 20% of the solid block and keeps every check', () => {
    for (const [plot, edges, type, st] of [
      [rect(60, 80), [road(30), priv, priv, priv], 'condo', 300],
      [rect(60, 60), [road(20), priv, priv, priv], 'hotel', 800],
      [rect(50, 50), [road(30), priv, priv, priv], 'condo', null],
      [rect(80, 50), [road(6), road(8), priv, priv], 'office', 100],
    ] as [XY[], EdgeSpec[], BuildingType, number | null][]) {
      const mid = run(plot, edges, type, st).designs[0];
      expect(mid.tagline, `${type} ${plot[2]}`).toMatch(/courtyard/);
      expect(mid.feasible).toBe(true);
      expect(mid.checks.filter((c) => c.status === 'fail')).toEqual([]);
      reconcile(mid);
      // parking stays in the solid base under the court
      const firstCourt = mid.floors.findIndex((f, i) => i > 0 && f.area < mid.floors[0].area - 100);
      for (const f of mid.floors.slice(firstCourt)) expect(f.parkingArea).toBeLessThan(0.5);
    }
  });
  it('small or narrow plots keep the stepped block', () => {
    for (const plot of [rect(40, 50), rect(30, 40), rect(20, 80)]) {
      const mid = run(plot, [road(12), priv, priv, priv], 'condo', null).designs[0];
      expect(mid.tagline).toMatch(/^Stepped block/);
      expect(mid.feasible).toBe(true);
    }
  });
});

describe('tower crown', () => {
  it('≥ 16 tower floors: the top 3 step back ~3 m from the street and keep the roof pad', () => {
    const { designs } = run(rect(60, 80), [road(30), priv, priv, priv], 'condo', 300);
    const tower = designs.find((d) => d.id === 'tower')!;
    expect(tower.feasible).toBe(true);
    expect(tower.tagline).toMatch(/sky-terrace crown/);
    expect(tower.notes.some((n) => /Crown: the top 3 floors step back 3\.0 m/.test(n))).toBe(true);
    reconcile(tower);
    const tf = tower.floors.filter((f) => f.part === 'tower');
    expect(tf.length).toBeGreaterThanOrEqual(16);
    const typical = tf[0];
    const crown = tf.slice(-3);
    for (const f of tf.slice(0, -3)) expect(Math.abs(front(f.rings) - front(typical.rings))).toBeLessThan(0.01);
    for (const f of crown) {
      expect(front(f.rings) - front(typical.rings)).toBeGreaterThan(2.49);
      expect(front(f.rings) - front(typical.rings)).toBeLessThan(3.51);
      expect(f.area).toBeLessThan(typical.area);
      expect(f.rings.length).toBe(1);
    }
    expect(tower.checks.find((c) => c.id === 'roofpad')?.status).toBe('pass');
    expect(tower.checks.find((c) => c.id === 'plane')?.status).toBe('pass');
  });
  it('10–15 tower floors: the top 2 step back', () => {
    const tower = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null).designs.find((d) => d.id === 'tower')!;
    const tf = tower.floors.filter((f) => f.part === 'tower');
    expect(tf.length).toBeGreaterThanOrEqual(10);
    expect(tf.length).toBeLessThan(16);
    expect(tower.notes.some((n) => /Crown: the top 2 floors/.test(n))).toBe(true);
    expect(front(tf[tf.length - 3].rings)).toBeCloseTo(front(tf[0].rings), 2);
    expect(front(tf[tf.length - 2].rings) - front(tf[0].rings)).toBeGreaterThan(2.49);
    expect(tower.feasible).toBe(true);
    reconcile(tower);
  });
  it('short towers keep a plain top', () => {
    const tower = run(rect(40, 50), [road(12), priv, priv, priv], 'hotel', null).designs.find((d) => d.id === 'tower')!;
    const tf = tower.floors.filter((f) => f.part === 'tower');
    expect(tf.length).toBeLessThan(10);
    expect(tower.tagline).not.toMatch(/crown/);
    expect(tower.notes.some((n) => n.startsWith('Crown'))).toBe(false);
  });
});

describe('EIA-light terraces', () => {
  it('≥ 4 main floors: the top two step back 3 m and 6 m from the street, still under both EIA triggers', () => {
    const e = run(rect(30, 40), [road(12), priv, priv, priv], 'condo', null).designs.find((d) => d.id === 'eialight')!;
    expect(e.feasible).toBe(true);
    expect(e.tagline).toMatch(/terraced/);
    reconcile(e);
    expect(e.totals!.units).toBeLessThan(80);
    expect(e.totals!.usable).toBeLessThan(4000);
    const main = e.floors.filter((f) => f.level > 1);
    expect(main.length).toBeGreaterThanOrEqual(4);
    const [below, second, top] = main.slice(-3);
    expect(front(second.rings) - front(below.rings)).toBeCloseTo(3, 1);
    expect(front(top.rings) - front(below.rings)).toBeGreaterThan(5.9);
    for (const f of e.floors) expect(f.rings.length).toBe(1);
  });
  it('3 main floors: only the top floor steps back', () => {
    const e = run(rect(40, 50), [road(12), priv, priv, priv], 'condo', null).designs.find((d) => d.id === 'eialight')!;
    expect(e.notes.at(-1)).toMatch(/The top floor steps back 3 m/);
    expect(e.totals!.units).toBeLessThan(80);
    expect(e.totals!.usable).toBeLessThan(4000);
    reconcile(e);
  });
  it('2 main floors: no terraces', () => {
    const e = run(rect(50, 50), [road(30), priv, priv, priv], 'condo', null).designs.find((d) => d.id === 'eialight')!;
    expect(e.floors.filter((f) => f.level > 1)).toHaveLength(2);
    expect(e.tagline).not.toMatch(/terraced/);
  });
  it('a plot too large for the capped programme gets a compact block on the street, not a 2-storey slab', () => {
    // 4,800 m²: < 80 units would spread as a 3,359 m² two-storey slab over the whole plot
    const e = run(rect(60, 80), [road(30), priv, priv, priv], 'condo', 300).designs.find((d) => d.id === 'eialight')!;
    expect(e.feasible).toBe(true);
    expect(e.floors.length).toBeGreaterThanOrEqual(3);
    expect(e.totals!.footprint).toBeLessThan(0.5 * 4800);
    expect(e.notes.some((n) => /^Large site: the EIA-light programme is capped/.test(n))).toBe(true);
    expect(e.totals!.units).toBeLessThan(80);
    expect(e.totals!.usable).toBeLessThan(4000);
    expect(front(e.floors[0].rings)).toBeLessThan(2.01); // on the street setback line
    expect(e.checks.filter((c) => c.status === 'fail')).toEqual([]);
    reconcile(e);
  });
});

describe('site rings', () => {
  it('high-rise, paved fire road: ground + fire road + planted tile the plot, and planted matches the check', () => {
    for (const [plot, W, type, st] of [
      [rect(40, 50), 12, 'condo', null],
      [rect(60, 80), 30, 'condo', 300],
    ] as const) {
      const tower = run(plot as XY[], [road(W), priv, priv, priv], type, st).designs.find((d) => d.id === 'tower')!;
      const site = tower.site!;
      expect(site.fireRoadRings?.length).toBeGreaterThan(0);
      const fire = ringsArea(site.fireRoadRings);
      const planted = ringsArea(site.plantedRings);
      const plotA = (plot[2][0] as number) * (plot[2][1] as number);
      expect(Math.abs(tower.totals!.footprint + fire + planted - plotA)).toBeLessThan(1);
      // the fire road is ~6 m wide around the whole footprint, and holes are kept as clockwise rings
      expect(site.fireRoadRings!.some((r) => signedArea(r) < 0)).toBe(true);
      expect(site.plantedRings!.some((r) => signedArea(r) < 0)).toBe(true);
      const required = 0.06 * tower.totals!.gfa * 0.5;
      expect(planted + 0.5).toBeGreaterThanOrEqual(required);
      const value = Number(
        tower.checks
          .find((c) => c.id === 'planted')!
          .value.replace(/,/g, '')
          .match(/[\d.]+/)![0],
      );
      expect(Math.abs(value - planted)).toBeLessThan(1);
    }
  });
  it('mid-rise and grass-block fire road: everything but the footprint is planted', () => {
    const plot = rect(60, 80);
    const edges = [road(30), priv, priv, priv];
    const mid = run(plot, edges, 'condo', 300).designs[0];
    expect(mid.site!.fireRoadRings).toBeUndefined();
    expect(Math.abs(ringsArea(mid.site!.plantedRings) - mid.totals!.openSpace)).toBeLessThan(0.5);
    const grass = run(plot, edges, 'condo', 300, { ...DEFAULT_TOGGLES, fireRoadPlanted: true }).designs.find((d) => d.id === 'tower')!;
    expect(grass.site!.fireRoadRings).toBeUndefined();
    expect(Math.abs(ringsArea(grass.site!.plantedRings) - grass.totals!.openSpace)).toBeLessThan(0.5);
  });
  it('infeasible-before-checks designs carry no site rings', () => {
    const { designs } = run(rect(30, 40), [road(8), priv, priv, priv], 'condo', null);
    expect(designs[1].site).toBeUndefined();
  });
});

// ------------------------------------------------------------------------------------- tower clusters

/** Roads keyed apart: two roads on one plot must not merge into one frontage. */
const roadK = (W: number, key: string): EdgeSpec => ({ kind: 'road', roadWidth: W, isPublic: true, roadName: `Rd ${W}`, roadKey: key });
/** Shortest distance between two rings (they never overlap here). */
function ringGap(a: XY[], b: XY[]): number {
  const seg = (p: XY, q: XY, r: XY) => {
    const dx = r[0] - q[0];
    const dy = r[1] - q[1];
    const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dy);
  };
  let d = Infinity;
  for (const [s, o] of [
    [a, b],
    [b, a],
  ])
    for (const p of s) for (let i = 0; i < o.length; i++) d = Math.min(d, seg(p, o[i], o[(i + 1) % o.length]));
  return d;
}
const towerOf = (designs: Design[]) => designs.find((d) => d.id === 'tower')!;
/** Floors each tower of a cluster rises, matched by the ring that sits over each base ring. */
function towerHeights(d: Design): number[] {
  const tf = d.floors.filter((f) => f.part === 'tower');
  const centre = (r: XY[]): XY => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
  const inBox = (p: XY, r: XY[]) =>
    p[0] >= Math.min(...r.map((q) => q[0])) && p[0] <= Math.max(...r.map((q) => q[0])) && p[1] >= Math.min(...r.map((q) => q[1])) && p[1] <= Math.max(...r.map((q) => q[1]));
  return tf[0].rings.map((base) => tf.filter((f) => f.rings.some((r) => inBox(centre(r), base))).length);
}
/** A large irregular hotel plot like the one users report: a pointed east corner, a 24 m road and an 8 m public soi. */
const bigHotelPlot: XY[] = [
  [0, 0],
  [150, -10],
  [215, 60],
  [140, 130],
  [0, 120],
];
const bigHotelEdges: EdgeSpec[] = [roadK(24, 'main'), priv, priv, priv, roadK(8, 'soi')];
const MUST_PASS = ['setbacks', 'plane', 'far', 'osr', 'planted', 'land', 'floor-open', 'parking', 'fireroad', 'r10', 'r11', 'roofpad'];

describe('tower clusters on large plots', () => {
  const cases: [string, XY[], EdgeSpec[], BuildingType, number | null][] = [
    ['23,750 m² irregular corner hotel', bigHotelPlot, bigHotelEdges, 'hotel', null],
    ['15,000 m² condo near a station', rect(150, 100), [roadK(30, 'a'), priv, priv, priv], 'condo', 300],
  ];
  for (const [label, plot, edges, type, st] of cases)
    it(`${label}: separate, staggered towers of realistic height, every check passes`, () => {
      const { a, designs } = run(plot, edges, type, st);
      const tower = towerOf(designs);
      console.log(summary(tower));
      expect(tower.id).toBe('tower');
      expect(tower.feasible).toBe(true);
      expect(tower.name).toMatch(/^(Twin towers|\d-tower cluster) on podium$/);
      expect(tower.checks.filter((c) => c.status === 'fail')).toEqual([]);
      for (const id of MUST_PASS) expect(tower.checks.find((c) => c.id === id)?.status, id).toBe('pass');
      reconcile(tower);
      const t = tower.totals!;
      expect(t.floors).toBeLessThanOrEqual(52);
      expect(t.far).toBeGreaterThan(0.9 * a.far); // the cluster still takes (nearly) the whole FAR
      const tf = tower.floors.filter((f) => f.part === 'tower');
      expect(tf.length).toBeLessThanOrEqual(MAX_TOWER_FLOORS);
      const base = tf[0].rings;
      expect(base.length).toBeGreaterThanOrEqual(2);
      for (const r of base) expect(signedArea(r)).toBeGreaterThan(600); // full tower plates, not slivers
      for (let i = 0; i < base.length; i++)
        for (let j = i + 1; j < base.length; j++) expect(ringGap(base[i], base[j])).toBeGreaterThan(TOWER_GAP - 0.05);
      // heights step down from the tallest tower: the top floors carry the primary alone
      const h = towerHeights(tower);
      expect(h[0]).toBe(tf.length);
      expect(Math.max(...h.slice(1))).toBeLessThan(h[0]);
      expect(tower.floors.at(-1)!.rings.length).toBe(1);
      // a 3-storey podium base under the cluster
      expect(tower.floors.filter((f) => f.part === 'podium').length).toBe(3);
      expect(tower.notes.some((n) => /^Cluster: /.test(n))).toBe(true);
    });

  it('the reported 92-floor corner needle is gone', () => {
    const tower = towerOf(run(bigHotelPlot, bigHotelEdges, 'hotel', null).designs);
    expect(tower.totals!.floors).toBeLessThan(40);
    expect(tower.totals!.deck).toBeLessThan(130);
  });

  it('a 10 ha plot is phase 1 of a masterplan: ≤ 6 towers of ≤ 45 floors on a street-side parcel', () => {
    const { a, designs } = run(rect(400, 250), [roadK(40, 'a'), priv, priv, priv], 'condo', 100);
    const tower = towerOf(designs);
    expect(tower.feasible).toBe(true);
    expect(tower.checks.filter((c) => c.status === 'fail')).toEqual([]);
    for (const id of MUST_PASS) expect(tower.checks.find((c) => c.id === id)?.status, id).toBe('pass');
    const tf = tower.floors.filter((f) => f.part === 'tower');
    expect(tf.length).toBeLessThanOrEqual(MAX_TOWER_FLOORS);
    const n = tf[0].rings.length;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(n).toBeLessThanOrEqual(MAX_TOWERS_PHASE);
    expect(tower.name).toBe(`${n}-tower cluster on podium`);
    for (const r of tf[0].rings) expect(signedArea(r)).toBeGreaterThan(600);
    // one podium of ≤ 20,000 m² on the street, not a 9 ha pancake; the rest of the GFA cap waits for later phases
    const t = tower.totals!;
    expect(t.footprint).toBeLessThanOrEqual(PHASE_PODIUM + 1);
    expect(front(tower.floors[0].rings)).toBeLessThan(6.01);
    expect(t.gfa).toBeLessThan(a.gfaFar);
    expect(tower.tagline).toMatch(/^Phase 1: /);
    expect(tower.notes.some((n) => /phase 1 of a multi-phase masterplan/.test(n))).toBe(true);
    reconcile(tower);
  });

  it('medium plots keep one tower: a cluster only when one tower would pass ~34 floors', () => {
    for (const [plot, W, type, st] of [
      [rect(60, 80), 30, 'condo', 300],
      [rect(60, 60), 20, 'hotel', 800],
      [rect(40, 50), 12, 'condo', null],
    ] as const) {
      const tower = towerOf(run(plot as XY[], [roadK(W, 'a'), priv, priv, priv], type, st).designs);
      expect(tower.name).toBe('Tower on podium');
      for (const f of tower.floors.filter((x) => x.part === 'tower')) expect(f.rings.length).toBe(1);
    }
  });

  it('a plot tapering to a point at the back gets a full rectangle, not a needle in the corner', () => {
    // 3,600 m² triangle, apex at the back: the back strip alone would be a ~300 m² plate stacked 44 floors high
    const tower = towerOf(run([[0, 0], [90, 0], [45, 80]], [roadK(30, 'a'), priv, priv], 'condo', 300).designs);
    expect(tower.feasible).toBe(true);
    reconcile(tower);
    const tf = tower.floors.filter((f) => f.part === 'tower');
    expect(tf.length).toBeLessThanOrEqual(34);
    const plate = tf[0].rings[0];
    const xs = plate.map((p) => p[0]);
    const ys = plate.map((p) => p[1]);
    const box = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    expect(tf[0].area).toBeGreaterThan(600);
    expect(tf[0].area / box).toBeGreaterThan(0.97); // a rectangle aligned with the road
    expect(tower.checks.find((c) => c.id === 'roofpad')?.status).toBe('pass');
  });
});

// ------------------------------------------------------------------------------------- giant plots

describe('giant plots', () => {
  it('a capped mid-rise on 10 ha stands as a compact block on the street, not a one-storey slab or a sliver', () => {
    const mid = run(rect(400, 250), [road(40), priv, priv, priv], 'condo', 100).designs[0];
    expect(mid.feasible).toBe(true);
    expect(mid.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(mid.floors.length).toBeGreaterThanOrEqual(5);
    expect(mid.totals!.deck).toBeLessThan(23);
    expect(mid.totals!.footprint).toBeLessThan(1.5 * PREFERRED_PLATE);
    const xs = mid.floors[0].rings[0].map((p) => p[0]);
    const ys = mid.floors[0].rings[0].map((p) => p[1]);
    expect(Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeGreaterThan(15); // no razor strip
    expect(front(mid.floors[0].rings)).toBeLessThan(2.01);
    expect(mid.notes.some((n) => /^Large site: the mid-rise programme is capped/.test(n))).toBe(true);
    reconcile(mid);
  });
});

// ------------------------------------------------------------------------------------- condo over shops

describe('condo over shops', () => {
  const plots: [string, XY[], EdgeSpec[], number | null][] = [
    ['2,000 m² on a 12 m road', rect(40, 50), [road(12), priv, priv, priv], null],
    ['4,800 m² on a 30 m road near a station', rect(60, 80), [road(30), priv, priv, priv], 300],
    ['3,600 m² corner', rect(60, 60), [roadK(20, 'a'), roadK(12, 'b'), priv, priv], null],
  ];
  for (const [label, plot, edges, st] of plots)
    it(`${label}: shops on the ground floor only, areas reconcile, every check passes`, () => {
      const { a, designs } = run(plot, edges, 'mixed', st);
      for (const d of designs) {
        expect(d.totals, d.name).toBeTruthy();
        expect(d.feasible, summary(d)).toBe(true);
        expect(d.checks.filter((c) => c.status === 'fail')).toEqual([]);
        reconcile(d);
        const t = d.totals!;
        const [ground, ...upper] = d.floors;
        expect(ground.retailArea).toBeGreaterThan(300);
        for (const f of upper) expect(f.retailArea).toBe(0);
        expect(Math.abs(t.retailGross - ground.retailArea)).toBeLessThan(1e-6);
        // ≤ 65% of the ground floor left after the residential lobby, and within the ย.7 commerce cap
        expect(ground.retailArea).toBeLessThanOrEqual(DESIGN.mixed.retailShare * (ground.area - ground.lobbyArea) + 0.5);
        expect(t.retailGross).toBeLessThanOrEqual(Math.min(a.use.retailCap, DESIGN.mixed.retailMax));
        expect(d.checks.find((c) => c.id === 'use-retail')?.status).toBe('pass');
        // shops count toward GFA and the EIA usable area
        expect(Math.abs(t.usable - (t.mainGross + t.lobbyGross + t.retailGross))).toBeLessThan(0.5);
        // parking: shops 1 per 60 m² + units ≥ 60 m², or 1 per 120 m² of the whole building when larger
        const req = requiredParking({
          type: 'mixed',
          gfaExParking: t.mainGross + t.lobbyGross + t.retailGross,
          height: t.deck,
          largeUnits: 0,
          retailArea: t.retailGross,
        });
        expect(t.parkingRequired).toBe(req.spaces);
        expect(t.parkingRequired).toBeGreaterThanOrEqual(Math.ceil(t.retailGross / 60));
        expect(t.parkingSupplied).toBeGreaterThanOrEqual(t.parkingRequired);
        // the shop floor clears MR55 ข้อ22's 3.50 m
        expect(ground.z1 - ground.z0).toBeGreaterThanOrEqual(3.5);
        const storeys = d.checks.find((c) => c.id === 'storeys')!;
        expect(storeys.status).toBe('pass');
        expect(storeys.value).toMatch(/^shop floor 4\.50 m/);
        expect(d.checks.find((c) => c.id === 'eia-retail')?.status).toBe('info');
      }
    });

  it('a corner plot lines both street faces with shops', () => {
    const one = run(rect(60, 60), [roadK(20, 'a'), priv, priv, priv], 'mixed', null).designs[0];
    const two = run(rect(60, 60), [roadK(20, 'a'), roadK(12, 'b'), priv, priv], 'mixed', null).designs[0];
    expect(two.totals!.retailGross).toBeGreaterThan(1.3 * one.totals!.retailGross);
    expect(two.street).toHaveLength(2);
    expect(one.street).toHaveLength(1);
  });

  it('no edge marked as a road: the shops face the front, and the missing road access is flagged', () => {
    const mid = run(rect(40, 50), [priv, priv, priv, priv], 'mixed', null).designs[0];
    expect(mid.totals!.retailGross).toBeGreaterThan(0);
    expect(mid.street).toHaveLength(1);
    expect(mid.checks.find((c) => c.id === 'access')?.status).toBe('fail');
  });

  it('EIA-light counts the shops in the usable area and stays under both triggers', () => {
    for (const plot of [rect(40, 50), rect(60, 80)]) {
      const e = run(plot, [road(12), priv, priv, priv], 'mixed', null).designs.find((d) => d.id === 'eialight')!;
      expect(e.feasible).toBe(true);
      expect(e.totals!.retailGross).toBeGreaterThan(0);
      expect(e.totals!.units).toBeLessThan(80);
      expect(e.totals!.usable).toBeLessThan(4000);
      expect(e.checks.find((c) => c.id === 'eia')!.value).toMatch(/shops included/);
      reconcile(e);
    }
  });

  it('a giant plot keeps the shops within the ย.7 commerce cap and under the 10,000 m² commercial EIA line', () => {
    const capped = run(rect(500, 500), [roadK(12, 'a'), roadK(12, 'b'), priv, priv], 'mixed', null);
    expect(capped.a.use.retailCap).toBe(5000);
    const near = run(rect(500, 500), [roadK(40, 'a'), roadK(20, 'b'), priv, priv], 'mixed', 100);
    expect(near.a.use.retailCap).toBe(Infinity);
    for (const [r, cap] of [
      [capped, 5000],
      [near, DESIGN.mixed.retailMax],
    ] as const)
      for (const d of r.designs) {
        expect(d.totals, d.name).toBeTruthy();
        expect(d.totals!.retailGross).toBeLessThanOrEqual(cap + 0.5);
        expect(d.totals!.retailGross).toBeGreaterThan(300);
        expect(d.checks.find((c) => c.id === 'use-retail')?.status).toBe('pass');
        reconcile(d);
      }
  });
});

// ------------------------------------------------------------------------------------- dormitory / serviced apartment

describe('serviced apartment / dormitory', () => {
  it('compact rooms: more rooms than condo units on the same plot, room-size check passes', () => {
    for (const [plot, edges, st] of [
      [rect(40, 50), [road(12), priv, priv, priv], null],
      [rect(60, 80), [road(30), priv, priv, priv], 300],
    ] as [XY[], EdgeSpec[], number | null][]) {
      const dorm = run(plot, edges, 'dorm', st).designs;
      const condo = run(plot, edges, 'condo', st).designs;
      for (const id of ['midrise', 'tower'] as const) {
        const d = dorm.find((x) => x.id === id)!;
        const c = condo.find((x) => x.id === id)!;
        expect(d.feasible, summary(d)).toBe(true);
        expect(d.checks.filter((x) => x.status === 'fail')).toEqual([]);
        reconcile(d);
        expect(d.totals!.units).toBeGreaterThan(1.4 * c.totals!.units);
        expect(d.totals!.retailGross).toBe(0);
        const unit = d.checks.find((x) => x.id === 'unit')!;
        expect(unit.label).toBe('Room size');
        expect(unit.status).toBe('pass');
        expect(unit.limit).toMatch(/dormitory room ≥ 12 m², ≥ 3 m wide/);
        expect(d.checks.find((x) => x.id === 'eia')!.value).toMatch(/ rooms · /);
        // 2.85 m room floors over a 4.2 m lobby (podium floors keep the 3.0 m parking height)
        for (const f of d.floors.filter((x) => x.level > 1 && x.part !== 'podium' && x.parkingArea === 0))
          expect(f.z1 - f.z0).toBeCloseTo(FLOOR.dorm.typical, 6);
        expect(d.floors[0].z1 - d.floors[0].z0).toBeCloseTo(FLOOR.dorm.ground, 6);
        expect(d.checks.find((x) => x.id === 'storeys')?.status).toBe('pass');
        // parking: no per-room rate for rooms < 60 m², so the large-building 1 per 120 m² governs
        const t = d.totals!;
        expect(t.parkingRequired).toBe(Math.ceil((t.mainGross + t.lobbyGross) / 120));
      }
    }
  });

  it('dormitory towers are slimmer (20 m deep) and EIA-light stays under 80 rooms', () => {
    const { designs } = run(rect(60, 80), [road(30), priv, priv, priv], 'dorm', 300);
    expect(towerOf(designs).notes.some((n) => /20 m deep/.test(n))).toBe(true);
    const e = designs.find((d) => d.id === 'eialight')!;
    expect(e.feasible).toBe(true);
    expect(e.totals!.units).toBeLessThan(80);
    expect(e.totals!.usable).toBeLessThan(4000);
    reconcile(e);
  });

});

describe('ground-floor parking note', () => {
  it('counts every bay the design supplies and names the floors that hold them', () => {
    let withBays = 0;
    for (const [w, d] of [[12, 20], [14, 22], [16, 24], [40, 50]] as const)
      for (const type of ['condo', 'mixed', 'dorm'] as const)
        for (const ds of run(rect(w, d), [road(12), priv, priv, priv], type, null).designs) {
          const note = ds.notes.find((n) => n.startsWith('Ground floor'));
          if (!note || !ds.totals) continue;
          expect(note).not.toMatch(/\b0 parking/);
          if (ds.floors[0].retailArea > 0.5) expect(note).toMatch(/m² of street-front shops/);
          if (ds.totals.parkingSupplied === 0) {
            expect(note).toMatch(/no parking required/);
            continue;
          }
          withBays++;
          // parking fills by area from the ground up, so a floor of flats can hold the last bays
          const m = note.match(/([\d,]+) parking bays? on floors? ([\d–, ]+)/);
          expect(m, note).toBeTruthy();
          expect(Number(m![1].replace(/,/g, ''))).toBe(ds.totals.parkingSupplied);
          const lv = ds.floors.filter((f) => f.parkingArea > 0.5).map((f) => f.level);
          expect(m![2].trim()).toBe(lv.length === 1 ? `${lv[0]}` : `${lv[0]}–${lv[lv.length - 1]}`);
        }
    expect(withBays).toBeGreaterThan(10);
  });

  it('a small dormitory needs no parking and says so', () => {
    const { designs } = run(rect(12, 20), [road(12), priv, priv, priv], 'dorm', null);
    const m = designs.find((d) => d.id === 'midrise')!;
    expect(m.totals!.parkingRequired).toBe(0);
    expect(m.notes).toContain('Ground floor: lobby; no parking required, so no parking floors and no basement.');
  });
});

describe('partial top floor trimming (no thin sliver wings)', () => {
  it('cutting a U-shaped courtyard plate never leaves sub-6 m razor wings', () => {
    // U-shape: 80 m wide × 60 m deep, 15 m wings, 50 × 45 m courtyard opening on y = 0
    const uRing: XY[] = [
      [0, 0],
      [15, 0],
      [15, 45],
      [65, 45],
      [65, 0],
      [80, 0],
      [80, 60],
      [0, 60],
    ];
    const uPaths = ringsToPaths([uRing]);
    const full = pathsArea(uPaths);
    for (const frac of [0.45, 0.55, 0.65, 0.72, 0.78, 0.85, 0.92]) {
      const target = full * frac;
      const cut = cutToArea(uPaths, target, [1, 0]);
      const a = pathsArea(cut);
      expect(a).toBeLessThanOrEqual(target + 0.5);
      expect(a).toBeGreaterThan(0.5 * target);
      const clean = pathsArea(openPaths(cut, 6, 30));
      expect(clean / a, `frac=${frac}`).toBeGreaterThanOrEqual(0.95);
    }
  });

  it('~5,700 m² dorm plot with 8 m private road leaves no thin sliver wing on its partial top floor', () => {
    const pRoad: EdgeSpec = { kind: 'road', roadWidth: 8, isPublic: false, roadName: 'Soi', roadKey: 's' };
    const { designs } = run(rect(85, 67), [pRoad, priv, priv, priv], 'dorm', null);
    const mid = designs.find((d) => d.id === 'midrise')!;
    expect(mid.feasible).toBe(true);
    reconcile(mid);
    const top = mid.floors[mid.floors.length - 1];
    const topPaths = ringsToPaths(top.rings);
    const topA = pathsArea(topPaths);
    const cleanA = pathsArea(openPaths(topPaths, 6, 30));
    expect(cleanA / topA).toBeGreaterThanOrEqual(0.95);
  });
});
