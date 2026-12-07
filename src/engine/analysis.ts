// Site analysis: everything that follows from the plot, its edges, the zone and the building type,
// before any geometry is generated. Pure and deterministic; unit-tested.
import { signedArea, type XY } from '../geo/local';
import {
  COMMERCE_Y7,
  HIGH_RISE_H,
  DESIGN,
  EIA,
  EIA_COMMERCIAL,
  EXTRA_LARGE_GFA,
  FLOOR,
  FLOOR_OPEN_SPACE,
  HR_SETBACK,
  LAND_OPEN_SPACE,
  MIN_STOREY,
  PARKING_RATE,
  ROOM_MIN,
  ZONE_Y7,
} from './constants';
import { isResidential, type BuildingType, type EdgeSpec, type Regime, type RuleLine, type SiteInput } from './types';

export interface RoadFrontage {
  key: string;
  name: string;
  width: number;
  isPublic: boolean;
  frontage: number; // summed edge length on this road (m)
  edges: number[];
}

export interface Governing extends RoadFrontage {
  /** Width the 2:1 plane is measured with (the wider road's, under the R1c corner relaxation). */
  effWidth: number;
  relaxedBy: string | null;
}

/** Do two road frontages meet at a plot corner (an edge of one is adjacent to an edge of the other)? */
function meetAtCorner(a: RoadFrontage, b: RoadFrontage, n: number): boolean {
  return a.edges.some((i) => b.edges.includes((i + 1) % n) || b.edges.includes((i - 1 + n) % n));
}

export interface PlaneLine {
  /** Point on the far road boundary and inward unit normal; height = 2 * (n · (P − p)). */
  p: XY;
  n: XY;
  roadKey: string;
}

export interface UseGate {
  /** Max GFA allowed by the use rules (m²), Infinity if unlimited. */
  gfaCap: number;
  /** Max hotel rooms (Infinity if unlimited). */
  roomCap: number;
  /** Max shop / commerce floor area (ข้อ ๑๔ (๑๒)); Infinity when unlimited or the type has no shops. */
  retailCap: number;
  eligible: boolean;
  via: 'station' | 'road' | null;
  rule: string;
  detail: string;
  /** Condo over shops: the commerce gate on the shop floor area, applied on top of the residential gate. */
  retail?: { cap: number; via: 'station' | 'road' | null; rule: string; detail: string };
}

export interface SiteAnalysis {
  area: number;
  far: number;
  gfaFar: number;
  roads: RoadFrontage[];
  stationWithin500: boolean;
  stationKnown: boolean;
  use: UseGate;
  /** R10 frontage: regime C available? */
  regimeC: { available: boolean; reason: string; gfaCap: number };
  /** Setback per edge per regime (m from the plot edge). */
  setbacks: Record<Regime, number[]>;
  /** R4 corner splays: triangles cut from the buildable area where two roads meet. */
  splays: XY[][];
  /** R14 front open space (no public frontage): the access road's edges and the band depth. */
  frontBand: { edges: number[]; depth: number; road: string } | null;
  /** Governing road for the 2:1 plane per regime (null = no public frontage). */
  governing: Record<Regime, Governing | null>;
  planes: Record<Regime, PlaneLine[]>;
  /** Effective GFA cap per regime, combining FAR, use gating and regime thresholds. */
  gfaCap: Record<Regime, number>;
  /** Cap on total floor area incl. parking (building-control thresholds: B < 10,000 m², R10 30,000 m²). */
  grossCap: Record<Regime, number>;
  rules: RuleLine[];
}

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

/** R2/R3 road setback from the road boundary (BMA50 / MR55 ข้อ41) for buildings > 2 storeys or > 8 m. */
export function roadSetbackR3(W: number): number {
  if (W < 10) return Math.max(0, 6 - W / 2); // 6 m from centreline (covers R2's 3 m for W < 6)
  if (W <= 20) return W / 10;
  return 2;
}

/** Waterway setback (R5, MR55 ข้อ42). */
export function waterSetback(width: number, large: boolean): number {
  if (large) return 12;
  return width < 10 ? 3 : 6;
}

/** Side/rear setback to private land, regime B: openings at 3 m because the building exceeds 9 m (R6, D2). */
export const PRIVATE_SETBACK_B = 3;

export function edgeSetback(e: EdgeSpec, regime: Regime): number {
  let s: number;
  switch (e.kind) {
    case 'road': {
      const W = e.roadWidth ?? 6;
      s = roadSetbackR3(W);
      if (!e.isPublic) s = Math.max(s, PRIVATE_SETBACK_B); // private soi: also treat as neighbour land
      break;
    }
    case 'water':
      s = waterSetback(e.waterWidth ?? 5, !!e.largeWater);
      break;
    default:
      s = PRIVATE_SETBACK_B;
  }
  return regime === 'C' ? Math.max(s, HR_SETBACK) : s;
}

/** R14 front open space depth for buildings above 3 storeys (6 m at 3 storeys or fewer). */
export const FRONT_BAND_HIGH = 12;
const SPLAY_LEG = 4;

/**
 * R4 (BMA51): where two road edges meet at < 135° and either road is 3–8 m wide, cut the corner with
 * a triangle of 4 m legs. Plot ring is counter-clockwise; reflex corners need no splay.
 */
export function cornerSplays(plot: XY[], edges: EdgeSpec[]): XY[][] {
  const n = plot.length;
  const out: XY[][] = [];
  const narrow = (e: EdgeSpec) => e.kind === 'road' && (e.roadWidth ?? 0) >= 3 && (e.roadWidth ?? 0) <= 8;
  for (let i = 0; i < n; i++) {
    const ep = edges[(i - 1 + n) % n];
    const en = edges[i];
    if (ep?.kind !== 'road' || en?.kind !== 'road' || !(narrow(ep) || narrow(en))) continue;
    const V = plot[i];
    const P = plot[(i - 1 + n) % n];
    const N = plot[(i + 1) % n];
    const lp = Math.hypot(P[0] - V[0], P[1] - V[1]);
    const ln = Math.hypot(N[0] - V[0], N[1] - V[1]);
    if (lp < 1e-6 || ln < 1e-6) continue;
    const u: XY = [(P[0] - V[0]) / lp, (P[1] - V[1]) / lp];
    const w: XY = [(N[0] - V[0]) / ln, (N[1] - V[1]) / ln];
    const convex = (V[0] - P[0]) * (N[1] - V[1]) - (V[1] - P[1]) * (N[0] - V[0]) > 0;
    const angle = (Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1]))) * 180) / Math.PI;
    if (!convex || angle >= 135) continue;
    const a = Math.min(SPLAY_LEG, lp);
    const b = Math.min(SPLAY_LEG, ln);
    out.push([V, [V[0] + a * w[0], V[1] + a * w[1]], [V[0] + b * u[0], V[1] + b * u[1]]]);
  }
  return out;
}

export function hotelParking(rooms: number): number {
  if (rooms <= 0) return 0;
  if (rooms <= 100) return 10 + Math.ceil(Math.max(0, rooms - 30) / 5);
  return 10 + 14 + Math.ceil((rooms - 100) / 10);
}

export interface ParkingInput {
  type: BuildingType;
  gfaExParking: number;
  height: number;
  units?: number; // condo units
  largeUnits?: number; // condo units ≥ 60 m²
  rooms?: number;
  officeArea?: number;
  /** Shop floor area (condo over shops). */
  retailArea?: number;
}

/** A "large building" for parking: > 2,000 m², or ≥ 15 m tall and > 1,000 m² (R26/R27, BMA83/85). */
export const largeForParking = (gfaExParking: number, height: number) => gfaExParking > 2000 || (height >= 15 && gfaExParking > 1000);

/**
 * Required parking (R26/R27, BMA83–85). Each use is rounded up on its own and summed ("round up each use"); a large
 * building needs the greater of that sum and 1 per 120 m² of its floor area (parking excluded from the base).
 * Condo over shops: shops 1 per 60 m² (commercial) + units ≥ 60 m² one each, so the shops count in proportion to
 * their area while the 1 per 120 m² floor covers the whole building.
 */
export function requiredParking(p: ParkingInput): { spaces: number; basis: string; byUse: number; byArea: number } {
  let byUse = 0;
  let basis = '';
  if (p.type === 'condo') {
    byUse = p.largeUnits ?? 0;
    basis = '1 per unit ≥ 60 m²';
  } else if (p.type === 'dorm') {
    byUse = p.largeUnits ?? 0;
    basis = 'rooms < 60 m² carry no per-room rate';
  } else if (p.type === 'mixed') {
    const shops = Math.ceil(Math.max(0, p.retailArea ?? 0) / PARKING_RATE.commercial);
    byUse = shops + (p.largeUnits ?? 0);
    basis = `shops 1 per ${PARKING_RATE.commercial} m² (${shops}) + 1 per unit ≥ 60 m² (${p.largeUnits ?? 0})`;
  } else if (p.type === 'hotel') {
    byUse = hotelParking(p.rooms ?? 0);
    basis = 'hotel room scale';
  } else {
    byUse = Math.ceil((p.officeArea ?? p.gfaExParking) / PARKING_RATE.office);
    basis = `1 per ${PARKING_RATE.office} m² office`;
  }
  const byArea = largeForParking(p.gfaExParking, p.height) ? Math.ceil(p.gfaExParking / PARKING_RATE.large) : 0;
  if (byArea > byUse)
    return {
      spaces: byArea,
      basis: `large building: 1 per ${PARKING_RATE.large} m²${p.type === 'mixed' ? ` (by use ${byUse}: ${basis})` : ''}`,
      byUse,
      byArea,
    };
  return { spaces: byUse, basis, byUse, byArea };
}

export function openSpaceRequired(type: BuildingType, siteArea: number, gfa: number, largestFloor: number) {
  const osr = (ZONE_Y7.osrPct / 100) * gfa;
  const land = LAND_OPEN_SPACE[type] * siteArea;
  const floor = FLOOR_OPEN_SPACE[type] * largestFloor;
  const req = Math.max(osr, land, floor);
  const governs = req === osr ? 'OSR' : req === land ? 'land' : 'floor';
  return { required: req, osr, land, floor, planted: osr / 2, governs };
}

/** Storeys of a full-height stack (ground + typical floors) with the roof deck below 23 m. */
export function floorsUnder23(F: { ground: number; typical: number }): number {
  let z = F.ground;
  let n = 1;
  while (z + F.typical < HIGH_RISE_H - 0.1 + 1e-9) {
    z += F.typical;
    n++;
  }
  return n;
}

export function analyseSite(input: SiteInput): SiteAnalysis {
  const { plot, edges, type, toggles } = input;
  const area = Math.abs(signedArea(plot));
  const bonus = Math.min(Math.max(toggles.farBonusPct, 0), ZONE_Y7.bonusCapPct) / 100;
  const far = ZONE_Y7.far * (1 + bonus);
  const gfaFar = far * area;
  const rules: RuleLine[] = [];

  // --- road frontages, grouped per road
  const groups = new Map<string, RoadFrontage>();
  edges.forEach((e, i) => {
    if (e.kind !== 'road') return;
    const key = e.roadKey ?? `edge-${i}`;
    const a = plot[i];
    const b = plot[(i + 1) % plot.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const g = groups.get(key);
    if (g) {
      g.frontage += len;
      g.edges.push(i);
      g.width = Math.min(g.width, e.roadWidth ?? 6);
      g.isPublic = g.isPublic && !!e.isPublic;
    } else {
      groups.set(key, {
        key,
        name: e.roadName || 'Unnamed road',
        width: e.roadWidth ?? 6,
        isPublic: !!e.isPublic,
        frontage: len,
        edges: [i],
      });
    }
  });
  const roads = [...groups.values()].sort((p, q) => q.width - p.width);
  const publicRoads = roads.filter((r) => r.isPublic);

  // --- station
  const stationKnown = toggles.station !== 'auto' || input.stationDistance != null;
  const stationWithin500 =
    toggles.station === 'yes' || (toggles.station === 'auto' && input.stationDistance != null && input.stationDistance <= 500);

  // --- ข้อ ๓๖ road branch: road class ≥ minW, frontage ≥ minFront, continuous to another qualifying road
  const roadBranch = (minW: number, minFront: number) =>
    toggles.roadConnects ? (publicRoads.find((r) => r.width >= minW && r.frontage >= minFront) ?? null) : null;

  // --- use gating (ข้อ ๑๔)
  const stationText = `Station within 500 m${input.stationName ? ` (${input.stationName})` : ''}`;
  const onRoad = (r: RoadFrontage) => `On ${r.name} (W ${fmt(r.width, 1)} m, frontage ${fmt(r.frontage)} m)`;
  let use: UseGate;
  if (isResidential(type)) {
    // ข้อ ๑๔ (๑๑): อาคารอยู่อาศัยรวม over 10,000 m² of total floor area. A dormitory / apartment block is one too
    // (BMA def. 113 includes หอพัก), and a condo over shops is gated on the whole building's floor area (conservative).
    const what = type === 'dorm' ? 'Dormitory / apartment' : type === 'mixed' ? 'Condo over shops (whole building)' : 'Condo';
    const road = roadBranch(30, 30);
    const eligible = stationWithin500 || !!road;
    use = {
      gfaCap: eligible ? Infinity : 10000,
      roomCap: Infinity,
      retailCap: Infinity,
      eligible,
      via: stationWithin500 ? 'station' : road ? 'road' : null,
      rule: `${what} > 10,000 m² needs a ≥ 30 m road (≥ 30 m frontage) or a station within 500 m`,
      detail: eligible
        ? stationWithin500
          ? `${stationText}: no use cap`
          : `${onRoad(road!)}: no use cap`
        : `No ≥ 30 m road frontage and no station within 500 m: ${type === 'dorm' ? 'dormitory' : 'condo'} capped at 10,000 m²`,
    };
    if (type === 'mixed') {
      // ข้อ ๑๔ (๑๒) commerce: ≤ 5,000 m² anywhere; 5,000–10,000 m² on a ≥ 16 m road (≥ 16 m frontage) or near a
      // station; > 10,000 m² on a ≥ 30 m road (≥ 30 m frontage) or near a station. Applied to the shop floor area.
      const road16 = roadBranch(16, 16);
      const cap = stationWithin500 || road ? Infinity : road16 ? COMMERCE_Y7.mid : COMMERCE_Y7.free;
      const via = stationWithin500 ? 'station' : road || road16 ? 'road' : null;
      use.retailCap = cap;
      use.retail = {
        cap,
        via,
        rule: 'Shops > 5,000 m² need a ≥ 16 m road or a station within 500 m; > 10,000 m² a ≥ 30 m road or a station',
        detail:
          cap === Infinity
            ? `${stationWithin500 ? stationText : onRoad(road!)}: no cap on the shop floor area`
            : cap === COMMERCE_Y7.mid
              ? `${onRoad(road16!)}: shops up to ${fmt(COMMERCE_Y7.mid)} m²`
              : `No ≥ 16 m road frontage and no station within 500 m: shops capped at ${fmt(COMMERCE_Y7.free)} m²`,
      };
    }
  } else if (type === 'hotel') {
    const road = roadBranch(16, 16);
    const eligible = stationWithin500 || !!road;
    use = {
      gfaCap: Infinity,
      roomCap: eligible ? Infinity : 50,
      retailCap: Infinity,
      eligible,
      via: stationWithin500 ? 'station' : road ? 'road' : null,
      rule: 'Hotel > 50 rooms needs a ≥ 16 m road (≥ 16 m frontage) or a station within 500 m',
      detail: eligible ? 'Rooms not capped by use rules' : 'Not eligible: hotel capped at 50 rooms',
    };
  } else {
    const road = roadBranch(16, 16);
    const eligible = stationWithin500 || !!road;
    use = {
      gfaCap: eligible ? 10000 : 1000,
      roomCap: Infinity,
      retailCap: Infinity,
      eligible,
      via: stationWithin500 ? 'station' : road ? 'road' : null,
      rule: 'Office > 1,000 m² needs a ≥ 16 m road or a station within 500 m; > 10,000 m² is prohibited in ย.7',
      detail: eligible ? 'Office allowed up to 10,000 m²' : 'Not eligible: office capped at 1,000 m²',
    };
  }

  // --- regime C (R10 frontage, MR33 ข้อ2)
  // MR33 ข้อ2 also needs the road to run on at that width to another such road (same assumption toggle).
  const r10 = toggles.roadConnects ? publicRoads.find((r) => r.width >= 10 && r.frontage >= 12) : undefined;
  const r10big = toggles.roadConnects ? publicRoads.find((r) => r.width >= 18 && r.frontage >= 12) : undefined;
  const regimeC = r10
    ? {
        available: true,
        reason: `≥ 12 m frontage on ${r10.name} (W ${fmt(r10.width, 1)} m ≥ 10 m; assumed to connect, verify)`,
        gfaCap: r10big ? Infinity : 30000,
      }
    : {
        available: false,
        reason: !toggles.roadConnects
          ? 'Frontage road not confirmed to connect to another ≥ 10 m public road (Assumptions)'
          : publicRoads.length
          ? `Needs ≥ 12 m frontage on a public road ≥ 10 m wide; best is ${publicRoads[0].name} at W ${fmt(publicRoads[0].width, 1)} m, ${fmt(publicRoads[0].frontage)} m frontage`
          : 'No public-road frontage',
        gfaCap: 0,
      };

  // --- setbacks
  const setbacks = {
    B: edges.map((e) => edgeSetback(e, 'B')),
    C: edges.map((e) => edgeSetback(e, 'C')),
  };
  // R14/R15: without public-road frontage, a front open space along the access road (the widest private
  // road): 6 m, or 12 m above 3 storeys. Mid-rise designs here reach 4–7 storeys, so 12 m (conservative).
  const access = publicRoads.length ? null : (roads.find((r) => !r.isPublic) ?? null);
  const frontBand = access ? { edges: access.edges, depth: FRONT_BAND_HIGH, road: access.name } : null;
  if (frontBand)
    for (const i of frontBand.edges) for (const r of ['B', 'C'] as Regime[]) setbacks[r][i] = Math.max(setbacks[r][i], frontBand.depth);
  const splays = cornerSplays(plot, edges);

  // --- governing road for 2:1 (D6), per regime: the public road nearest the building, i.e. the smallest
  // setback in that regime; ties go to the narrower road (conservative). In regime C every road edge is
  // set back 6 m, so the narrowest public road governs.
  const governingFor = (regime: Regime): Governing | null => {
    if (!publicRoads.length) return null;
    const sb = (r: RoadFrontage) => Math.min(...r.edges.map((i) => setbacks[regime][i]));
    const g = [...publicRoads].sort((p, q) => (Math.abs(sb(p) - sb(q)) > 0.5 ? sb(p) - sb(q) : p.width - q.width))[0];
    // R1c (MR55 ข้อ46): at a corner, the narrower road may be treated as being as wide as the wider one,
    // for up to 60 m along the narrower road. Shifting its plane outward can only relax the limit.
    if (toggles.cornerRelaxation) {
      const wider = publicRoads.filter((r) => r.width > g.width && meetAtCorner(g, r, plot.length));
      if (wider.length && g.frontage <= 60) return { ...g, effWidth: wider[0].width, relaxedBy: wider[0].name };
    }
    return { ...g, effWidth: g.width, relaxedBy: null };
  };
  const governing = { B: governingFor('B'), C: governingFor('C') };
  const planesFor = (g: Governing | null): PlaneLine[] => {
    const out: PlaneLine[] = [];
    if (!g) return out;
    // MR55 ข้อ 44 / ข้อ 46:
    // - Conservative default: take the lower envelope of 2:1 planes from ALL abutting public roads (each at its own width).
    // - With cornerRelaxation on (ข้อ 46): any public road meeting a wider public road at a corner (with narrower frontage ≤ 60 m)
    //   drops its own restrictive plane so the wider corner road's 2:1 plane governs instead.
    const activeRoads = publicRoads.filter((r) => {
      if (!toggles.cornerRelaxation) return true;
      const wider = publicRoads.filter((w) => w.width > r.width && meetAtCorner(r, w, plot.length));
      return !(wider.length > 0 && r.frontage <= 60);
    });
    // Put the primary governing road (or its relaxing wider road) first so tower orientation stays aligned to it.
    const ordered = [...activeRoads].sort((a, b) => {
      const aPri = a.key === g.key || (g.relaxedBy != null && a.name === g.relaxedBy) ? 0 : 1;
      const bPri = b.key === g.key || (g.relaxedBy != null && b.name === g.relaxedBy) ? 0 : 1;
      return aPri - bPri || b.width - a.width;
    });
    for (const r of ordered) {
      for (const i of r.edges) {
        const a = plot[i];
        const b = plot[(i + 1) % plot.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 1e-6) continue;
        const nIn: XY = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; // CCW ring: interior on the left
        const p: XY = [a[0] - nIn[0] * r.width, a[1] - nIn[1] * r.width]; // far boundary of this road
        out.push({ p, n: nIn, roadKey: r.key });
      }
    }
    return out;
  };
  const planes = { B: planesFor(governing.B), C: planesFor(governing.C) };

  // --- GFA caps per regime
  const capB = Math.min(gfaFar, use.gfaCap, EXTRA_LARGE_GFA - 1);
  const capC = regimeC.available ? Math.min(gfaFar, use.gfaCap, regimeC.gfaCap, 10 * area /* R11 */) : 0;

  // ---------------------------------------------------------------- rule lines
  rules.push({
    id: 'far',
    group: 'intensity',
    title: 'Floor area ratio',
    value: `FAR ≤ ${fmt(far, 2)} → GFA ≤ ${fmt(gfaFar)} m²`,
    detail:
      bonus > 0
        ? `Base 5.0 + ${fmt(bonus * 100)}% bonus (ข้อ ๕๒/๕๕/๕๖, needs commitments)`
        : 'Bonuses off (up to +20% via affordable housing, rainwater retention, green certification)',
    clause: 'ผังเมืองรวม กทม. 2556 ข้อ ๑๔(๑); bonus cap ข้อ ๕๗',
    status: use.gfaCap < gfaFar ? 'applies' : 'binding',
  });
  rules.push({
    id: 'osr',
    group: 'intensity',
    title: 'Open space ratio',
    value: `≥ 6% of GFA built → ${fmt(0.06 * gfaFar)} m² at max GFA`,
    detail: 'At least half must be permeable, planted, on natural ground (no basement below)',
    clause: 'ข้อ ๑๔(๒)',
    status: 'applies',
  });
  rules.push({
    id: 'use',
    group: 'use',
    title: type === 'mixed' ? 'Use gating: housing' : 'Use gating',
    value: use.detail,
    detail: use.rule + (use.via === 'road' ? ' (road continuity assumed — verify)' : ''),
    clause: isResidential(type) ? 'ข้อ ๑๔ (๑๑), ๓๖(๔), ๓๗' : type === 'hotel' ? 'ข้อ ๑๔ (๘), ๓๖, ๓๗' : 'ข้อ ๑๔ (๑๓), ๓๖, ๓๗',
    status: use.eligible ? 'pass' : 'binding',
  });
  if (use.retail) {
    const r = use.retail;
    const share = Math.round(DESIGN.mixed.retailShare * 100);
    rules.push({
      id: 'use-retail',
      group: 'use',
      title: 'Use gating: shops (commerce)',
      value: r.detail,
      detail: `${r.rule}${r.via === 'road' ? ' (road continuity assumed — verify)' : ''}. Designs line the street faces of the ground floor with shops ≈ ${DESIGN.mixed.shopDepth} m deep, on up to ${share}% of the floor left after the lobby and at most ${fmt(Math.min(r.cap, DESIGN.mixed.retailMax))} m².`,
      clause: 'ข้อ ๑๔ (๑๒), ๓๖, ๓๗',
      status: r.cap === Infinity ? 'pass' : 'applies',
    });
  }
  if (isResidential(type))
    rules.push({
      id: 'rooms',
      group: 'use',
      title: type === 'dorm' ? 'Room size (dormitory / apartment)' : 'Unit size',
      value:
        type === 'dorm'
          ? `Dormitory room ≥ ${ROOM_MIN.dormRoom} m² and ≥ ${ROOM_MIN.dormWidth} m wide; apartment unit ≥ ${ROOM_MIN.unit} m² → designs use ${DESIGN.dorm.avgUnit} m² studios`
          : `Unit ≥ ${ROOM_MIN.unit} m² → designs use ${(type === 'mixed' ? DESIGN.mixed : DESIGN.condo).avgUnit} m² average units`,
      detail:
        type === 'dorm'
          ? `The ${DESIGN.dorm.avgUnit} m² studios clear both minimums, so the design holds whether the block is let as a dormitory or as serviced apartments; a floor holds ≈ ${Math.round(((DESIGN.dorm.netToGross / DESIGN.dorm.avgUnit) / (DESIGN.condo.netToGross / DESIGN.condo.avgUnit) - 1) * 100)}% more rooms than a condo floor holds units.`
          : undefined,
      clause: 'MR55 ข้อ19–21; BMA27, BMA30 (R20)',
      status: 'applies',
    });
  rules.push({
    id: 'land-open',
    group: 'coverage',
    title: 'Open space on land',
    value: `≥ ${LAND_OPEN_SPACE[type] * 100}% of site → ${fmt(LAND_OPEN_SPACE[type] * area)} m²; also ≥ ${FLOOR_OPEN_SPACE[type] * 100}% of the largest floor`,
    detail:
      type === 'mixed'
        ? 'A building that mixes shops with housing takes the residential share.'
        : type === 'dorm'
          ? 'Dormitories and apartments are อาคารอยู่อาศัยรวม (BMA def. 113): residential share.'
          : undefined,
    clause: 'BMA 2544 ข้อ52; MR33 ข้อ6; MR55 ข้อ33',
    status: 'applies',
  });
  rules.push({
    id: 'regime-b',
    group: 'regime',
    title: 'Mid-rise envelope (B)',
    value: `Roof deck < 23 m and GFA < 10,000 m² → GFA ≤ ${fmt(capB)} m²`,
    detail: 'Avoids the high-rise / extra-large regime (MR33) entirely',
    clause: 'MR33; BMA def. 101, 102, 110',
    status: 'info',
  });
  rules.push({
    id: 'regime-c',
    group: 'regime',
    title: 'High-rise envelope (C)',
    value: regimeC.available ? `Available — ${regimeC.reason}` : `Not available — ${regimeC.reason}`,
    detail: regimeC.available
      ? `6 m clear on every side incl. basements, 6 m fire road, roof pad 10 × 10 m${regimeC.gfaCap < Infinity ? '; GFA ≤ 30,000 m² unless ≥ 18 m road' : ''}`
      : 'Building must stay below 23 m and 10,000 m²',
    clause: 'MR33 ข้อ2 (R10), ข้อ3, ข้อ4, ข้อ29',
    status: regimeC.available ? 'pass' : 'fail',
  });
  edges.forEach((e, i) => {
    const label =
      e.kind === 'road'
        ? `${e.roadName || 'Road'} · W ${fmt(e.roadWidth ?? 0, 1)} m${e.isPublic ? '' : ' (private)'}`
        : e.kind === 'water'
          ? `Waterway · ${fmt(e.waterWidth ?? 0, 1)} m`
          : 'Neighbouring land';
    rules.push({
      id: `setback-${i}`,
      group: 'setback',
      title: `Edge ${i + 1}: ${label}`,
      value: `B ${fmt(setbacks.B[i], 1)} m · C ${fmt(setbacks.C[i], 1)} m`,
      clause:
        e.kind === 'road'
          ? 'BMA50 / MR55 ข้อ41 (R3); MR33 ข้อ4 (R8)' + (frontBand?.edges.includes(i) ? '; BMA52(6) (R14)' : '')
          : e.kind === 'water'
            ? 'MR55 ข้อ42 (R5); MR33 ข้อ4'
            : 'BMA54 / MR55 ข้อ50 (R6); MR33 ข้อ4',
      status: 'applies',
    });
  });
  if (frontBand)
    rules.push({
      id: 'front-open',
      group: 'setback',
      title: 'Front open space (no public-road frontage)',
      value: `${fmt(frontBand.depth)} m clear along ${frontBand.road || 'the access road'} (6 m if 3 storeys or fewer)`,
      detail: 'Must run along ≥ 1/6 of the building perimeter and connect by a ≥ 6 m internal road to the public way.',
      clause: 'BMA52(6) (R14); BMA53 (R15)',
      status: 'binding',
    });
  else if (!publicRoads.length && !roads.length)
    rules.push({
      id: 'front-open',
      group: 'setback',
      title: 'No road access',
      value: 'No edge is on a road: the plot needs a registered right of way to a public road',
      detail: 'Front open space (R14) is measured from the access road; mark the access edge as a road to apply it.',
      clause: 'BMA52(6) (R14)',
      status: 'warn',
    });
  if (splays.length)
    rules.push({
      id: 'splay',
      group: 'setback',
      title: 'Corner splay',
      value: `4 m cut at ${splays.length} road corner${splays.length > 1 ? 's' : ''} (roads 3–8 m wide meeting at < 135°)`,
      detail: 'Shapes the fence line; the road setbacks already keep the building clear of it.',
      clause: 'BMA51 (R4)',
      status: 'applies',
    });
  const gB = governing.B;
  const gC = governing.C;
  rules.push({
    id: 'plane',
    group: 'height',
    title: '2 : 1 height plane',
    value: gB
      ? `From far side of ${gB.name} (W ${fmt(gB.effWidth, 1)} m): H ≤ 2 × (W + x) → ${fmt(2 * (gB.effWidth + roadSetbackR3(gB.width)), 1)} m at the mid-rise building line` +
        (gC && gC.key !== gB.key ? `; high-rise measured from ${gC.name} (W ${fmt(gC.effWidth, 1)} m, nearest at the 6 m line)` : '')
      : 'No public-road frontage on this plot: measured from a more distant public road; not limiting here',
    detail: gB
      ? 'Includes parapet and rooftop plant (D10).' +
        (gB.relaxedBy ? ` Corner relaxation (R1c): ${gB.name} treated as wide as ${gB.relaxedBy}.` : '') +
        (toggles.cornerRelaxation && !gB.relaxedBy
          ? ' Corner relaxation is on but does not apply (no wider road meeting it at a corner, or > 60 m frontage).'
          : '')
      : 'Front open space rules (R14/R15) apply to plots without public frontage.',
    clause: 'BMA49 / MR55 ข้อ44 (R1)' + (gB?.relaxedBy || gC?.relaxedBy ? '; ข้อ46 (R1c)' : ''),
    status: gB ? 'applies' : 'warn',
  });
  const F = FLOOR[type];
  rules.push({
    id: 'storeys',
    group: 'height',
    title: 'Floor-to-floor heights',
    value:
      type === 'office'
        ? `Offices ≥ ${fmt(MIN_STOREY.office, 2)} m → designs use ${fmt(F.typical, 2)} m over a ${fmt(F.ground, 1)} m lobby`
        : type === 'mixed'
          ? `Shops ≥ ${fmt(MIN_STOREY.shop, 2)} m, rooms ≥ ${fmt(MIN_STOREY.room, 2)} m → designs use ${fmt(F.ground, 1)} m shop floor, ${fmt(F.typical, 2)} m above`
          : `Rooms ≥ ${fmt(MIN_STOREY.room, 2)} m → designs use ${fmt(F.typical, 2)} m over a ${fmt(F.ground, 1)} m lobby`,
    detail:
      type === 'dorm'
        ? `Compact ${fmt(F.typical, 2)} m floors fit ${floorsUnder23(F)} storeys under the 23 m mid-rise line.`
        : undefined,
    clause: 'MR55 ข้อ22 (R19)',
    status: 'applies',
  });
  rules.push({
    id: 'parking',
    group: 'parking',
    title: 'Parking',
    value:
      type === 'condo'
        ? '1 per unit ≥ 60 m²; large buildings ≥ 1 per 120 m²'
        : type === 'mixed'
          ? `Shops 1 per ${PARKING_RATE.commercial} m² + 1 per unit ≥ 60 m², each use rounded up; large buildings ≥ 1 per ${PARKING_RATE.large} m² of the whole building`
          : type === 'dorm'
            ? `Rooms < 60 m²: no per-room rate; large buildings ≥ 1 per ${PARKING_RATE.large} m²`
            : type === 'hotel'
              ? '10 for first 30 rooms + 1 per 5 (≤ 100), + 1 per 10 beyond; large ≥ 1 per 120 m²'
              : '1 per 60 m² office; large ≥ 1 per 120 m²',
    detail: `Bays 2.40 × 5.00 m, aisles 6.00 m (≈ 28 m² per car). Parking ${toggles.excludeParkingFromGfa ? 'excluded from' : 'counted in'} GFA (D1).${
      type === 'mixed'
        ? ` Shops take the commercial rate of 1 per ${PARKING_RATE.commercial} m² (BMA84); MR7 (Bangkok) lists commercial space in hotels at 1 per 20 m², so confirm the rate with the permit office.`
        : ''
    }`,
    clause: 'BMA84–86, 88 (R27–R29)',
    status: 'applies',
  });
  if (type !== 'office') {
    rules.push({
      id: 'eia',
      group: 'flag',
      title: 'EIA threshold',
      value: `≥ ${EIA.units} ${type === 'hotel' || type === 'dorm' ? 'rooms' : 'units'} or ≥ ${fmt(EIA.usableArea)} m² usable${type === 'mixed' ? ' (shops included)' : ''} → EIA (6–12 months)`,
      clause: 'MNRE EIA notification B.E. 2566 (amended No. 2 B.E. 2568)',
      status: 'info',
    });
    if (type === 'mixed')
      rules.push({
        id: 'eia-retail',
        group: 'flag',
        title: 'Commercial EIA (2025 notice)',
        value: `Retail buildings ≥ ${fmt(EIA_COMMERCIAL.area)} m² or ≥ ${EIA_COMMERCIAL.height} m need an EIA; designs keep the shops under ${fmt(EIA_COMMERCIAL.area)} m²`,
        detail: 'The notice names retail, department-store and office + retail buildings; a condo over shops is not named, so this is flagged, not failed.',
        clause: 'MNRE (ฉบับที่ 2) 2568 item 27',
        status: 'info',
      });
  } else {
    rules.push({
      id: 'eia',
      group: 'flag',
      title: 'Office EIA threshold',
      value: 'Private office ≥ 23 m tall or ≥ 10,000 m² requires an EIA (Item 27.3)',
      clause: 'MNRE EIA notification B.E. 2566 (amended No. 2 B.E. 2568) item 27.3',
      status: 'warn',
    });
  }
  rules.push({
    id: 'overlays',
    group: 'flag',
    title: 'Height-control overlays',
    value: 'Airport and Rattanakosin/riverside height overlays are not modelled',
    clause: 'BMA restricted-zone ordinances (R34)',
    status: 'info',
  });

  return {
    area,
    far,
    gfaFar,
    roads,
    stationWithin500,
    stationKnown,
    use,
    regimeC,
    setbacks,
    splays,
    frontBand,
    governing,
    planes,
    gfaCap: { B: capB, C: capC },
    grossCap: { B: EXTRA_LARGE_GFA - 1, C: regimeC.available ? regimeC.gfaCap : 0 },
    rules,
  };
}
