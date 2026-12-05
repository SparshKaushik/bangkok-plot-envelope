import { describe, expect, it } from 'vitest';
import { analyseSite } from './analysis';
import { buildEnvelope } from './envelope';
import { generateDesigns, type Design } from './designs';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput } from './types';
import type { XY } from '../geo/local';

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
  expect(Math.abs(t.mainGross + t.parkingGross + t.lobbyGross - t.grossAll)).toBeLessThan(0.5);
  expect(Math.abs(t.net + t.core - t.mainGross)).toBeLessThan(0.5);
  for (const f of d.floors) expect(Math.abs(f.mainArea + f.parkingArea + f.lobbyArea - f.area)).toBeLessThan(0.5);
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
