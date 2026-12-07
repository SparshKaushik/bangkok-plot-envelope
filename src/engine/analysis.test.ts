import { describe, expect, it } from 'bun:test';
import {
  analyseSite,
  cornerSplays,
  edgeSetback,
  floorsUnder23,
  hotelParking,
  openSpaceRequired,
  requiredParking,
  roadSetbackR3,
} from './analysis';
import { FLOOR } from './constants';
import { buildEnvelope } from './envelope';
import { DEFAULT_TOGGLES, type EdgeSpec, type SiteInput } from './types';
import type { XY } from '../geo/local';

// 40 m (frontage, along x) × 50 m deep rectangle, road along the bottom edge (edge 0: (0,0)->(40,0)).
const rect: XY[] = [
  [0, 0],
  [40, 0],
  [40, 50],
  [0, 50],
];
const road = (W: number, extra: Partial<EdgeSpec> = {}): EdgeSpec => ({
  kind: 'road',
  roadWidth: W,
  isPublic: true,
  roadName: 'Test Rd',
  roadKey: 'r1',
  ...extra,
});
const priv: EdgeSpec = { kind: 'private' };
const site = (over: Partial<SiteInput> = {}): SiteInput => ({
  plot: rect,
  edges: [road(12), priv, priv, priv],
  zone: 'ย.7',
  stationDistance: 900,
  type: 'condo',
  toggles: { ...DEFAULT_TOGGLES },
  ...over,
});

describe('road setback R3', () => {
  it('matches the worked table in research 02 §3.3', () => {
    expect(roadSetbackR3(4)).toBe(4);
    expect(roadSetbackR3(6)).toBe(3);
    expect(roadSetbackR3(8)).toBe(2);
    expect(roadSetbackR3(12)).toBeCloseTo(1.2);
    expect(roadSetbackR3(16)).toBeCloseTo(1.6);
    expect(roadSetbackR3(20)).toBeCloseTo(2);
    expect(roadSetbackR3(30)).toBe(2);
  });
  it('regime C takes at least 6 m everywhere', () => {
    expect(edgeSetback(road(30), 'C')).toBe(6);
    expect(edgeSetback(priv, 'C')).toBe(6);
    expect(edgeSetback(priv, 'B')).toBe(3);
    expect(edgeSetback({ kind: 'water', waterWidth: 12 }, 'B')).toBe(6);
    expect(edgeSetback({ kind: 'water', largeWater: true }, 'C')).toBe(12);
  });
  it('private soi is at least the neighbour-land setback', () => {
    expect(edgeSetback(road(12, { isPublic: false }), 'B')).toBe(3);
  });
});

describe('site analysis', () => {
  it('FAR 5 and bonus cap', () => {
    const a = analyseSite(site());
    expect(a.area).toBeCloseTo(2000);
    expect(a.gfaFar).toBeCloseTo(10000);
    const b = analyseSite(site({ toggles: { ...DEFAULT_TOGGLES, farBonusPct: 50 } }));
    expect(b.far).toBeCloseTo(6); // capped at +20%
  });
  it('condo > 10,000 m² gated by road or station', () => {
    expect(analyseSite(site()).use.gfaCap).toBe(10000);
    expect(analyseSite(site({ stationDistance: 450 })).use.gfaCap).toBe(Infinity);
    // ≥ 30 m road but frontage only 40 m ≥ 30 → eligible
    expect(analyseSite(site({ edges: [road(30), priv, priv, priv] })).use.eligible).toBe(true);
    // ≥ 30 m road with 20 m frontage → not eligible
    const narrow: XY[] = [
      [0, 0],
      [20, 0],
      [20, 50],
      [0, 50],
    ];
    expect(analyseSite(site({ plot: narrow, edges: [road(30), priv, priv, priv] })).use.eligible).toBe(false);
    // continuity toggle off → road branch fails
    expect(
      analyseSite(site({ edges: [road(30), priv, priv, priv], toggles: { ...DEFAULT_TOGGLES, roadConnects: false } })).use.eligible,
    ).toBe(false);
    // private road never qualifies
    expect(analyseSite(site({ edges: [road(30, { isPublic: false }), priv, priv, priv] })).use.eligible).toBe(false);
    // station override
    expect(analyseSite(site({ toggles: { ...DEFAULT_TOGGLES, station: 'yes' } })).use.eligible).toBe(true);
    expect(analyseSite(site({ stationDistance: 100, toggles: { ...DEFAULT_TOGGLES, station: 'no' } })).use.eligible).toBe(false);
  });
  it('office and hotel gating', () => {
    expect(analyseSite(site({ type: 'office' })).use.gfaCap).toBe(1000);
    expect(analyseSite(site({ type: 'office', edges: [road(16), priv, priv, priv] })).use.gfaCap).toBe(10000);
    expect(analyseSite(site({ type: 'office', stationDistance: 10 })).use.gfaCap).toBe(10000); // > 10,000 banned regardless
    expect(analyseSite(site({ type: 'hotel' })).use.roomCap).toBe(50);
    expect(analyseSite(site({ type: 'hotel', edges: [road(16), priv, priv, priv] })).use.roomCap).toBe(Infinity);
  });
  it('R10 gates regime C', () => {
    expect(analyseSite(site({ edges: [road(8), priv, priv, priv] })).regimeC.available).toBe(false);
    expect(analyseSite(site({ edges: [road(10), priv, priv, priv] })).regimeC.available).toBe(true);
    const a = analyseSite(site({ edges: [road(12), priv, priv, priv] }));
    expect(a.regimeC.gfaCap).toBe(30000);
    expect(analyseSite(site({ edges: [road(18), priv, priv, priv] })).regimeC.gfaCap).toBe(Infinity);
    const narrow: XY[] = [
      [0, 0],
      [10, 0],
      [10, 50],
      [0, 50],
    ];
    expect(analyseSite(site({ plot: narrow, edges: [road(20), priv, priv, priv] })).regimeC.available).toBe(false);
  });
  it('regime B cap stays strictly below 10,000 m²', () => {
    const big: XY[] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    const a = analyseSite(site({ plot: big, stationDistance: 100 }));
    expect(a.gfaCap.B).toBeLessThan(10000);
    expect(a.gfaCap.C).toBeCloseTo(30000); // 12 m road → ≤ 30,000; FAR allows 50,000
  });
  it('2:1 plane measured from the far road boundary', () => {
    const a = analyseSite(site());
    expect(a.governing.B?.key).toBe('r1');
    const pl = a.planes.B[0];
    // At the near road boundary (y=0) height = 2W = 24; at y = 10 → 44.
    const h = (x: number, y: number) => 2 * ((x - pl.p[0]) * pl.n[0] + (y - pl.p[1]) * pl.n[1]);
    expect(h(20, 0)).toBeCloseTo(24);
    expect(h(5, 10)).toBeCloseTo(44);
  });
  it('corner plot: nearest road governs, narrower on a tie', () => {
    const edges = [road(30, { roadKey: 'wide', roadName: 'Wide' }), road(8, { roadKey: 'soi', roadName: 'Soi' }), priv, priv];
    const a = analyseSite(site({ edges }));
    // setback 8 m soi = 2 m, 30 m road = 2 m → tie → narrower governs
    expect(a.governing.B?.key).toBe('soi');
    expect(a.governing.B?.effWidth).toBe(8);
    // R1c: the soi is treated as wide as the 30 m road it meets at the corner
    const b = analyseSite(site({ edges, toggles: { ...DEFAULT_TOGGLES, cornerRelaxation: true } }));
    expect(b.governing.B?.key).toBe('soi');
    expect(b.governing.B?.effWidth).toBe(30);
  });
  it('no public road: no plane, regime C unavailable', () => {
    const a = analyseSite(site({ edges: [priv, priv, priv, priv] }));
    expect(a.governing.B).toBeNull();
    expect(a.planes.B).toHaveLength(0);
    expect(a.regimeC.available).toBe(false);
  });
});

describe('parking and open space', () => {
  it('hotel room scale', () => {
    expect(hotelParking(20)).toBe(10);
    expect(hotelParking(50)).toBe(14);
    expect(hotelParking(100)).toBe(24);
    expect(hotelParking(150)).toBe(29);
  });
  it('large building floor 1 per 120 m²', () => {
    expect(requiredParking({ type: 'condo', gfaExParking: 6000, height: 22, largeUnits: 0 }).spaces).toBe(50);
    expect(requiredParking({ type: 'condo', gfaExParking: 900, height: 9, largeUnits: 3 }).spaces).toBe(3);
    // ≥ 15 m and > 1,000 m² is also "large"
    expect(requiredParking({ type: 'condo', gfaExParking: 1200, height: 16, largeUnits: 0 }).spaces).toBe(10);
    expect(requiredParking({ type: 'office', gfaExParking: 6000, height: 22 }).spaces).toBe(100);
  });
  it('open space takes the max of OSR, land share, floor share', () => {
    const o = openSpaceRequired('condo', 2000, 10000, 1200);
    expect(o.osr).toBeCloseTo(600);
    expect(o.land).toBeCloseTo(600);
    expect(o.required).toBeCloseTo(600);
    const h = openSpaceRequired('hotel', 2000, 10000, 1500);
    expect(h.required).toBeCloseTo(600); // OSR governs over 10% land
    expect(h.governs).toBe('OSR');
  });
});

describe('R14 front open space and R4 corner splay', () => {
  const rect: XY[] = [
    [0, 0],
    [40, 0],
    [40, 50],
    [0, 50],
  ];
  it('no public frontage: 12 m front band along the private access road', () => {
    const edges: EdgeSpec[] = [{ kind: 'road', roadWidth: 6, isPublic: false, roadName: 'Soi X', roadKey: 'x' }, priv, priv, priv];
    const a = analyseSite({ plot: rect, edges, zone: 'ย.7', stationDistance: null, type: 'condo', toggles: { ...DEFAULT_TOGGLES } });
    expect(a.frontBand?.edges).toEqual([0]);
    expect(a.setbacks.B[0]).toBe(12);
    expect(a.rules.find((r) => r.id === 'front-open')?.status).toBe('binding');
  });
  it('public frontage: no front band', () => {
    const edges: EdgeSpec[] = [{ kind: 'road', roadWidth: 12, isPublic: true, roadName: 'Rd', roadKey: 'r' }, priv, priv, priv];
    const a = analyseSite({ plot: rect, edges, zone: 'ย.7', stationDistance: null, type: 'condo', toggles: { ...DEFAULT_TOGGLES } });
    expect(a.frontBand).toBeNull();
  });
  it('splay at an acute corner of two narrow roads, none at a right angle or a reflex corner', () => {
    const tri: XY[] = [
      [0, 0],
      [60, 0],
      [0, 40],
    ];
    const road = (w: number, k: string): EdgeSpec => ({ kind: 'road', roadWidth: w, isPublic: true, roadName: k, roadKey: k });
    // corners: (0,0) 90°, (60,0) ~33.7°, (0,40) ~56.3°
    const s = cornerSplays(tri, [road(6, 'a'), road(6, 'b'), road(6, 'c')]);
    expect(s.length).toBe(3); // all < 135°, 90° included
    const sw = cornerSplays(tri, [road(12, 'a'), road(12, 'b'), road(12, 'c')]);
    expect(sw.length).toBe(0); // no narrow road
    const L: XY[] = [
      [0, 0],
      [40, 0],
      [40, 20],
      [20, 20],
      [20, 40],
      [0, 40],
    ];
    const sl = cornerSplays(
      L,
      L.map((_, i) => road(6, 'r' + i)),
    );
    expect(sl.length).toBe(5); // the reflex corner at (20,20) gets none
  });
  // R3 sets back ≥ 2 m from roads 3–8 m wide; the setback tip at a corner of angle θ is 2/sin(θ/2) from the
  // vertex and the splay's hypotenuse 4·cos(θ/2): the splay would bind only if sin θ > 1. Never for buildings.
  it('splay never cuts deeper than the road setbacks (it governs fences, not buildings)', () => {
    const tri: XY[] = [
      [0, 0],
      [80, 0],
      [0, 50],
    ];
    const road = (w: number, k: string): EdgeSpec => ({ kind: 'road', roadWidth: w, isPublic: true, roadName: k, roadKey: k });
    const input: SiteInput = {
      plot: tri,
      edges: [road(8, 'a'), road(8, 'b'), priv],
      zone: 'ย.7',
      stationDistance: null,
      type: 'condo',
      toggles: { ...DEFAULT_TOGGLES },
    };
    const a = analyseSite(input);
    const withSplay = buildEnvelope(input, a, 'B').footprintArea;
    const without = buildEnvelope(input, { ...a, splays: [] }, 'B').footprintArea;
    expect(Math.abs(withSplay - without)).toBeLessThan(0.01);
  });
});

describe('governing road per regime and corner relaxation', () => {
  const road = (w: number, k: string): EdgeSpec => ({ kind: 'road', roadWidth: w, isPublic: true, roadName: k, roadKey: k });
  const box = (w: number, d: number): XY[] => [
    [0, 0],
    [w, 0],
    [w, d],
    [0, d],
  ];
  const run = (plot: XY[], edges: EdgeSpec[], cornerRelaxation = false) => {
    const input: SiteInput = {
      plot,
      edges,
      zone: 'ย.7',
      stationDistance: 100,
      type: 'office',
      toggles: { ...DEFAULT_TOGGLES, cornerRelaxation },
    };
    const a = analyseSite(input);
    return { a, B: buildEnvelope(input, a, 'B'), C: buildEnvelope(input, a, 'C') };
  };
  it('regime C: every road is 6 m away, so the narrower road governs', () => {
    const { a } = run(box(60, 60), [road(30, 'wide'), road(6, 'soi'), priv, priv]);
    expect(a.governing.B?.key).toBe('wide'); // B: 30 m road setback 2 m < soi 3 m
    expect(a.governing.C?.key).toBe('soi');
  });
  it('corner relaxation never reduces the envelope', () => {
    const plot = box(100, 25);
    const edges = [road(30, 'wide'), road(12, 'narrow'), priv, priv];
    const off = run(plot, edges, false);
    const on = run(plot, edges, true);
    expect(on.C.volume).toBeGreaterThanOrEqual(off.C.volume - 1e-6);
    expect(on.B.volume).toBeGreaterThanOrEqual(off.B.volume - 1e-6);
  });
  it('corner relaxation does not apply to roads on opposite sides', () => {
    const { a } = run(box(30, 200), [road(10, 'front'), priv, road(30, 'back'), priv], true);
    expect(a.governing.B?.key).toBe('front');
    expect(a.governing.B?.effWidth).toBe(10);
  });
  it('corner plot 2:1 plane takes lower envelope of all public roads by default, and wider road under MR55 ข้อ 46 relaxation', () => {
    const plot = box(55, 55);
    // South edge (y=0): 30 m road; West edge (x=0): 10 m road. Point (50, 6) is 6 m behind wide road and 50 m from narrow road.
    const edges = [road(30, 'wide'), priv, priv, road(10, 'narrow')];
    const evalH = (planes: { p: XY; n: XY }[], x: number, y: number) =>
      Math.min(...planes.map((pl) => 2 * ((x - pl.p[0]) * pl.n[0] + (y - pl.p[1]) * pl.n[1])));
    const off = run(plot, edges, false);
    const on = run(plot, edges, true);
    // Both unrelaxed and MR55 ข้อ 46 relaxed must cap (50, 6) at 2 * (30 + 6) = 72 m (never 120 m or 160 m!).
    expect(evalH(off.a.planes.C, 50, 6)).toBeCloseTo(72, 1);
    expect(evalH(on.a.planes.C, 50, 6)).toBeCloseTo(72, 1);
    // Point (6, 50) near narrow road is 2 * (10 + 6) = 32 m without relaxation, relaxed to 2 * (30 + 50) = 160 m with ข้อ 46.
    expect(evalH(off.a.planes.C, 6, 50)).toBeCloseTo(32, 1);
    expect(evalH(on.a.planes.C, 6, 50)).toBeCloseTo(160, 1);
  });
});

describe('condo over shops and dormitory', () => {
  it('both are housing: the condo use gate (ข้อ ๑๔ (๑๑)) and 30% open space', () => {
    for (const type of ['mixed', 'dorm'] as const) {
      const a = analyseSite(site({ type }));
      expect(a.use.gfaCap).toBe(10000);
      expect(a.rules.find((r) => r.id === 'use')!.clause).toBe('ข้อ ๑๔ (๑๑), ๓๖(๔), ๓๗');
      expect(analyseSite(site({ type, stationDistance: 450 })).use.gfaCap).toBe(Infinity);
      expect(analyseSite(site({ type, edges: [road(30), priv, priv, priv] })).use.eligible).toBe(true);
      expect(openSpaceRequired(type, 2000, 1000, 500).land).toBeCloseTo(600);
      expect(openSpaceRequired(type, 2000, 1000, 2500).floor).toBeCloseTo(750);
      expect(a.rules.find((r) => r.id === 'land-open')!.value).toMatch(/^≥ 30% of site/);
    }
  });
  it('shops follow the ย.7 commerce tiers (ข้อ ๑๔ (๑๒)): 5,000 m² anywhere, 10,000 m² on a 16 m road, more on 30 m or near a station', () => {
    const cap = (over: Partial<SiteInput>) => analyseSite(site({ type: 'mixed', ...over })).use.retailCap;
    expect(cap({})).toBe(5000); // 12 m road, station 900 m away
    expect(cap({ edges: [road(16), priv, priv, priv] })).toBe(10000);
    expect(cap({ edges: [road(30), priv, priv, priv] })).toBe(Infinity);
    expect(cap({ stationDistance: 300 })).toBe(Infinity);
    // the 16 m tier needs 16 m of frontage on that road, and a road that runs through
    const narrow: XY[] = [
      [0, 0],
      [12, 0],
      [12, 50],
      [0, 50],
    ];
    expect(cap({ plot: narrow, edges: [road(16), priv, priv, priv] })).toBe(5000);
    expect(cap({ edges: [road(16), priv, priv, priv], toggles: { ...DEFAULT_TOGGLES, roadConnects: false } })).toBe(5000);
    for (const type of ['condo', 'dorm', 'hotel', 'office'] as const) {
      expect(analyseSite(site({ type })).use.retailCap).toBe(Infinity);
      expect(analyseSite(site({ type })).rules.find((r) => r.id === 'use-retail')).toBeUndefined();
    }
    const r = analyseSite(site({ type: 'mixed' })).rules.find((x) => x.id === 'use-retail')!;
    expect(r.clause).toBe('ข้อ ๑๔ (๑๒), ๓๖, ๓๗');
    expect(r.value).toMatch(/shops capped at 5,000 m²/);
    expect(r.status).toBe('applies');
    expect(analyseSite(site({ type: 'mixed', stationDistance: 300 })).rules.find((x) => x.id === 'use-retail')!.status).toBe('pass');
  });
  it('parking: shops at 1 per 60 m² plus large units, rounded per use; the 1 per 120 m² floor covers the whole building', () => {
    // small building: shops alone, rounded up
    expect(requiredParking({ type: 'mixed', gfaExParking: 900, height: 9, largeUnits: 0, retailArea: 130 }).spaces).toBe(3);
    expect(requiredParking({ type: 'mixed', gfaExParking: 900, height: 9, largeUnits: 2, retailArea: 130 }).spaces).toBe(5);
    // large building: 6,000 m² → 50; 1,800 m² of shops alone would need 30
    const big = requiredParking({ type: 'mixed', gfaExParking: 6000, height: 22, largeUnits: 0, retailArea: 1800 });
    expect(big.spaces).toBe(50);
    expect(big.byUse).toBe(30);
    expect(big.basis).toMatch(/^large building: 1 per 120 m² \(by use 30: shops 1 per 60 m²/);
    // a shop-heavy building: the use sum governs
    expect(requiredParking({ type: 'mixed', gfaExParking: 6000, height: 22, largeUnits: 0, retailArea: 4000 }).spaces).toBe(67);
    // dormitory rooms < 60 m² carry no per-room rate: only the large-building floor applies
    expect(requiredParking({ type: 'dorm', gfaExParking: 900, height: 9, largeUnits: 0 }).spaces).toBe(0);
    expect(requiredParking({ type: 'dorm', gfaExParking: 6000, height: 22, largeUnits: 0 }).spaces).toBe(50);
    const rule = analyseSite(site({ type: 'mixed' })).rules.find((r) => r.id === 'parking')!;
    expect(rule.value).toMatch(/^Shops 1 per 60 m² \+ 1 per unit ≥ 60 m²/);
    expect(rule.detail).toMatch(/MR7 \(Bangkok\)/);
  });
  it('room minimums (R20) and floor-to-floor heights (R19)', () => {
    const dorm = analyseSite(site({ type: 'dorm' }));
    const rooms = dorm.rules.find((r) => r.id === 'rooms')!;
    expect(rooms.value).toMatch(/^Dormitory room ≥ 12 m² and ≥ 3 m wide; apartment unit ≥ 20 m² → designs use 22 m² studios/);
    expect(rooms.clause).toBe('MR55 ข้อ19–21; BMA27, BMA30 (R20)');
    expect(analyseSite(site({ type: 'mixed' })).rules.find((r) => r.id === 'rooms')!.value).toMatch(/^Unit ≥ 20 m²/);
    expect(analyseSite(site({ type: 'hotel' })).rules.find((r) => r.id === 'rooms')).toBeUndefined();
    // compact dormitory floors: 4.2 + 6 × 2.85 = 21.3 m, seven storeys under 23 m
    expect(floorsUnder23(FLOOR.dorm)).toBe(7);
    expect(floorsUnder23(FLOOR.condo)).toBe(7);
    expect(dorm.rules.find((r) => r.id === 'storeys')!.value).toBe('Rooms ≥ 2.60 m → designs use 2.85 m over a 4.2 m lobby');
    const mixed = analyseSite(site({ type: 'mixed' })).rules.find((r) => r.id === 'storeys')!;
    expect(mixed.value).toBe('Shops ≥ 3.50 m, rooms ≥ 2.60 m → designs use 4.5 m shop floor, 3.00 m above');
    expect(mixed.clause).toBe('MR55 ข้อ22 (R19)');
  });
  it('EIA: 80 rooms / units or 4,000 m² usable (shops included); the 2025 commercial notice is flagged for shops', () => {
    expect(analyseSite(site({ type: 'dorm' })).rules.find((r) => r.id === 'eia')!.value).toMatch(/^≥ 80 rooms or ≥ 4,000 m² usable → EIA/);
    const m = analyseSite(site({ type: 'mixed' }));
    expect(m.rules.find((r) => r.id === 'eia')!.value).toMatch(/^≥ 80 units or ≥ 4,000 m² usable \(shops included\)/);
    const c = m.rules.find((r) => r.id === 'eia-retail')!;
    expect(c.clause).toBe('MNRE (ฉบับที่ 2) 2568 item 27');
    expect(c.status).toBe('info');
    expect(analyseSite(site({ type: 'condo' })).rules.find((r) => r.id === 'eia-retail')).toBeUndefined();
  });
});
