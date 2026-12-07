// Custom concept design: a builder's CustomBuildingSpec (from an AI prompt or a preset) shaped into a floor stack
// by the same ย.7 kernel as the standard concepts. The spec chooses the programme (floor-to-floor heights, unit
// size and efficiency, street-front shops, a stricter parking target), the regime and the silhouette (U-shaped
// courtyard, stepped ziggurat, tower on podium, sculpted steps, a mid-tower sky garden, a sky-bridge); the engine
// still enforces every setback, the 2 : 1 plane, FAR, the OSR and its planted half, the 6 m fire road, parking,
// the roof pad and the EIA flags, and every floor's areas reconcile line by line.
//
// Shaping happens in two places. What changes how much fits (heights, the storey cap, parking floors, the
// sky-bridge) is built into the plates before the floor-by-floor allocation. What carves a finished stack
// (terraces, crowns, the sky garden, sculpted steps) is cut from the allocated floors afterwards: cuts only ever
// remove area, and every requirement they touch (FAR, open space, parking demand, room caps) falls with area, so
// a stack that passed before a cut still passes after it. The roof pad is re-checked after each cut.
import { areaD, differenceD, EndType, FillRule, inflatePathsD, intersectD, JoinType, unionD, type PathD, type PathsD } from 'clipper2-ts';
import type { XY } from '../geo/local';
import { analyseSite, openSpaceRequired, requiredParking, type SiteAnalysis } from './analysis';
import {
  CAR_AREA,
  COMMERCE_Y7,
  DESIGN,
  EXTRA_LARGE_GFA,
  FLOOR,
  HIGH_RISE_H,
  MIN_STOREY,
  PARAPET,
  PARKING_RATE,
  ROOM_MIN,
} from './constants';
import {
  elementsOf,
  isSculpted,
  sculptOf,
  type CustomBuildingSpec,
  type CustomElement,
  type ElementAnchor,
  type ElementKind,
  type ElementMaterial,
  type Sculpt,
  type SculptTier,
} from './customSpec';
import {
  CLUSTER_MIN_FLOORS,
  compactFootprint,
  courtyardFootprint,
  coverageLimited,
  cutToArea,
  DECK_MAX,
  insetPaths,
  finish,
  FLAT_PLATE,
  floorsPerTower,
  frontNormal,
  hasHole,
  healthyPlate,
  inradius,
  lobbyFor,
  MAX_TOWER_FLOORS,
  MAX_TOWERS,
  MAX_TOWERS_PHASE,
  MIN_PLATE,
  ownerOf,
  paramsFor,
  PHASE_PODIUM,
  PHASE_PODIUM_SHARE,
  plantedLimited,
  plateShape,
  PREFERRED_PLATE,
  rectUV,
  reshapeFloor,
  roadFront,
  spacesIn,
  STAGGER,
  stepBack,
  streetFrontage,
  TOWER_COMFORT_FLOORS,
  TOWER_LEN,
  towerSlotter,
  uvBounds,
  type Check,
  type Design,
  type Floor,
  type Params,
  type Plate,
  type Slot,
  type Totals,
} from './designs';
import { clipAbove, heightAt, pathsArea, pathsToRings, ringsToPaths, type Envelope, type Plane } from './envelope';
import { isResidential, type BuildingType, type Regime, type SiteInput } from './types';

const PREC = 3;
const area = pathsArea;
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const fmtArea = (m2: number) => (m2 >= 20000 ? `${fmt(m2 / 10000, 1)} ha` : `${fmt(m2)} m²`);
const clamp = (v: number, lo: number, hi: number, dflt = lo) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);

/** Enclosed sky-bridge: width across, storeys, and the clear gaps between tower faces it may span (m). */
export const SKY_BRIDGE = { width: 7, storeys: 2, minGap: 6, maxGap: 36 } as const;
/** Mid-tower sky garden: the floor ~55–65% up the tower steps this far back from its street face (m). */
const SKY_GARDEN_INSETS = [4, 3.75, 3.5] as const;
/** Sculpted steps: every other band of 4–5 floors steps in this far from the street face (m). */
const SCULPT_STEP = 1.8;
/** Terraced ziggurat: each terrace tier steps this much further back from the road face (m), tried in order. */
const ZIGGURAT_STEPS = [3, 2.75, 2.5] as const;

// ------------------------------------------------------------------------------------------- programme

/** The builder's programme, clamped to the legal minimums (MR55 ข้อ22, R19) whatever the spec says. */
interface Profile {
  ground: number;
  typical: number;
  parking: number;
  /** Net-to-gross and average unit / room / key of the main use; null for offices (no units). */
  unit: { netToGross: number; unit: number } | null;
  netToGross: number;
  /** Developer parking target: 1 bay per this many m² of floor area excluding parking (null: statutory only). */
  stricter: number | null;
}

/** Design parameters for one regime: the standard ones plus the builder's programme and spec. */
type CP = Params & { prof: Profile; spec: CustomBuildingSpec };

function profileOf(spec: CustomBuildingSpec, type: BuildingType): Profile {
  const g = spec.program;
  const ntg = clamp(g.netToGross, 0.58, 0.84, 0.74);
  const stricter = g.stricterParkingPerSqm != null && Number.isFinite(g.stricterParkingPerSqm) && g.stricterParkingPerSqm > 0;
  return {
    ground: clamp(g.groundFloorHeight, MIN_STOREY.shop, 7, 4.8),
    typical: clamp(g.typicalFloorHeight, type === 'office' ? MIN_STOREY.office : MIN_STOREY.room, 4.8, 3.1),
    parking: FLOOR.parking,
    unit: type === 'office' ? null : { netToGross: ntg, unit: clamp(g.avgUnitArea, 12, 160, 38) },
    netToGross: ntg,
    stricter: stricter ? clamp(g.stricterParkingPerSqm!, 20, 200) : null,
  };
}

/**
 * ย.7 commerce tiers (ข้อ ๑๔ (๑๒)) on the shop floor area: ≤ 5,000 m² anywhere, ≤ 10,000 m² on a ≥ 16 m road, beyond
 * that a ≥ 30 m road or a station within 500 m. The analysis works it out for condo over shops; shops in any other
 * building get the same tiers here.
 */
function commerceCap(input: SiteInput, a: SiteAnalysis): number {
  if (a.use.retail) return a.use.retailCap;
  if (a.stationWithin500) return Infinity;
  const road = (w: number, f: number) => input.toggles.roadConnects && a.roads.some((r) => r.isPublic && r.width >= w && r.frontage >= f);
  return road(30, 30) ? Infinity : road(16, 16) ? COMMERCE_Y7.mid : COMMERCE_Y7.free;
}

function customParams(input: SiteInput, a: SiteAnalysis, regime: Regime, spec: CustomBuildingSpec): CP {
  const base = paramsFor(input, a, regime);
  const shops = input.type === 'office' ? 0 : clamp(spec.program.groundRetailShare, 0, 0.75, 0);
  return {
    ...base,
    retailShare: shops,
    retailCap: shops > 0 ? Math.min(DESIGN.mixed.retailMax, commerceCap(input, a)) : 0,
    prof: profileOf(spec, input.type),
    spec,
  };
}

/** Units / rooms / keys and parking demand under the builder's unit model and parking target. */
function programC(p: CP, mainGross: number, lobby: number, retail: number, height: number) {
  const { prof } = p;
  const net = mainGross * prof.netToGross;
  const units = prof.unit ? Math.floor(net / prof.unit.unit + 1e-9) : 0;
  const gfaEx = mainGross + lobby + retail;
  const base = requiredParking({
    type: p.type,
    gfaExParking: gfaEx,
    height,
    largeUnits: prof.unit && prof.unit.unit >= 60 ? units : 0, // R27: one bay per unit of 60 m² or more
    rooms: units,
    officeArea: mainGross,
    retailArea: retail,
  });
  let spaces = base.spaces;
  let basis = base.basis;
  // shops in anything but a condo over shops: the commercial rate on top of the main use's (each use rounded up)
  if (p.type !== 'mixed' && retail > 0.5) {
    const shops = Math.ceil(retail / PARKING_RATE.commercial);
    const byUse = base.byUse + shops;
    if (byUse >= base.byArea) {
      spaces = byUse;
      basis = `${base.basis} + shops 1 per ${PARKING_RATE.commercial} m² (${shops})`;
    } else {
      spaces = base.byArea;
      basis = `large building: 1 per ${PARKING_RATE.large} m² (by use ${byUse}, shops 1 per ${PARKING_RATE.commercial} m² included)`;
    }
  }
  if (prof.stricter) {
    const dev = Math.ceil(gfaEx / prof.stricter - 1e-9);
    if (dev > spaces) {
      basis = `developer target 1 per ${fmt(prof.stricter)} m² (${dev}), above the statutory ${spaces}: ${basis}`;
      spaces = dev;
    } else basis = `${basis}; developer target 1 per ${fmt(prof.stricter)} m² (${dev}) also met`;
  }
  return { net, units, req: { spaces, basis } };
}

/** Max main-use gross allowed by the hotel room cap under the builder's key size. */
function mainLimitC(p: CP): number {
  let lim = p.mainCap;
  if (p.type === 'hotel' && Number.isFinite(p.roomCap) && p.prof.unit)
    lim = Math.min(lim, ((p.roomCap + 0.999) * p.prof.unit.unit) / p.prof.unit.netToGross);
  return lim;
}

/**
 * Uses bottom-up for a given parking demand (as designs.ts allocates them): ground floor = lobby + street-front
 * shops + parking + main; parking fills podium / block floors (never a tower); the rest is main use; trimmed to the
 * GFA, total floor area and room caps from the top (a partial top floor is cut along its length; < 40% is dropped).
 */
function allocateC(p: CP, plates: Plate[], spaces: number): Floor[] {
  let parkLeft = spaces * CAR_AREA;
  const floors: Floor[] = [];
  let gfa = 0;
  let gross = 0;
  let mainSum = 0;
  let usable = 0;
  const mLim = mainLimitC(p);
  for (let i = 0; i < plates.length; i++) {
    const pl = plates[i];
    const a = area(pl.rings);
    if (a < 1) break;
    let lobbyArea = i === 0 ? lobbyFor(p.type, a) : 0;
    let retailArea = 0;
    if (i === 0 && p.retailShare > 0) {
      const budget = Math.min(a, p.cap - gfa, p.grossCap - gross, p.usableCap - usable) - lobbyArea;
      const front = DESIGN.mixed.shopDepth * streetFrontage(pl.rings, p.street);
      retailArea = Math.max(0, Math.min(budget * p.retailShare, p.retailCap, front));
    }
    let parkingArea = pl.part === 'tower' ? 0 : Math.min(a - lobbyArea - retailArea, parkLeft);
    let mainArea = a - lobbyArea - retailArea - parkingArea;
    const counted = () => mainArea + lobbyArea + retailArea + (p.excludeParking ? 0 : parkingArea);
    const total = () => mainArea + lobbyArea + retailArea + parkingArea;
    const roomMain = Math.min(mLim - mainSum, p.usableCap - usable - lobbyArea - retailArea);
    if (mainArea > roomMain) mainArea = Math.max(0, roomMain);
    if (usable + lobbyArea + retailArea > p.usableCap) retailArea = Math.max(0, p.usableCap - usable - lobbyArea);
    const trim = (over: () => number, includesParking: boolean) => {
      if (over() <= 0) return;
      mainArea -= Math.min(mainArea, over());
      if (over() > 0.01 && includesParking) parkingArea = Math.max(0, parkingArea - over());
      if (over() > 0.01) retailArea = Math.max(0, retailArea - over());
      if (over() > 0.01) lobbyArea = Math.max(0, lobbyArea - over());
    };
    trim(() => counted() - (p.cap - gfa), !p.excludeParking);
    trim(() => total() - (p.grossCap - gross), true);
    const na = mainArea + lobbyArea + retailArea + parkingArea;
    if (na < a - 0.5) {
      if (i > 0 && na < 0.4 * a) break;
      if (na < 30) break;
    }
    const rings = na < a - 0.5 ? cutToArea(pl.rings, na, p.cutDir) : pl.rings;
    const realA = area(rings);
    const k = na > 0 ? realA / na : 0;
    floors.push({
      level: i + 1,
      z0: pl.z0,
      z1: pl.z1,
      rings: pathsToRings(rings),
      area: realA,
      use: i === 0 ? 'ground' : parkingArea > mainArea ? 'parking' : 'main',
      parkingArea: parkingArea * k,
      mainArea: mainArea * k,
      lobbyArea: lobbyArea * k,
      retailArea: retailArea * k,
      part: pl.part,
    });
    parkLeft -= parkingArea * k;
    gfa += (mainArea + lobbyArea + retailArea + (p.excludeParking ? 0 : parkingArea)) * k;
    gross += (mainArea + lobbyArea + retailArea + parkingArea) * k;
    mainSum += mainArea * k;
    usable += (mainArea + lobbyArea + retailArea) * k;
    if (gfa >= p.cap - 1 || gross >= p.grossCap - 1 || mainSum >= mLim - 1 || usable >= p.usableCap - 1) break;
  }
  return floors;
}

/** Parking fixed point (as designs.ts solves it): plain iteration, then a binary search on the bays placed. */
function solveStackC(p: CP, plates: Plate[]): { floors: Floor[]; ok: boolean; shortfall: number } {
  const evalAt = (spaces: number) => {
    const floors = allocateC(p, plates, spaces);
    const sum = (k: 'mainArea' | 'lobbyArea' | 'retailArea' | 'parkingArea') => floors.reduce((s, f) => s + f[k], 0);
    const deck = floors.length ? floors[floors.length - 1].z1 : 0;
    const req = programC(p, sum('mainArea'), sum('lobbyArea'), sum('retailArea'), deck).req.spaces;
    const supplied = spacesIn(sum('parkingArea'));
    return { floors, req, supplied, shortfall: req - supplied };
  };
  let spaces = 0;
  let r = evalAt(0);
  for (let it = 0; it < 8; it++) {
    if (r.shortfall <= 0 && r.req >= spaces - 1) return { floors: r.floors, ok: true, shortfall: r.shortfall };
    if (r.req === spaces) break;
    spaces = r.req;
    r = evalAt(spaces);
  }
  if (r.shortfall <= 0) return { floors: r.floors, ok: true, shortfall: r.shortfall };
  const podium = plates.filter((pl) => pl.part !== 'tower').reduce((s, pl) => s + area(pl.rings), 0);
  let lo = 0;
  let hi = Math.ceil(podium / CAR_AREA);
  let best: ReturnType<typeof evalAt> | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const m = evalAt(mid);
    if (m.shortfall <= 0) {
      best = m;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  if (best) return { floors: best.floors, ok: true, shortfall: best.shortfall };
  const full = evalAt(Math.ceil(podium / CAR_AREA));
  return { floors: full.floors, ok: false, shortfall: full.shortfall };
}

function totalsC(p: CP, floors: Floor[]): Totals {
  const mainGross = floors.reduce((s, f) => s + f.mainArea, 0);
  const parkingGross = floors.reduce((s, f) => s + f.parkingArea, 0);
  const lobbyGross = floors.reduce((s, f) => s + f.lobbyArea, 0);
  const retailGross = floors.reduce((s, f) => s + f.retailArea, 0);
  const grossAll = mainGross + parkingGross + lobbyGross + retailGross;
  const gfa = mainGross + lobbyGross + retailGross + (p.excludeParking ? 0 : parkingGross);
  const deck = floors.length ? floors[floors.length - 1].z1 : 0;
  const { net, units, req } = programC(p, mainGross, lobbyGross, retailGross, deck);
  const footprint = floors.length ? Math.max(...floors.filter((f) => f.level === 1).map((f) => f.area), 0) : 0;
  const largest = floors.reduce((m, f) => Math.max(m, f.area), 0);
  const os = openSpaceRequired(p.type, p.site, gfa, largest);
  return {
    gfa,
    grossAll,
    mainGross,
    parkingGross,
    lobbyGross,
    retailGross,
    core: mainGross - net,
    net,
    units,
    parkingRequired: req.spaces,
    parkingSupplied: spacesIn(parkingGross),
    parkingBasis: req.basis,
    floors: floors.length,
    deck,
    highest: deck + PARAPET,
    footprint,
    openSpace: p.site - footprint,
    openRequired: os.required,
    openGoverns: os.governs,
    far: gfa / p.site,
    usable: mainGross + lobbyGross + retailGross,
  };
}

// ------------------------------------------------------------------------------------------- stacks

/** A floor stack before the silhouette is carved. */
interface Stack {
  floors: Floor[];
  form: 'block' | 'tower';
  /** Podium parking floors above the ground floor, each FLOOR.parking (3.0 m) high. */
  pk: number;
  ok: boolean;
  /** One region per tower (tallest first) holding all its plates; [] for a block. */
  regions: PathsD[];
  court: { wing: number; court: number } | null;
  compact: { open: number; plate: number; floors: number } | null;
  /** Tower on a street-front parcel of the footprint: phase 1 of a masterplan, or a capped programme's podium. */
  phase: { parcel: number; full: number; capped: boolean } | null;
  bridge: Bridge | null;
}

interface Bridge {
  ring: PathsD;
  /** Tower levels (0 = first floor above the podium) of its two storeys. */
  levels: number[];
  gap: number;
  area: number;
}

/**
 * A block: every floor on the (coverage-limited) footprint, clipped by the 2 : 1 plane; in regime B the roof deck
 * stays below 23 m. A ground floor, then `pk` parking floors (3.0 m), then typical floors at the builder's height,
 * up to the storey cap. With a court, floors above the parking wrap a U-shaped daylight court open to the street.
 */
function blockStack(
  input: SiteInput,
  a: SiteAnalysis,
  env: Envelope,
  p: CP,
  regime: Regime,
  court: 'never' | 'prefer' | 'auto',
): Stack | null {
  const { prof, spec } = p;
  const planes = regime === 'B' ? env.planes.filter((pl) => pl.kind === 'plane') : env.planes;
  const deckMax = regime === 'B' ? DECK_MAX : Infinity;
  const storeyCap = Math.min(spec.massing.maxStoreys ?? Infinity, regime === 'B' ? 40 : MAX_TOWER_FLOORS + 9);
  const n = frontNormal(p);
  let base = ringsToPaths(env.footprint);
  const courts = new Map<PathsD, ReturnType<typeof courtyardFootprint>>();
  const courtFor = (fp: PathsD) => {
    if (!courts.has(fp)) courts.set(fp, courtyardFootprint(fp, n));
    return courts.get(fp)!;
  };
  const platesFor = (fp: PathsD, pk: number, courtFrom: number): Plate[] | null => {
    const c = courtFrom > 0 ? courtFor(fp) : null;
    if (courtFrom > 0 && !c) return null;
    const out: Plate[] = [];
    let z = 0;
    for (let i = 0; i < storeyCap; i++) {
      const h = i === 0 ? prof.ground : i <= pk ? prof.parking : prof.typical;
      const z1 = z + h;
      if (z1 > deckMax + 1e-9) break;
      const notched = !!c && i >= courtFrom;
      const rings = clipAbove(notched ? c!.rings : fp, planes, z1 + PARAPET);
      if (area(rings) < 30) break;
      if (notched && hasHole(rings)) return null;
      out.push({ rings, z0: z, z1, part: regime === 'C' ? (i <= pk ? 'podium' : 'tower') : 'block' });
      z = z1;
    }
    return out;
  };
  type Solved = { fp: PathsD; floors: Floor[]; ok: boolean; pk: number };
  const solve = (pk: number, courtFrom: number, from: PathsD): Solved | null => {
    let valid = true;
    let ok = true;
    const stack = (fp: PathsD) => {
      const plates = platesFor(fp, pk, courtFrom);
      if (!plates) {
        valid = false;
        return [];
      }
      const s = solveStackC(p, plates);
      ok = s.ok;
      return s.floors;
    };
    let r = coverageLimited(p, from, stack);
    if (regime === 'C') r = plantedLimited(input, p, r, stack);
    return valid && r.floors.length ? { ...r, ok, pk } : null;
  };
  /** The fewest 3.0 m parking floors that hold every bay (bays never spill onto taller typical floors). */
  const pick = (from: PathsD, withCourt: boolean): Solved | null => {
    let best: Solved | null = null;
    for (let pk = 0; pk <= 5 && pk + 1 < storeyCap; pk++) {
      const r = solve(pk, withCourt ? pk + 1 : 0, from);
      if (!r) continue;
      const spill = r.floors.some((f, i) => i > pk && f.parkingArea > 0.5);
      if (r.ok && !spill) return r;
      if (!best || (r.ok && !best.ok)) best = r;
      if (r.floors.length <= pk + 1) break; // nothing above the parking: more parking floors cannot help
    }
    return best;
  };
  let solid = pick(base, false);
  if (!solid) return null;
  // Large plots: a capped programme spread as a one- or two-storey pancake (or a full-depth strip cut along the road)
  // becomes a compact block on the street side, as in the standard mid-rise.
  let compact: Stack['compact'] = null;
  let regrow: ((grow: number) => PathsD | null) | null = null;
  const plateMax = Math.max(...solid.floors.map((f) => f.area));
  const g0 = plateShape(ringsToPaths(solid.floors[0].rings), n);
  const flat = (solid.floors.length === 1 && plateMax > 1.5 * PREFERRED_PLATE) || (solid.floors.length === 2 && plateMax > FLAT_PLATE);
  const sliver = Math.min(g0.du, g0.dv) < 12 && g0.area < 0.9 * area(base);
  if (flat || sliver) {
    const t0 = totalsC(p, solid.floors);
    const programme = (x: Totals) => x.mainGross + x.retailGross;
    let nMax = 1;
    for (let z = prof.ground; nMax < storeyCap && z + prof.typical <= deckMax + 1e-9 && nMax < 12; nMax++) z += prof.typical;
    const nF = Math.max(1, Math.min(nMax, Math.round(t0.grossAll / PREFERRED_PLATE)));
    const full = clipAbove(base, planes, prof.ground + (nMax - 1) * prof.typical + PARAPET);
    const front = roadFront(input, a.planes[regime][0], n);
    const whole = base;
    regrow = (grow) => compactFootprint(whole, Math.max(MIN_PLATE, (t0.grossAll / nF) * grow), n, full, front);
    for (const grow of [1, 1.3, 1.7]) {
      const fp = regrow(grow);
      if (!fp) break;
      const alt = pick(fp, false);
      if (!alt) continue;
      const ta = totalsC(p, alt.floors);
      if (ta.mainGross <= 0 || programme(ta) < 0.98 * programme(t0)) continue;
      base = fp;
      solid = alt;
      compact = {
        open: p.site - Math.max(...alt.floors.filter((f) => f.level === 1).map((f) => f.area)),
        plate: plateMax,
        floors: alt.floors.length,
      };
      break;
    }
  }
  const out = (s: Solved, c: Stack['court']): Stack => ({
    floors: s.floors,
    form: 'block',
    pk: s.pk,
    ok: s.ok,
    regions: [],
    court: c,
    compact,
    phase: null,
    bridge: null,
  });
  if (court === 'never') return out(solid, null);
  const gfa = (fl: Floor[]) => totalsC(p, fl).gfa;
  const usable = (r: Solved | null) => {
    const cf = r ? courtFor(r.fp) : null;
    const courtFloors = r ? r.floors.filter((f) => f.level > r.pk + 1) : [];
    return r && cf && courtFloors.length && !courtFloors.some((f) => f.parkingArea > 0.5) && r.ok ? { r, cf } : null;
  };
  let got = usable(pick(base, true));
  // a compact block too slim for a court around it: a wider one, so the U fits (wings 15 m + a ≥ 9 m court)
  if (court === 'prefer' && regrow && (!got || gfa(got.r.floors) < 0.9 * gfa(solid.floors)))
    for (const grow of [1.7, 2.3, 3]) {
      const fp = regrow(grow);
      if (!fp) break;
      const alt = usable(pick(fp, true));
      if (alt && (!got || gfa(alt.r.floors) > gfa(got.r.floors))) {
        got = alt;
        compact = {
          open: p.site - Math.max(...alt.r.floors.filter((f) => f.level === 1).map((f) => f.area)),
          plate: plateMax,
          floors: alt.r.floors.length,
        };
        if (gfa(alt.r.floors) >= 0.97 * gfa(solid.floors)) break;
      }
    }
  if (!got) return out(solid, null);
  if (court === 'auto' && gfa(got.r.floors) < 0.8 * gfa(solid.floors)) return out(solid, null);
  return out(got.r, { wing: got.cf.wing, court: got.cf.court });
}

interface TowerScheme {
  regions: PathsD[];
  levels: PathsD[];
  /** Per tower (tallest first): its plate and its floors above the podium. */
  plates: PathsD[];
  ks: number[];
}

/**
 * Towers on a parking podium in regime C, laid out as towerDesign lays them out (one tower at the back of the plot,
 * or a staggered cluster of 2–4 when one tower would pass ~34 floors; phase 1 of a masterplan on very large plots),
 * with the builder's plate depth, floor heights and storey cap, and an enclosed sky-bridge between the two closest
 * towers when the spec asks for one.
 */
function towerStack(input: SiteInput, a: SiteAnalysis, env: Envelope, p: CP): Stack | string {
  const { prof, spec } = p;
  const plane0 = a.planes.C[0];
  if (!plane0) return 'No public road to orient a tower';
  const planes21: Plane[] = env.planes;
  let base = ringsToPaths(env.footprint);
  const depth = clamp(spec.massing.towerDepth, 16, 30, 23);
  const maxLen = TOWER_LEN.max;
  const n = plane0.n;
  const t: XY = [-n[1], n[0]];
  const fullFootprint = area(base);
  let phase: Stack['phase'] = null;
  if (fullFootprint > 1.2 * PHASE_PODIUM) {
    const target = Math.max(3000, Math.min(PHASE_PODIUM, PHASE_PODIUM_SHARE * p.cap));
    const clear = clipAbove(base, planes21, prof.ground + 3 * prof.parking + 10 * prof.typical + PARAPET);
    const parcel = compactFootprint(base, target, n, clear, roadFront(input, plane0, n));
    if (parcel) {
      base = parcel;
      phase = { parcel: area(parcel), full: fullFootprint, capped: false };
    }
  } else if (2 * fullFootprint > 0.5 * p.cap) {
    // A capped programme (offices ≤ 10,000 m², the residential use cap) on a big footprint: a ground floor and one
    // parking floor over all of it would eat most of the cap, leaving no tower. The podium shrinks to a street-front
    // parcel of ~20% of the cap (≥ 1,200 m²), so the programme stands as a tower on it.
    const target = Math.max(1200, 0.2 * p.cap);
    if (target < 0.8 * fullFootprint) {
      const clear = clipAbove(base, planes21, prof.ground + 2 * prof.parking + 8 * prof.typical + PARAPET);
      const parcel = compactFootprint(base, target, n, clear, roadFront(input, plane0, n));
      if (parcel) {
        base = parcel;
        phase = { parcel: area(parcel), full: fullFootprint, capped: true };
      }
    }
  }
  const maxTowers = phase ? MAX_TOWERS_PHASE : MAX_TOWERS;
  const storeyCap = spec.massing.maxStoreys ?? Infinity;
  const crownCount = crownFloorsFor(spec);
  const mLim = mainLimitC(p);
  const wantTowers = sculptOf(spec).towerCount;

  /**
   * Boutique multi-tower slotter for explicit `towerCount >= 2` or `skyBridge: true` briefs on medium/large plots
   * where the standard 30 m × 16 m mega-plot cluster spacing won't fit (or would burn a 10,000 m² GFA cap in 4 fat floors).
   * Produces `want` distinct slender towers (≥ 11.5 m wide/deep so the 10 × 10 m roof pad passes) separated by an
   * 8–18 m daylight canyon, sized to let the towers reach the requested height inside the legal GFA cap.
   */
  const boutiqueSlots = (P: PathsD, want: number, capRemaining: number, desiredFloors: number): Slot[] => {
    if (!P.length || want < 2) return [];
    const b = uvBounds(P, n);
    const spanU = b.uMax - b.uMin;
    const spanV = b.vMax - b.vMin;
    const minSide = 11.5;
    const minArea = 135;
    const validSlots = (rects: { uA: number; uB: number; v0: number; v1: number; row: number }[]): Slot[] => {
      const built = rects.map((r) => ({ ...r, rect: rectUV(n, r.uA, r.uB, r.v0, r.v1) }));
      if (
        built.every((sl) => {
          const clipped = intersectD(P, [sl.rect], FillRule.NonZero, PREC);
          const sh = plateShape(clipped, n);
          return sh.area >= minArea && Math.min(sh.du, sh.dv) >= 10.6;
        })
      ) {
        return built;
      }
      return [];
    };

    // 1. Side by side along the street (classic twin / triple tower composition at the tall rear of the 2:1 plane).
    const baseGap = clamp(spanV * 0.16, 8, 16, 10);
    const maxLenV = (spanV - (want - 1) * baseGap) / want;
    if (maxLenV >= minSide && spanU >= minSide) {
      let d = Math.min(depth, spanU, 20);
      let lenV = Math.min(maxLenV, 28);
      if (Number.isFinite(capRemaining) && capRemaining > 0) {
        const targetPerTower = Math.max(150, capRemaining / (want * Math.max(desiredFloors, 11)));
        if (d * lenV > targetPerTower * 1.15) {
          const scale = Math.sqrt(targetPerTower / (d * lenV));
          d = Math.max(minSide, Math.min(d, d * scale));
          lenV = Math.max(minSide, Math.min(lenV, targetPerTower / d));
        }
      }
      const gap = want > 1 ? clamp((spanV - want * lenV) / (want - 1), 8, 18, baseGap) : 0;
      const totalV = want * lenV + (want - 1) * gap;
      const vStart = (b.vMin + b.vMax - totalV) / 2;
      const uB = b.uMax;
      const uA = uB - d;
      const side = validSlots(
        Array.from({ length: want }, (_, i) => ({
          uA,
          uB,
          v0: vStart + i * (lenV + gap),
          v1: vStart + i * (lenV + gap) + lenV,
          row: 0,
        })),
      );
      if (side.length === want) return side;
    }

    // 2. Fallback for deep narrow lots: 2 towers front-and-back along u.
    if (want === 2 && spanV >= minSide) {
      const gapU = clamp(spanU * 0.16, 8, 14, 10);
      const maxD = (spanU - gapU) / 2;
      if (maxD >= minSide) {
        let d = Math.min(maxD, depth, 20);
        let lenV = Math.min(spanV, 26);
        if (Number.isFinite(capRemaining) && capRemaining > 0) {
          const targetPerTower = Math.max(150, capRemaining / (2 * Math.max(desiredFloors, 11)));
          if (d * lenV > targetPerTower * 1.15) {
            const scale = Math.sqrt(targetPerTower / (d * lenV));
            d = Math.max(minSide, Math.min(d, d * scale));
            lenV = Math.max(minSide, Math.min(lenV, targetPerTower / d));
          }
        }
        const vc = (b.vMin + b.vMax) / 2;
        const tandem = validSlots([
          { uA: b.uMax - d, uB: b.uMax, v0: vc - lenV / 2, v1: vc + lenV / 2, row: 0 },
          { uA: b.uMax - 2 * d - gapU, uB: b.uMax - d - gapU, v0: vc - lenV / 2, v1: vc + lenV / 2, row: 1 },
        ]);
        if (tandem.length === 2) return tandem;
      }
    }
    return [];
  };

  const towerPlate = (podium: PathsD, zTop: number): PathsD => {
    const P = clipAbove(podium, planes21, zTop + PARAPET);
    if (!P.length) return [];
    let uMax = -Infinity;
    for (const path of P) for (const q of path) uMax = Math.max(uMax, n[0] * q.x + n[1] * q.y);
    const strip = intersectD(P, [rectUV(n, uMax - depth, uMax + 1, -1e4, 1e4)], FillRule.NonZero, PREC);
    if (!strip.length) return [];
    let vMin = Infinity;
    let vMax = -Infinity;
    for (const path of strip)
      for (const q of path) {
        const v = t[0] * q.x + t[1] * q.y;
        vMin = Math.min(vMin, v);
        vMax = Math.max(vMax, v);
      }
    const vc = (vMin + vMax) / 2;
    const half = Math.min(maxLen, vMax - vMin) / 2;
    return intersectD(strip, [rectUV(n, uMax - depth, uMax + 1, vc - half, vc + half)], FillRule.NonZero, PREC);
  };
  const oneTower = (plateAt: (k: number) => PathsD, podiumArea: number, kMax: number) => {
    let best = { k: 0, plate: [] as PathsD, gfa: 0 };
    for (let k = 1; k <= kMax; k++) {
      const plate = plateAt(k);
      const A = area(plate);
      if (A < 150) break;
      const g = podiumArea + k * A;
      if (g > best.gfa) best = { k, plate, gfa: g };
      if (g >= p.cap + A) break;
    }
    return best;
  };
  const cluster = (
    fp: PathsD,
    slots: Slot[],
    deck: (k: number) => number,
    podiumArea: number,
    kMax: number,
    explicit: boolean,
  ) => {
    const Qs = slots.map((sl) => intersectD(fp, [sl.rect], FillRule.NonZero, PREC));
    const off =
      explicit && spec.massing.skyBridge
        ? slots.map((_, i) => (i < 2 ? 0 : 2))
        : STAGGER[slots.length] ?? slots.map((_, i) => (i === 0 ? 0 : 2));
    const minFloors = explicit ? 4 : CLUSTER_MIN_FLOORS;
    const plateOk = (pl: PathsD) => {
      if (!explicit) return healthyPlate(pl, n);
      const sh = plateShape(pl, n);
      return sh.area >= 130 && Math.max(sh.du, sh.dv) <= 4.5 * Math.max(Math.min(sh.du, sh.dv), 1e-6);
    };
    let best: { K: number; ks: number[]; plates: PathsD[]; gfa: number } | null = null;
    for (let K = 1; K <= kMax; K++) {
      const ks = off.map((o) => Math.max(0, K - o));
      const plates = Qs.map((Q, i) => (ks[i] ? clipAbove(Q, planes21, deck(ks[i]) + PARAPET) : []));
      if (plates.some((pl, i) => ks[i] > 0 && !plateOk(pl))) break;
      const g = podiumArea + plates.reduce((s, pl, i) => s + ks[i] * area(pl), 0);
      if (!best || g > best.gfa) best = { K, ks, plates, gfa: g };
      if (g >= p.cap) break;
    }
    if (!best) return null;
    const A = best.plates.map(area);
    for (let changed = true; changed && best.gfa - A[0] >= p.cap; ) {
      changed = false;
      for (let i = best.ks.length - 1; i > 0; i--)
        if (best.ks[i] > minFloors && best.gfa - A[i] >= p.cap) {
          best.ks[i]--;
          best.gfa -= A[i];
          changed = true;
        }
    }
    return Math.min(...best.ks) >= minFloors ? best : null;
  };
  const scheme = (fp: PathsD, z: number, podiumArea: number, kMax: number): TowerScheme => {
    const deck = (k: number) => z + k * prof.typical;
    let one = oneTower((k) => towerPlate(fp, deck(k)), podiumArea, kMax);
    const s = plateShape(one.plate, n);
    const w = uvBounds(clipAbove(fp, planes21, deck(one.k) + PARAPET), n);
    if (one.k && (s.area < 0.85 * s.du * s.dv || s.dv < 0.8 * Math.min(maxLen, w.vMax - w.vMin))) {
      const full = Math.ceil(Math.max(1, p.cap - podiumArea) / (depth * maxLen));
      const refs = [...new Set([full, Math.round(1.5 * full), 2 * full, TOWER_COMFORT_FLOORS])].filter((k) => k < one.k);
      for (const k of refs) {
        const slot = towerSlotter(clipAbove(fp, planes21, deck(k) + PARAPET), n, depth)(1)[0];
        if (!slot) continue;
        const Q = intersectD(fp, [slot.rect], FillRule.NonZero, PREC);
        const alt = oneTower((j) => clipAbove(Q, planes21, deck(j) + PARAPET), podiumArea, kMax);
        const gain = Math.min(alt.gfa, p.cap) - Math.min(one.gfa, p.cap);
        if (alt.k && alt.k <= one.k + 3 && (gain > 1 || (gain >= -0.03 * Math.min(one.gfa, p.cap) && alt.k < one.k))) one = alt;
      }
    }
    const solo: TowerScheme = {
      regions: [one.plate],
      levels: Array.from({ length: one.k }, () => one.plate),
      plates: [one.plate],
      ks: [one.k],
    };
    // the brief may name the tower count: one monolith, or a cluster of 2–4 whenever that cluster fits
    if (!one.k || wantTowers === 1) return solo;
    if (wantTowers == null && ((one.gfa >= p.cap - 1 && one.k <= TOWER_COMFORT_FLOORS) || Number.isFinite(mLim))) return solo;

    if (wantTowers != null && wantTowers >= 2) {
      const N = Math.min(wantTowers, maxTowers);
      const desiredK = Math.min(kMax, Number.isFinite(storeyCap) ? Math.max(8, storeyCap - 2) : 14);
      const refHeights = [...new Set([desiredK, Math.min(12, kMax), Math.min(8, kMax), Math.min(5, kMax)])].filter((k) => k >= 4);
      const capRem = Math.max(1000, p.cap - podiumArea);
      let picked: { sch: TowerScheme; score: number } | null = null;
      for (const refK of refHeights) {
        const P = clipAbove(fp, planes21, deck(refK) + PARAPET);
        if (!P.length) continue;
        const candSlotLists: Slot[][] = [];
        const std = towerSlotter(P, n, depth)(N);
        if (std.length === N) candSlotLists.push(std);
        const btq = boutiqueSlots(P, N, capRem, desiredK);
        if (btq.length === N) candSlotLists.push(btq);
        for (const slots of candSlotLists) {
          const c = cluster(fp, slots, deck, podiumArea, kMax, true);
          if (!c) continue;
          const sch: TowerScheme = {
            regions: slots.map((sl) => [sl.rect]),
            levels: Array.from({ length: c.K }, (_, j) => c.plates.flatMap((pl, i) => (c.ks[i] > j ? pl : []))),
            plates: c.plates,
            ks: c.ks,
          };
          // Prefer schemes that achieve strong GFA utilisation AND reach closer to desired tower height.
          const gfaRatio = Math.min(c.gfa, p.cap) / Math.max(1, p.cap);
          const heightRatio = Math.min(c.K, desiredK) / Math.max(1, desiredK);
          const score = gfaRatio * 0.65 + heightRatio * 0.35;
          if (!picked || score > picked.score) picked = { sch, score };
        }
        if (picked) return picked.sch;
      }
      return solo;
    }

    const slotsFor = towerSlotter(clipAbove(fp, planes21, deck(Math.min(TOWER_COMFORT_FLOORS, kMax)) + PARAPET), n, depth);
    let best = solo;
    let bestGfa = one.gfa;
    for (let N = 2; N <= maxTowers; N++) {
      const slots = slotsFor(N);
      if (slots.length < N) break;
      const c = cluster(fp, slots, deck, podiumArea, kMax, false);
      if (!c) continue;
      const sch: TowerScheme = {
        regions: slots.map((sl) => [sl.rect]),
        levels: Array.from({ length: c.K }, (_, j) => c.plates.flatMap((pl, i) => (c.ks[i] > j ? pl : []))),
        plates: c.plates,
        ks: c.ks,
      };
      if (c.gfa >= p.cap - 1 && c.K <= TOWER_COMFORT_FLOORS) return sch;
      if (c.gfa > bestGfa * 1.02) {
        best = sch;
        bestGfa = c.gfa;
      }
    }
    return best;
  };

  let lastScheme: TowerScheme | null = null;
  let lastBridge: Bridge | null = null;
  const build = (fp: PathsD, pk: number): Plate[] => {
    const plates: Plate[] = [];
    let z = 0;
    for (let i = 0; i <= pk; i++) {
      const h = i === 0 ? prof.ground : prof.parking;
      const rings = clipAbove(fp, planes21, z + h + PARAPET);
      if (area(rings) < 30) break;
      plates.push({ rings, z0: z, z1: z + h, part: 'podium' });
      z += h;
    }
    lastScheme = null;
    lastBridge = null;
    const kMax = Math.min(MAX_TOWER_FLOORS, storeyCap - plates.length);
    if (kMax < 1) return plates;
    const sch = scheme(
      fp,
      z,
      plates.reduce((s, pl) => s + area(pl.rings), 0),
      kMax,
    );
    const br = spec.massing.skyBridge ? skyBridgeFor(sch, fp, z, prof.typical, planes21, n, crownCount) : null;
    lastScheme = sch;
    lastBridge = br;
    sch.levels.forEach((rings, k) =>
      plates.push({
        rings: br && br.levels.includes(k) ? [...rings, ...br.ring] : rings,
        z0: z + k * prof.typical,
        z1: z + (k + 1) * prof.typical,
        part: 'tower',
      }),
    );
    return plates;
  };
  type Candidate = { floors: Floor[]; ok: boolean; pk: number; shortfall: number; scheme: TowerScheme | null; bridge: Bridge | null };
  const solve = (pk: number): Candidate => {
    let ok = false;
    let shortfall = 0;
    const stack = (fp: PathsD) => {
      const s = solveStackC(p, build(fp, pk));
      ok = s.ok;
      shortfall = s.shortfall;
      return s.floors;
    };
    const r = plantedLimited(input, p, coverageLimited(p, base, stack), stack);
    return { floors: r.floors, ok, pk, shortfall, scheme: lastScheme, bridge: lastBridge };
  };
  let chosen: Candidate | null = null;
  // the fewest 3.0 m parking floors that hold every bay; a podium floor left without bays would be a main-use floor
  // at parking height, so a taller podium (as the standard clusters take on big sites) only where bays fill it
  const pkMax = Math.min(8, storeyCap - 2);
  const parked = (c: Candidate) => c.floors.filter((f) => f.part === 'podium').every((f, i) => i === 0 || f.parkingArea > 0.5);
  for (let pk = 0; pk <= pkMax; pk++) {
    const cand = solve(pk);
    if (!chosen || (cand.ok && !chosen.ok) || (!cand.ok && !chosen.ok && cand.shortfall < chosen.shortfall)) chosen = cand;
    if (!cand.ok || !cand.floors.some((f) => f.part === 'tower')) continue;
    if (pk <= 1 && p.site > 6000 && (cand.scheme?.regions.length ?? 0) > 1 && pkMax > pk) {
      const taller = solve(pk + 1);
      if (taller.ok && taller.floors.some((f) => f.part === 'tower') && parked(taller)) chosen = taller;
    }
    break;
  }
  if (!chosen || !chosen.floors.some((f) => f.part === 'tower')) {
    if (pkMax < 1) return `A ${storeyCap}-storey cap leaves no room for a tower over a podium`;
    const tc = chosen && chosen.floors.length ? totalsC(p, chosen.floors) : null;
    if (tc && tc.gfa >= p.cap - 50) return `The GFA cap (${fmt(p.cap)} m²) is already reached in the podium, so a tower adds nothing here`;
    if (tc && Number.isFinite(mLim)) return `The ${fmt(p.roomCap)}-room cap is already reached in the podium, so a tower adds nothing here`;
    return 'The 6 m insets and the 2 : 1 plane leave no room for a tower floor plate';
  }
  // the bridge survives only if every one of its storeys made it through the allocation as its own ring
  const bridgeKept =
    chosen.bridge && chosen.floors.filter((f) => f.part === 'tower' && bridgeRingIndices(f).length > 0).length === SKY_BRIDGE.storeys
      ? chosen.bridge
      : null;
  return {
    floors: chosen.floors,
    form: 'tower',
    pk: chosen.pk,
    ok: chosen.ok,
    regions: chosen.scheme?.regions ?? [],
    court: null,
    compact: null,
    phase,
    bridge: bridgeKept,
  };
}

/**
 * An enclosed sky-bridge between the two closest towers of a cluster (6–36 m apart edge to edge, facing each other
 * over at least its width plus 2 m either side), two storeys high about 68–72% of the way up the shorter tower and
 * clear of its crown. It runs straight from one tower face to the other over the podium (never over the fire road),
 * every vertex under the 2 : 1 plane, and its floor area counts like any other floor's.
 */
function skyBridgeFor(sch: TowerScheme, podium: PathsD, z: number, h: number, planes: Plane[], n: XY, crownCount: number): Bridge | null {
  if (sch.plates.length < 2) return null;
  let best: { i: number; j: number; gap: number; strip: PathsD; width: number; lo: number; hi: number } | null = null;
  for (let i = 0; i < sch.plates.length; i++)
    for (let j = i + 1; j < sch.plates.length; j++) {
      if (!sch.ks[i] || !sch.ks[j] || !sch.plates[i].length || !sch.plates[j].length) continue;
      const A = uvBounds(sch.plates[i], n);
      const B = uvBounds(sch.plates[j], n);
      const uLo = Math.max(A.uMin, B.uMin);
      const uHi = Math.min(A.uMax, B.uMax);
      const vLo = Math.max(A.vMin, B.vMin);
      const vHi = Math.min(A.vMax, B.vMax);
      let cand: { gap: number; strip: PathsD; width: number; lo: number; hi: number } | null = null;
      const uOverlap = uHi - uLo;
      const vOverlap = vHi - vLo;
      if (uOverlap >= 6.5 && (A.vMax <= B.vMin || B.vMax <= A.vMin)) {
        // side by side along the street: the bridge runs along it, centred on the faces' overlap
        const W = Math.min(SKY_BRIDGE.width, Math.max(4.5, uOverlap - 2.5));
        const [lo, hi] = A.vMax <= B.vMin ? [A.vMax, B.vMin] : [B.vMax, A.vMin];
        const uc = (uLo + uHi) / 2;
        cand = { gap: hi - lo, width: W, strip: [rectUV(n, uc - W / 2, uc + W / 2, lo - 1, hi + 1)], lo, hi };
      } else if (vOverlap >= 6.5 && (A.uMax <= B.uMin || B.uMax <= A.uMin)) {
        // one behind the other: the bridge runs from the street-side tower back to the rear one
        const W = Math.min(SKY_BRIDGE.width, Math.max(4.5, vOverlap - 2.5));
        const [lo, hi] = A.uMax <= B.uMin ? [A.uMax, B.uMin] : [B.uMax, A.uMin];
        const vc = (vLo + vHi) / 2;
        cand = { gap: hi - lo, width: W, strip: [rectUV(n, lo - 1, hi + 1, vc - W / 2, vc + W / 2)], lo, hi };
      }
      if (!cand || cand.gap < SKY_BRIDGE.minGap || cand.gap > SKY_BRIDGE.maxGap) continue;
      if (!best || cand.gap < best.gap) best = { i, j, ...cand };
    }
  if (!best) return null;
  const kShort = Math.min(sch.ks[best.i], sch.ks[best.j]);
  const l0 = Math.min(Math.round(0.62 * kShort) - 1, kShort - Math.max(1, crownCount) - 2);
  if (l0 < 2) return null;
  const towers = unionD([...sch.plates[best.i], ...sch.plates[best.j]], FillRule.NonZero, PREC);
  const want = best.width * best.gap;
  const pieces = differenceD(best.strip, towers, FillRule.NonZero, PREC).filter((q) => {
    const A = Math.abs(areaD(q));
    return A > 0.6 * want && A < 1.4 * want;
  });
  if (pieces.length !== 1) return null;
  const ring = pieces;
  const A = area(ring);
  // over the podium (inside the setbacks, clear of the fire road) and under the 2 : 1 plane with the parapet
  if (area(differenceD(ring, podium, FillRule.NonZero, PREC)) > 0.05) return null;
  const top = z + (l0 + SKY_BRIDGE.storeys) * h;
  if (area(clipAbove(ring, planes, top + PARAPET)) < A - 0.05) return null;
  return { ring, levels: Array.from({ length: SKY_BRIDGE.storeys }, (_, k) => l0 + k), gap: best.gap, area: A };
}

/** Rings of a floor that touch two other rings of it: the storeys of an enclosed sky-bridge between towers. */
export function bridgeRingIndices(f: Floor): number[] {
  if (f.rings.length < 3) return [];
  const touch = (a: XY[], b: XY[]) => {
    const seg = (p: XY, q: XY, r: XY) => {
      const dx = r[0] - q[0];
      const dy = r[1] - q[1];
      const L2 = dx * dx + dy * dy;
      const tt = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / L2)) : 0;
      return Math.hypot(p[0] - q[0] - tt * dx, p[1] - q[1] - tt * dy);
    };
    for (const p of a) for (let i = 0; i < b.length; i++) if (seg(p, b[i], b[(i + 1) % b.length]) < 0.05) return true;
    return false;
  };
  const out: number[] = [];
  f.rings.forEach((r, i) => {
    let k = 0;
    f.rings.forEach((o, j) => {
      if (j !== i && touch(r, o)) k++;
    });
    if (k >= 2) out.push(i);
  });
  return out;
}

// ------------------------------------------------------------------------------------------- carving

/** Crown step-back floors the spec asks for (towers and sculpted blocks; the ziggurat terraces instead). */
function crownFloorsFor(spec: CustomBuildingSpec): number {
  const s = spec.massing.style;
  if (s === 'terraced-ziggurat' || s === 'courtyard-u') return 0;
  return Math.round(clamp(spec.massing.crownStepFloors, 0, 4, 0));
}

/** Which column (tower) a ring belongs to: −1 for a sky-bridge, 0 for every ring of a block. */
type Owner = (r: XY[]) => number;

/** Re-cut the rings of one column on a floor, keeping the others; null when the cut fails. */
function cutColumn(f: Floor, own: Owner, o: number, cut: (ps: PathsD) => PathsD | null): Floor | null {
  const mine = f.rings.filter((r) => own(r) === o);
  if (!mine.length) return f;
  const c = cut(ringsToPaths(mine));
  if (!c) return null;
  return reshapeFloor(f, [...ringsToPaths(f.rings.filter((r) => own(r) !== o)), ...c]);
}

/** The floors each column rises through (indices, bottom-up), counting only floors that may be carved. */
function columnFloors(floors: Floor[], own: Owner, columns: number, carvable: (f: Floor) => boolean): number[][] {
  const per = Array.from({ length: columns }, () => [] as number[]);
  floors.forEach((f, i) => {
    if (!carvable(f)) return;
    const here = new Set(f.rings.map(own));
    for (const o of here) if (o >= 0 && o < columns) per[o].push(i);
  });
  return per;
}

const frontOf = (rs: XY[][], n: XY) => uvBounds(ringsToPaths(rs), n).uMin;
const roofPadOk = (f: Floor) => inradius(ringsToPaths(f.rings)) >= 5.05;

interface Carved {
  floors: Floor[];
  notes: string[];
  /** Floors that later carving must leave alone (crowns, the sky garden and its neighbours). */
  reserved: Set<number>;
  /** Floors carrying a sky-bridge storey: never carved, though a sky garden may sit just above or below one. */
  bridges: Set<number>;
}

/**
 * Crown: the top `count` floors of every column step back ~3 m (2.5 m if that fails) from the column's street face,
 * as one terrace at the crown's base; the tallest roof keeps a 10 × 10 m pad in regime C.
 */
function carveCrown(c: Carved, n: XY, own: Owner, cols: number[][], count: number, padRequired: boolean): void {
  if (count <= 0) return;
  let towers = 0;
  let terrace = 0;
  let inset = 0;
  cols.forEach((fl, o) => {
    if (fl.length < Math.max(6, count + 4)) return;
    const top = fl[fl.length - 1];
    if (top !== c.floors.length - 1 && !c.floors.slice(top + 1).every((f) => !f.rings.some((r) => own(r) === o))) return;
    const crown = fl.slice(-count);
    if (crown.some((i) => c.reserved.has(i) || c.bridges.has(i))) return;
    const below = fl[fl.length - count - 1];
    const uFront = frontOf(
      c.floors[below].rings.filter((r) => own(r) === o),
      n,
    );
    for (const d of [3, 2.5]) {
      const out = c.floors.slice();
      let ok = true;
      for (const i of crown) {
        const f = cutColumn(out[i], own, o, (ps) => stepBack(ps, n, d, uFront, 0.6));
        if (!f) {
          ok = false;
          break;
        }
        out[i] = f;
      }
      if (!ok) continue;
      if (padRequired && top === c.floors.length - 1 && !roofPadOk(out[top])) continue;
      const deck = c.floors[crown[0]].area - out[crown[0]].area;
      if (deck < 1) continue;
      c.floors = out;
      crown.forEach((i) => c.reserved.add(i));
      terrace += deck;
      if (!towers) inset = d;
      towers++;
      return;
    }
  });
  if (towers)
    c.notes.push(
      cols.length > 1
        ? `Crowns: the top ${count} floor${count === 1 ? '' : 's'} of ${towers === cols.filter((x) => x.length).length ? 'each tower' : `${towers} of the towers`} step back ${fmt(inset, 1)} m from the street face, giving ${fmt(terrace)} m² of sky terraces.`
        : `Crown: the top ${count} floor${count === 1 ? '' : 's'} step back ${fmt(inset, 1)} m from the street face, a ${fmt(terrace)} m² sky terrace under the signature crown${padRequired ? '; the roof still clears a 10 × 10 m pad' : ''}.`,
    );
}

/**
 * Terraced ziggurat: the top 3–4 main floors step progressively back from the road face, 3 m per tier (2.75 or 2.5 m
 * where 3 m would split or gut a plate), each tier a planted terrace for the floor above; in regime C the top
 * plate keeps a 10 × 10 m roof pad (inradius ≥ 5 m).
 */
function carveZiggurat(c: Carved, n: XY, padRequired: boolean): boolean {
  const fl = c.floors;
  const top = fl.length - 1;
  let run = 0;
  for (let i = top; i >= 0; i--) {
    const f = fl[i];
    if (f.level > 1 && f.use === 'main' && f.parkingArea < 0.5 && f.part !== 'podium' && !c.reserved.has(i) && !c.bridges.has(i)) run++;
    else break;
  }
  for (let tiers = Math.min(4, run - 1); tiers >= 2; tiers--)
    for (const step of ZIGGURAT_STEPS) {
      const first = top - tiers + 1;
      const uFront = frontOf(fl[first - 1].rings, n);
      const out = fl.slice();
      let ok = true;
      for (let i = first; i <= top; i++) {
        const cut = stepBack(ringsToPaths(fl[i].rings), n, step * (i - first + 1), uFront, 0.3);
        if (!cut) {
          ok = false;
          break;
        }
        out[i] = reshapeFloor(fl[i], cut);
      }
      if (!ok || (padRequired && !roofPadOk(out[top]))) continue;
      // each tier's terrace: the floor below it minus the tier itself
      const terraces = out.slice(first - 1, top).reduce((s, f, k) => s + f.area - out[first + k].area, 0);
      c.floors = out;
      for (let i = first; i <= top; i++) c.reserved.add(i);
      c.notes.push(
        `Terraced ziggurat: the top ${tiers} floors step back ${fmt(step, step % 1 ? 2 : 0)} m per tier from the road face (${Array.from({ length: tiers }, (_, k) => fmt(step * (k + 1), step % 1 ? 2 : 0)).join(', ')} m), stepping down to the street as ${tiers} planted terraces of ${fmt(terraces)} m² in all${padRequired ? '; the top plate still clears a 10 × 10 m roof pad' : ''}.`,
      );
      return true;
    }
  return false;
}

/**
 * Mid-tower sky garden: one floor ~55–65% up the tallest tower (clear of bridge storeys and the crown) pulls its
 * enclosed floor back 4 m (3.75 or 3.5 m) from every tower's street face, leaving an open landscaped deck on the
 * floor below, roofed by the full floor above.
 */
function carveSkyGarden(c: Carved, n: XY, own: Owner, cols: number[][]): boolean {
  const primary = cols.reduce((b, fl, i) => (fl.length > cols[b].length ? i : b), 0);
  const fl = cols[primary] ?? [];
  const m = fl.length;
  if (m < 10) {
    c.notes.push(`No mid-tower sky garden: it needs a tower of at least 10 floors, and this massing has ${m}.`);
    return false;
  }
  const lo = Math.round(0.55 * (m - 1));
  const hi = Math.round(0.65 * (m - 1));
  const mid = 0.6 * (m - 1);
  const js = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).sort((x, y) => Math.abs(x - mid) - Math.abs(y - mid));
  for (const j of js) {
    if (j < 1 || j + 1 >= m) continue;
    const [below, fi, above] = [fl[j - 1], fl[j], fl[j + 1]];
    if (fi !== below + 1 || above !== fi + 1) continue;
    if ([below, fi, above].some((i) => c.reserved.has(i)) || c.bridges.has(fi)) continue;
    const columns = [...new Set(c.floors[fi].rings.map(own))].filter((o) => o >= 0);
    for (const d of SKY_GARDEN_INSETS) {
      let f: Floor | null = c.floors[fi];
      for (const o of columns) {
        if (!f) break;
        const uFront = frontOf(
          c.floors[below].rings.filter((r) => own(r) === o),
          n,
        );
        f = cutColumn(f, own, o, (ps) => stepBack(ps, n, d, uFront, 0.5));
      }
      if (!f) continue;
      const deck = c.floors[fi].area - f.area;
      if (deck < 20) continue;
      c.floors = c.floors.slice();
      c.floors[fi] = { ...f, skyGarden: true };
      [below, fi, above].forEach((i) => c.reserved.add(i));
      const pct = Math.round(((j + 0.5) / m) * 100);
      c.notes.push(
        `Mid-tower sky garden on floor ${c.floors[fi].level} (${pct}% up the ${cols.filter((x) => x.length).length > 1 ? 'tallest tower' : 'tower'}): the enclosed floor steps back ${fmt(d, 2)} m from the street face, leaving a ${fmt(deck)} m² landscaped deck open to the city and roofed by the floor above.`,
      );
      return true;
    }
  }
  c.notes.push('No mid-tower sky garden: no floor 55–65% up the tower could step back cleanly.');
  return false;
}

/**
 * Sculpted steps: up the tower (or block), bands of 4 and 5 floors alternate between the full plate and one stepped
 * in 1.8 m from the street face, so the facade steps in and out every 4–5 floors; crowns, the sky garden and the
 * bridge storeys keep their own shape.
 */
function carveSculpted(c: Carved, n: XY, own: Owner, cols: number[][]): boolean {
  let stepped = 0;
  cols.forEach((fl, o) => {
    const free = fl.filter((i) => !c.reserved.has(i) && !c.bridges.has(i));
    if (free.length < 8) return;
    let k = 0;
    let band = 0;
    while (k < free.length) {
      const size = band % 2 === 0 ? 4 : 5;
      const idx = free.slice(k, k + size);
      if (band % 2 === 1 && idx.length >= 2)
        for (const i of idx) {
          const f = cutColumn(c.floors[i], own, o, (ps) => stepBack(ps, n, SCULPT_STEP, undefined, 0.6));
          if (!f) continue;
          c.floors = c.floors.slice();
          c.floors[i] = f;
          stepped++;
        }
      k += size;
      band++;
    }
  });
  if (stepped)
    c.notes.push(
      `Sculpted steps: bands of 4–5 floors alternate between the full plate and one stepped in ${fmt(SCULPT_STEP, 1)} m from the street face (${stepped} floors in all), so the facade steps in and out with planted ledges.`,
    );
  return stepped > 0;
}

// ------------------------------------------------------------------------------------------- sculpting
//
// Parametric sculpting runs last, on the finished, carved stack: every sculptable floor's plate is chamfered, scaled
// (taper, tier), rotated (twist, tier) and shifted (tier) in plan about its tower's axis, then intersected with the
// legal plate at that height (the setback footprint inside the ground floor, under the 2 : 1 plane with the parapet),
// so setbacks, the plane and the fire road hold by construction. Floor heights never change. A sculpted stack is only
// kept when the full checklist still passes; otherwise the sculpting is retried without growth, then at 60% and 30%
// intensity, and dropped (with a note) when even that fails.

/** Floors the sculpting may reshape: main-use floors above the ground floor, off the podium, without parking. */
export const sculptable = (f: Floor): boolean => f.level > 1 && f.part !== 'podium' && f.use === 'main' && f.parkingArea < 0.5;

/** Each floor's rank among the sculptable floors (bottom-up; −1 for the others) and how many there are. */
export function sculptRanks(floors: readonly Floor[]): { rank: number[]; count: number } {
  let count = 0;
  const rank = floors.map((f) => (sculptable(f) ? count++ : -1));
  return { rank, count };
}

/** The tier a sculptable floor (rank of count) falls in: the first tier holding its mid-height fraction; −1 for none. */
export function tierIndexAt(tiers: readonly SculptTier[], rank: number, count: number): number {
  if (rank < 0 || count <= 0) return -1;
  const f = (rank + 0.5) / count;
  return tiers.findIndex((t) => f >= t.fromFrac && (f < t.toFrac || (t.toFrac >= 1 && f <= 1)));
}

/** The tier of each floor of a floor stack (bottom-up, as a design lists them) under a spec; −1 where none applies. */
export function sculptTierIndices(floors: readonly Floor[], spec: CustomBuildingSpec): number[] {
  const tiers = sculptOf(spec).tiers;
  const { rank, count } = sculptRanks(floors);
  return floors.map((_, i) => tierIndexAt(tiers, rank[i], count));
}

interface SculptCtx {
  env: Envelope;
  regime: Regime;
  n: XY;
  own: Owner;
  bridges: Set<number>;
}

/** Sky gardens opened by tiers on a sculpted stack, and whether any plate grew past its allocated area. */
interface Sculpted {
  floors: Floor[];
  gardens: number;
  grew: boolean;
}

/** The octagon that chamfers the corners of a plate's road-aligned bounding box by `c` metres. */
function chamferOctagon(ps: PathsD, n: XY, c: number): PathD | null {
  const b = uvBounds(ps, n);
  const k = Math.min(c, 0.45 * (b.uMax - b.uMin), 0.45 * (b.vMax - b.vMin));
  if (k < 0.05) return null;
  const t: XY = [-n[1], n[0]];
  const P = (u: number, v: number) => ({ x: n[0] * u + t[0] * v, y: n[1] * u + t[1] * v });
  const [u0, u1, v0, v1] = [b.uMin, b.uMax, b.vMin, b.vMax];
  return [P(u0 + k, v0), P(u1 - k, v0), P(u1, v0 + k), P(u1, v1 - k), P(u1 - k, v1), P(u0 + k, v1), P(u0, v1 - k), P(u0, v0 + k)];
}

/** The largest outer piece of a polygon set; null when the set has a hole (a sculpted plate stays one simple ring). */
function largestPiece(ps: PathsD): PathsD | null {
  if (hasHole(ps)) return null;
  let best: PathD | null = null;
  let A = 0;
  for (const q of ps) {
    const a = areaD(q);
    if (a > A) [best, A] = [q, a];
  }
  return best ? [best] : [];
}

function sculptStack(floors: Floor[], s: Sculpt, ctx: SculptCtx, lambda: number, grow: boolean): Sculpted | null {
  const { rank, count } = sculptRanks(floors);
  if (!count) return null;
  const { n, own } = ctx;
  const t: XY = [-n[1], n[0]];
  const planes = ctx.regime === 'B' ? ctx.env.planes.filter((pl) => pl.kind === 'plane') : ctx.env.planes;
  const ground = ringsToPaths(floors.filter((f) => f.level === 1).flatMap((f) => f.rings));
  const legal = intersectD(ringsToPaths(ctx.env.footprint), ground, FillRule.NonZero, PREC);
  if (!legal.length) return null;
  // each column's axis (its plate centre at its lowest sculptable floor) and half extents along the street / the depth
  const frames = new Map<number, { P: XY; hu: number; hv: number }>();
  floors.forEach((f, i) => {
    if (rank[i] < 0) return;
    for (const o of new Set(f.rings.map(own))) {
      if (o < 0 || frames.has(o)) continue;
      const b = uvBounds(ringsToPaths(f.rings.filter((r) => own(r) === o)), n);
      const uc = (b.uMin + b.uMax) / 2;
      const vc = (b.vMin + b.vMax) / 2;
      frames.set(o, { P: [n[0] * uc + t[0] * vc, n[1] * uc + t[1] * vc], hu: (b.uMax - b.uMin) / 2, hv: (b.vMax - b.vMin) / 2 });
    }
  });
  const out = floors.slice();
  const opened = new Set<number>();
  let gardens = 0;
  let grew = false;
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i];
    const k = rank[i];
    if (k < 0 || ctx.bridges.has(i)) continue;
    const ti = tierIndexAt(s.tiers, k, count);
    const tier = ti >= 0 ? s.tiers[ti] : null;
    const up = count > 1 ? k / (count - 1) : 0;
    const theta = (lambda * (s.twistPerFloorDeg * k + (tier?.rotationDeg ?? 0)) * Math.PI) / 180;
    const [cs, sn] = [Math.cos(theta), Math.sin(theta)];
    const taper = 1 + lambda * (s.taperTopRatio - 1) * up;
    const sx = taper * (1 + lambda * ((tier?.scaleX ?? 1) - 1));
    const sy = taper * (1 + lambda * ((tier?.scaleY ?? 1) - 1));
    const chamfer = lambda * s.cornerChamferM;
    const allowed = clipAbove(legal, planes, f.z1 + PARAPET);
    const cols = [...new Set(f.rings.map(own))];
    // rings of each column as they stand on this floor; unowned rings (none in practice) stay as they are
    const now = new Map<number, PathsD>(cols.map((o) => [o, ringsToPaths(f.rings.filter((r) => own(r) === o))]));
    for (const o of cols) {
      const fr = frames.get(o);
      if (o < 0 || !fr) continue;
      const mine = now.get(o)!;
      const A0 = area(mine);
      const oct = chamfer > 0.05 ? chamferOctagon(mine, n, chamfer) : null;
      const src = oct ? intersectD(mine, [oct], FillRule.NonZero, PREC) : mine;
      const ox = lambda * (tier?.offsetXFrac ?? 0) * fr.hv;
      const oy = lambda * (tier?.offsetYFrac ?? 0) * fr.hu;
      const others = cols.filter((x) => x !== o).flatMap((x) => now.get(x)!);
      const keepOut = others.length ? inflatePathsD(others, 1, JoinType.Miter, EndType.Polygon, 2, PREC) : [];
      const shape = (extra: number): PathsD | null => {
        const moved: PathsD = src.map((path) =>
          path.map((q) => {
            const dx = q.x - fr.P[0];
            const dy = q.y - fr.P[1];
            const x = (dx * t[0] + dy * t[1]) * sx * extra;
            const y = (dx * n[0] + dy * n[1]) * sy * extra;
            const X = x * cs - y * sn + ox;
            const Y = x * sn + y * cs + oy;
            return { x: fr.P[0] + t[0] * X + n[0] * Y, y: fr.P[1] + t[1] * X + n[1] * Y };
          }),
        );
        let c = intersectD(moved, allowed, FillRule.NonZero, PREC);
        if (keepOut.length && c.length) c = differenceD(c, keepOut, FillRule.NonZero, PREC);
        return largestPiece(c);
      };
      let got = shape(1);
      if (got && !grow && area(got) > A0 + 0.01) {
        // no growth allowed: shrink uniformly until the plate is no bigger than the floor it replaces
        let [lo, hi] = [0.3, 1];
        let fit: PathsD | null = null;
        for (let it = 0; it < 16; it++) {
          const mid = (lo + hi) / 2;
          const g = shape(mid);
          if (g && area(g) <= A0 + 0.01) [fit, lo] = [g, mid];
          else hi = mid;
        }
        got = fit;
      }
      if (!got) return null;
      const A = area(got);
      if (A < 30 || A < 0.15 * A0) return null;
      if (A > A0 + 0.5) grew = true;
      now.set(o, got);
    }
    let rings: PathsD = cols.flatMap((o) => now.get(o)!);
    let garden = false;
    // a tier's sky garden: its first floor pulls in 3 m on every side, a planted deck on the floor below
    if (tier?.skyGarden && !opened.has(ti) && i + 1 < floors.length && !f.skyGarden) {
      opened.add(ti);
      const pulled = cols.flatMap((o) => (o < 0 ? now.get(o)! : insetPaths(now.get(o)!, 3)));
      const A = area(pulled);
      if (A >= 30 && A >= 0.3 * area(rings) && !hasHole(pulled) && pulled.length === rings.length) {
        rings = pulled;
        garden = true;
        gardens++;
      }
    }
    const nf = reshapeFloor(f, rings);
    out[i] = garden ? { ...nf, skyGarden: true } : nf;
  }
  return { floors: out, gardens, grew };
}

/** One line for the notes on what the sculpting did (and at what intensity). */
function sculptNote(s: Sculpt, lambda: number, r: Sculpted): string {
  const parts: string[] = [];
  const f1 = (x: number) => fmt(x, Math.abs(x) % 1 ? 1 : 0);
  if (Math.abs(s.twistPerFloorDeg) > 1e-6) parts.push(`a ${f1(lambda * s.twistPerFloorDeg)}° twist per floor`);
  if (Math.abs(s.taperTopRatio - 1) > 1e-6) {
    const k = 1 + lambda * (s.taperTopRatio - 1);
    parts.push(k < 1 ? `a taper to ${Math.round(k * 100)}% at the crown` : `a ${Math.round((k - 1) * 100)}% flare towards the crown`);
  }
  if (s.cornerChamferM > 1e-6) parts.push(`${f1(lambda * s.cornerChamferM)} m chamfered corners`);
  if (s.tiers.length) parts.push(`${s.tiers.length} sculpted tier${s.tiers.length === 1 ? '' : 's'}`);
  if (r.gardens) parts.push(`${r.gardens} tier sky garden${r.gardens === 1 ? '' : 's'}`);
  const at = lambda < 1 ? ` at ${Math.round(lambda * 100)}% of the briefed intensity (the full sculpt broke a ย.7 check)` : '';
  return `Sculpted massing: ${parts.join(', ') || 'custom plates'}${at}; every sculpted floor is clipped to the setbacks and the 2 : 1 plane at its own height${r.grew ? ', and the floors that grew still keep FAR, open space and parking within the limits' : ', never larger than the floor it replaces'}.`;
}

// ------------------------------------------------------------------------------------------- custom elements

/** One placed copy of a custom element: a footprint rectangle (centre, axes, size) between z0 and z0 + h. */
export interface ElementInstance {
  id: string;
  kind: ElementKind;
  material: ElementMaterial;
  colorHex: string;
  opacity: number;
  anchor: ElementAnchor;
  /** Footprint centre (local metres). */
  c: XY;
  /** Unit axes of the footprint: along its width and along its depth. */
  ax: XY;
  ay: XY;
  w: number;
  d: number;
  z0: number;
  h: number;
  copy: number;
  copies: number;
}

/** The four footprint corners of an element copy (counter-clockwise). */
export function elementCorners(e: Pick<ElementInstance, 'c' | 'ax' | 'ay' | 'w' | 'd'>): XY[] {
  const { c, ax, ay } = e;
  const hw = e.w / 2;
  const hd = e.d / 2;
  const P = (x: number, y: number): XY => [c[0] + ax[0] * x + ay[0] * y, c[1] + ax[1] * x + ay[1] * y];
  const r = [P(-hw, -hd), P(hw, -hd), P(hw, hd), P(-hw, hd)];
  return (r[1][0] - r[0][0]) * (r[2][1] - r[0][1]) - (r[1][1] - r[0][1]) * (r[2][0] - r[0][0]) < 0 ? r.reverse() : r;
}

interface AnchorFrame {
  c: XY;
  hx: number;
  hy: number;
  z: number;
}

/** Plan axes of a design: X along its street, Y into the plot (the ground floor's longest edge without a street). */
function designAxes(d: Design): { X: XY; Y: XY } | null {
  const s = d.street?.find((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]) && Math.hypot(q[0], q[1]) > 1e-6);
  if (s) {
    const L = Math.hypot(s[0], s[1]);
    const Y: XY = [-s[0] / L, -s[1] / L];
    return { X: [Y[1], -Y[0]], Y };
  }
  const g = d.floors[0]?.rings[0];
  if (!g || g.length < 2) return null;
  let best = 0;
  let X: XY = [1, 0];
  for (let i = 0; i < g.length; i++) {
    const a = g[i];
    const b = g[(i + 1) % g.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > best) [best, X] = [L, [(b[0] - a[0]) / L, (b[1] - a[1]) / L]];
  }
  return { X, Y: [-X[1], X[0]] };
}

/** Where each anchor sits: ground (the whole site), podium top, a mid-tower floor, the roof. */
function anchorFrames(d: Design, X: XY, Y: XY): Record<ElementAnchor, AnchorFrame> | null {
  const floors = d.floors;
  if (!floors.length) return null;
  const frame = (rings: XY[][], z: number): AnchorFrame => {
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const r of rings)
      for (const p of r) {
        const x = p[0] * X[0] + p[1] * X[1];
        const y = p[0] * Y[0] + p[1] * Y[1];
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      }
    if (!Number.isFinite(x0)) return { c: [0, 0], hx: 0, hy: 0, z };
    const xc = (x0 + x1) / 2;
    const yc = (y0 + y1) / 2;
    return { c: [X[0] * xc + Y[0] * yc, X[1] * xc + Y[1] * yc], hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, z };
  };
  const g = floors.filter((f) => f.level === 1).flatMap((f) => f.rings);
  const site = [...g, ...(d.site?.plantedRings ?? []), ...(d.site?.fireRoadRings ?? [])];
  const { rank, count } = sculptRanks(floors);
  const first = rank.indexOf(0);
  const podiumAt = (() => {
    for (let i = floors.length - 1; i >= 0; i--) if (floors[i].part === 'podium') return i;
    return first > 0 ? first - 1 : 0;
  })();
  const midAt = count ? rank.indexOf(Math.floor(count / 2)) : Math.floor((floors.length - 1) / 2);
  const topAt = floors.reduce((b, f, i) => (f.z1 > floors[b].z1 ? i : b), 0);
  return {
    ground: frame(site.length ? site : g, 0),
    podium: frame(floors[podiumAt].rings, floors[podiumAt].z1),
    mid: frame(floors[midAt].rings, floors[midAt].z1),
    roof: frame(floors[topAt].rings, floors[topAt].z1),
  };
}

/** Lowest and highest an element may start above ground: ground items sit at most 8 m up, nothing goes below grade. */
const elementBase = (e: CustomElement, A: AnchorFrame) =>
  e.anchor === 'ground' ? Math.min(8, Math.max(0, e.zOffsetM)) : Math.max(0, A.z + e.zOffsetM);

/** Centre-to-centre spacing of the copies, or the radius of a radial ring. */
function elementSpacing(e: CustomElement): number {
  if (e.spacingM != null && Number.isFinite(e.spacingM)) return e.spacingM;
  const n = e.repeatCount;
  if (e.repeatAxis === 'radial') return Math.max(2, (Math.max(e.widthM, e.depthM) * 1.35 * n) / (2 * Math.PI));
  const s = e.repeatAxis === 'y' ? e.depthM : e.widthM;
  return s + Math.max(0.8, 0.6 * s);
}

function instancesOf(e: CustomElement, frames: Record<ElementAnchor, AnchorFrame>, X: XY, Y: XY): ElementInstance[] {
  const A = frames[e.anchor] ?? frames.ground;
  const base: XY = [A.c[0] + X[0] * e.xFrac * A.hx + Y[0] * e.yFrac * A.hy, A.c[1] + X[1] * e.xFrac * A.hx + Y[1] * e.yFrac * A.hy];
  const phi = (e.rotationDeg * Math.PI) / 180;
  const rot = (v: XY, a: number): XY => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  const ax = rot(X, phi);
  const ay = rot(Y, phi);
  const n = Math.max(1, Math.round(e.repeatCount));
  const sp = elementSpacing(e);
  const z0 = elementBase(e, A);
  const out: ElementInstance[] = [];
  for (let j = 0; j < n; j++) {
    let c = base;
    let [bx, by] = [ax, ay];
    if (n > 1 && e.repeatAxis === 'radial') {
      const a = (2 * Math.PI * j) / n;
      c = [base[0] + sp * (Math.cos(a) * ax[0] + Math.sin(a) * ay[0]), base[1] + sp * (Math.cos(a) * ax[1] + Math.sin(a) * ay[1])];
      [bx, by] = [rot(ax, a), rot(ay, a)];
    } else if (n > 1) {
      const o = (j - (n - 1) / 2) * sp;
      const dir = e.repeatAxis === 'y' ? ay : ax;
      c = [base[0] + dir[0] * o, base[1] + dir[1] * o];
    }
    out.push({
      id: e.id,
      kind: e.kind,
      material: e.material,
      colorHex: e.colorHex,
      opacity: e.opacity,
      anchor: e.anchor,
      c,
      ax: bx,
      ay: by,
      w: e.widthM,
      d: e.depthM,
      z0,
      h: e.heightM,
      copy: j,
      copies: n,
    });
  }
  return out;
}

/**
 * Every placed copy of a design's custom elements (the engine has already fitted them to the plot, the setbacks, the
 * 2 : 1 plane and the 23 m mid-rise cap). Anchors: ground = the whole site, podium = the podium roof, mid = the middle
 * sculptable floor, roof = the top roof deck; offsets are fractions of the anchor's half extents along the street (x)
 * and into the plot (y).
 */
export function customElementInstances(
  d: Design,
  elements: readonly CustomElement[] = d.customSpec ? elementsOf(d.customSpec) : [],
): ElementInstance[] {
  if (!elements.length) return [];
  const axes = designAxes(d);
  if (!axes) return [];
  const frames = anchorFrames(d, axes.X, axes.Y);
  if (!frames) return [];
  return elements.flatMap((e) => instancesOf(e, frames, axes.X, axes.Y));
}

/**
 * Fit the spec's custom elements to the site: ground items on the plot, raised items inside the ground floor's
 * footprint (so never over the setbacks or the fire road), every top under the 2 : 1 plane and, in regime B, below
 * 23 m. An element that does not fit is shrunk (and pulled towards its anchor's centre) or, failing that, dropped.
 */
function fitElements(d: Design, input: SiteInput, env: Envelope, spec: CustomBuildingSpec): { spec: CustomBuildingSpec; notes: string[] } {
  const els = elementsOf(spec);
  if (!els.length || !d.floors.length) return { spec, notes: [] };
  const axes = designAxes(d);
  const frames = axes ? anchorFrames(d, axes.X, axes.Y) : null;
  if (!axes || !frames) return { spec, notes: [] };
  const plot: PathsD = ringsToPaths([input.plot]);
  const footprint = ringsToPaths(env.footprint);
  const ground = ringsToPaths(d.floors.filter((f) => f.level === 1).flatMap((f) => f.rings));
  const raised = intersectD(ground, footprint, FillRule.NonZero, PREC);
  const fireRoad = d.site?.fireRoadRings ? ringsToPaths(d.site.fireRoadRings) : [];
  // Ground-level landscape features (pools, tree groves) sit in the open yard clear of the paved fire road;
  // ground-level architectural structures must obey the regime's legal setback footprint AND stay clear of the fire road.
  const groundYard = fireRoad.length ? differenceD(plot, fireRoad, FillRule.NonZero, PREC) : plot;
  const groundStructure = fireRoad.length ? differenceD(footprint, fireRoad, FillRule.NonZero, PREC) : footprint;
  const roofSlab = ringsToPaths(d.floors[d.floors.length - 1].rings);
  const podiumFloors = d.floors.filter((f) => f.part === 'podium');
  const podiumSlab = podiumFloors.length ? ringsToPaths(podiumFloors[podiumFloors.length - 1].rings) : raised;
  const midFloor = d.floors[Math.floor(d.floors.length / 2)];
  const midSlab = midFloor ? ringsToPaths(midFloor.rings) : raised;
  const planes = env.planes.filter((pl) => pl.kind === 'plane');
  const cap = d.regime === 'B' ? DECK_MAX : Infinity;
  const kept: CustomElement[] = [];
  const trimmed: string[] = [];
  const dropped: string[] = [];
  const floating: string[] = [];
  for (const e of els) {
    const isLandscapeGround = e.anchor === 'ground' && (e.kind === 'water-pool' || e.kind === 'tree-grove');
    const region = e.anchor === 'ground' ? (isLandscapeGround ? groundYard : groundStructure) : raised;
    let fit: { e: CustomElement; inst: ElementInstance[] } | null = null;
    search: for (const pull of [1, 0.7, 0.4, 0]) {
      for (const k of [1, 0.85, 0.7, 0.55, 0.4, 0.25]) {
        const cand: CustomElement = {
          ...e,
          xFrac: e.xFrac * pull,
          yFrac: e.yFrac * pull,
          widthM: Math.max(1, e.widthM * k),
          depthM: Math.max(1, e.depthM * k),
          spacingM: k < 1 || e.spacingM != null ? elementSpacing(e) * k : null,
        };
        const inst = instancesOf(cand, frames, axes.X, axes.Y);
        if (
          inst.every(
            (q) =>
              region.length && area(differenceD([elementCorners(q).map(([x, y]) => ({ x, y }))], region, FillRule.NonZero, PREC)) < 0.01,
          )
        ) {
          fit = { e: cand, inst };
          break search;
        }
      }
    }
    if (!fit) {
      dropped.push(e.id);
      continue;
    }
    // under the 2 : 1 plane at every corner of every copy, and below 23 m in regime B (ground water pools capped at landscape scale)
    let ceil = cap;
    for (const q of fit.inst) for (const p of elementCorners(q)) ceil = Math.min(ceil, planes.length ? heightAt(planes, p) : Infinity);
    const z0 = fit.inst[0].z0;
    const maxElemH = e.anchor === 'ground' && e.kind === 'water-pool' ? 2.5 : fit.e.heightM;
    const h = Math.min(maxElemH, ceil - z0 - 0.05);
    if (!(h >= 0.3)) {
      dropped.push(e.id);
      continue;
    }
    const out: CustomElement = {
      ...fit.e,
      heightM: h,
      zOffsetM: e.anchor === 'ground' ? z0 : Math.max(-6, z0 - (frames[e.anchor]?.z ?? 0)),
    };
    // Detect anything floating in mid-air off the roof / podium / mid slab or lifted above it (so the AI model gets a direct warning).
    const intentionalSpan = out.kind === 'sky-bridge' || out.kind === 'cantilever-deck';
    if (!intentionalSpan && (out.anchor === 'roof' || out.anchor === 'podium' || out.anchor === 'mid')) {
      const support = out.anchor === 'roof' ? roofSlab : out.anchor === 'podium' ? podiumSlab : midSlab;
      const offSlab =
        support.length > 0 &&
        fit.inst.some((q) => {
          const poly = [elementCorners(q).map(([x, y]) => ({ x, y }))];
          const a = area(poly);
          return a > 0 && area(differenceD(poly, support, FillRule.NonZero, PREC)) > Math.max(0.5, 0.12 * a);
        });
      const lifted = out.zOffsetM > 0.25;
      if (offSlab || lifted) {
        floating.push(
          `'${out.id}' (${offSlab && lifted ? `overhangs off the ${out.anchor} edge and is lifted above the slab` : offSlab ? `extends off the supporting ${out.anchor} slab into open air` : `floats ${out.zOffsetM.toFixed(1)} m above the ${out.anchor} deck`})`,
        );
      }
    }
    if (
      out.widthM < e.widthM - 1e-6 ||
      out.depthM < e.depthM - 1e-6 ||
      out.heightM < e.heightM - 1e-6 ||
      out.xFrac !== e.xFrac ||
      out.yFrac !== e.yFrac
    )
      trimmed.push(e.id);
    kept.push(out);
  }
  const notes: string[] = [];
  const list = (xs: string[]) => xs.map((x) => `'${x}'`).join(', ');
  notes.push(
    `Custom elements: ${kept.length} of ${els.length} placed${trimmed.length ? `; ${list(trimmed)} trimmed to stay on the plot, inside the ground floor's footprint and under the ${d.regime === 'B' ? '23 m cap and the ' : ''}2 : 1 plane` : ''}${dropped.length ? `; ${list(dropped)} dropped (no legal room for ${dropped.length === 1 ? 'it' : 'them'})` : ''}. They are architectural features with no floor area of their own.`,
  );
  if (floating.length) {
    notes.push(
      `WARNING (floating in air): ${floating.join('; ')}. Keep rooftop/podium elements seated directly on the actual roof slab (zOffsetM: 0, xFrac/yFrac inside the roof outline, not over a gap or off the edge) or remove them.`,
    );
  }
  return { spec: { ...spec, customElements: kept }, notes };
}

// ------------------------------------------------------------------------------------------- checks

/** The standard checklist (designs.ts finish), with the storey-height and unit checks under the builder's programme. */
function customChecks(d: Design, input: SiteInput, a: SiteAnalysis, env: Envelope, p: CP, stack: Stack): Design {
  const done = finish(d, input, a, env, p);
  const t = done.totals!;
  const { prof, spec } = p;
  const st = (ok: boolean): Check['status'] => (ok ? 'pass' : 'fail');
  const shops = t.retailGross > 0.5;
  const minTypical = input.type === 'office' ? MIN_STOREY.office : MIN_STOREY.room;
  const groundMin = shops ? MIN_STOREY.shop : input.type === 'office' ? MIN_STOREY.office : MIN_STOREY.room;
  const ground = done.floors[0] ? done.floors[0].z1 - done.floors[0].z0 : prof.ground;
  const typical = done.floors.filter((f) => f.use === 'main' && f.level > 1);
  const minMain = typical.length ? Math.min(...typical.map((f) => f.z1 - f.z0)) : prof.typical;
  const checks = done.checks.filter((c) => c.id !== 'storeys' && c.id !== 'unit');
  const storeys: Check = {
    id: 'storeys',
    label: 'Floor-to-floor heights',
    value: `${shops ? 'shop' : 'ground'} floor ${fmt(ground, 2)} m · ${fmt(prof.typical, 2)} m typical${stack.pk ? ` · ${fmt(prof.parking, 2)} m parking` : ''}`,
    limit: shops
      ? `shops ≥ ${fmt(MIN_STOREY.shop, 2)} m, ${input.type === 'office' ? 'offices' : 'rooms'} ≥ ${fmt(minTypical, 2)} m`
      : `≥ ${fmt(minTypical, 2)} m (${input.type === 'office' ? 'offices' : 'rooms'})`,
    clause: 'MR55 ข้อ22 (R19)',
    status: st(ground >= groundMin - 1e-9 && minMain >= minTypical - 1e-9),
  };
  const at = checks.findIndex((c) => c.id === 'eia' || c.id === 'energy');
  const extra: Check[] = [storeys];
  if (prof.unit && isResidential(input.type)) {
    const dorm = input.type === 'dorm';
    const u = prof.unit.unit;
    extra.push({
      id: 'unit',
      label: dorm ? 'Room size' : 'Unit size',
      value: `${fmt(u, 1)} m² average ${spec.program.unitLabel}`,
      limit: dorm ? `dormitory room ≥ ${ROOM_MIN.dormRoom} m² (apartment unit ≥ ${ROOM_MIN.unit} m²)` : `≥ ${ROOM_MIN.unit} m²`,
      clause: dorm ? 'MR55 ข้อ19; BMA27, BMA30 (R20)' : 'MR55 ข้อ19 (R20)',
      status: st(u >= (dorm ? ROOM_MIN.dormRoom : ROOM_MIN.unit) - 1e-9),
    });
  }
  if (shops && input.type !== 'mixed') {
    const cap = p.retailCap;
    extra.push({
      id: 'use-retail',
      label: 'Shop floor area (use gating)',
      value: `${fmt(t.retailGross)} m² of shops`,
      limit: Number.isFinite(cap) ? `≤ ${fmt(cap)} m²` : 'no cap (eligible)',
      clause: 'ข้อ ๑๔ (๑๒), ๓๖, ๓๗',
      status: st(t.retailGross <= cap + 0.5),
    });
  }
  if (spec.massing.maxStoreys != null)
    extra.push({
      id: 'max-storeys',
      label: 'Storey cap (brief)',
      value: `${done.floors.length} storeys`,
      limit: `≤ ${spec.massing.maxStoreys}`,
      clause: 'builder brief',
      status: st(done.floors.length <= spec.massing.maxStoreys),
    });
  checks.splice(at < 0 ? checks.length : at, 0, ...extra);
  const feasible = checks.every((c) => c.status !== 'fail');
  return {
    ...done,
    checks,
    feasible,
    reason: feasible
      ? undefined
      : checks
          .filter((c) => c.status === 'fail')
          .map((c) => c.label)
          .join(', '),
  };
}

// ------------------------------------------------------------------------------------------- design

const MASSING_WORD: Record<CustomBuildingSpec['massing']['style'], string> = {
  auto: 'best-fit massing',
  'courtyard-u': 'U-shaped courtyard block',
  'terraced-ziggurat': 'terraced ziggurat',
  'tower-podium': 'tower on podium',
  'sculpted-step': 'sculpted stepped tower',
};

/** Build, carve and check one regime's custom design. Null when that regime has no envelope at all. */
function attempt(input: SiteInput, a: SiteAnalysis, env: Envelope, regime: Regime, spec: CustomBuildingSpec): Design | { reason: string } {
  if (!env.available) return { reason: regime === 'C' ? `High-rise not allowed: ${env.reason}` : env.reason };
  const p = customParams(input, a, regime, spec);
  const style = spec.massing.style;
  let stack: Stack | null = null;
  let why = '';
  const pre: string[] = [];
  if (regime === 'B') {
    const court = style === 'courtyard-u' ? 'prefer' : style === 'auto' ? 'auto' : 'never';
    stack = blockStack(input, a, env, p, 'B', court);
    if (!stack) why = 'No floor fits under the mid-rise envelope';
    else if (style === 'courtyard-u' && !stack.court)
      pre.push('A U-shaped court does not fit this footprint (wings ≈ 15 m deep around a court ≥ 9 m wide), so the block stays solid.');
  } else if (style === 'terraced-ziggurat') {
    stack = blockStack(input, a, env, p, 'C', 'never');
    if (!stack) why = 'No floor fits inside the high-rise insets';
  } else {
    const r = towerStack(input, a, env, p);
    if (typeof r === 'string') {
      why = r;
      // a podium with nothing above it: a stepped high-rise block instead
      stack = blockStack(input, a, env, p, 'C', 'never');
      if (stack && !stack.floors.some((f) => f.part === 'tower')) stack = null;
      if (stack)
        pre.push(`No separate tower here (${why.charAt(0).toLowerCase()}${why.slice(1)}), so the high-rise is one block on the podium.`);
    } else stack = r;
  }
  if (!stack) return { reason: why || 'Nothing fits' };
  if (stack.floors[0]?.level !== 1 || !stack.floors.length) return { reason: 'No ground floor fits' };

  const n = frontNormal(p);
  const regions = stack.regions;
  const own: Owner = (r) => (regions.length ? ownerOf(r, regions) : 0);
  const columns = Math.max(1, regions.length);
  const carvable = (f: Floor) =>
    stack!.form === 'tower' ? f.part === 'tower' : f.level > 1 && f.use === 'main' && f.parkingArea < 0.5 && f.part !== 'podium';
  const c: Carved = { floors: stack.floors, notes: [], reserved: new Set(), bridges: new Set() };
  stack.floors.forEach((f, i) => {
    if (bridgeRingIndices(f).length) c.bridges.add(i);
  });
  const t0 = totalsC(p, c.floors);
  const padRequired = regime === 'C' && t0.deck >= HIGH_RISE_H;
  if (style === 'terraced-ziggurat') {
    if (!carveZiggurat(c, n, padRequired))
      c.notes.push('Too few main floors to step into ziggurat terraces here; the block keeps its full plates.');
  } else if (style !== 'courtyard-u') {
    const crown = crownFloorsFor(spec);
    // the standard mid-rise keeps a flat top; towers and sculpted blocks take the crown step the spec asks for
    if (crown > 0 && (stack.form === 'tower' || style === 'sculpted-step' || style === 'tower-podium'))
      carveCrown(c, n, own, columnFloors(c.floors, own, columns, carvable), crown, padRequired);
  }
  if (spec.massing.midTowerSkyGarden) {
    if (stack.form === 'tower' || regime === 'C') carveSkyGarden(c, n, own, columnFloors(c.floors, own, columns, carvable));
    else c.notes.push('No mid-tower sky garden: a mid-rise block below 23 m has no tower of 10 floors or more.');
  }
  if (style === 'sculpted-step') carveSculpted(c, n, own, columnFloors(c.floors, own, columns, carvable));
  const carved = c.floors;
  const N = regions.length > 1 ? floorsPerTower(carved, regions).filter((k) => k > 0) : [];
  const want = sculptOf(spec).towerCount;
  if (want != null) {
    const got = stack.form === 'tower' ? Math.max(1, N.length) : 0;
    if (!got)
      pre.push(
        `The brief asks for ${want} tower${want === 1 ? '' : 's'}, but this massing is a single block, so the count does not apply.`,
      );
    else if (got !== want)
      pre.push(
        `The brief asks for ${want} tower${want === 1 ? '' : 's'}; ${got === 1 ? 'only one tower' : `${got} towers`} fit${got === 1 ? 's' : ''} the 6 m insets, the 16 m spacing and the 2 : 1 plane here.`,
      );
  }

  const compose = (floors: Floor[], extra: string[]): Design | { reason: string } => {
    const notes = [...pre];
    const t = totalsC(p, floors);
    if (t.mainGross <= 0)
      return {
        reason: 'Parking demand fills every floor; no room for the main use',
      };

    // ---- notes
    const { prof } = p;
    const unitWord = spec.program.unitLabel;
    if (regime === 'C')
      notes.unshift(
        `High-rise (regime C) ${MASSING_WORD[style]}: ${a.regimeC.reason}; 6 m clear on every side, a 6 m fire road and a 10 × 10 m roof pad.`,
      );
    else {
      const towerish = style === 'tower-podium' || style === 'sculpted-step';
      notes.unshift(
        `Mid-rise (regime B) ${towerish ? 'block' : MASSING_WORD[style]}: roof deck below 23 m and under 10,000 m² of floor area, so the high-rise rules never apply${towerish ? `; the ${MASSING_WORD[style]} needs the high-rise regime, so it is read here as a compact block` : ''}.`,
      );
    }
    const storeys = `${floors.length} store${floors.length === 1 ? 'y' : 'ys'}: ${fmt(prof.ground, 1)} m ground floor${floors.length > 1 + stack.pk ? `, ${fmt(prof.typical, 2)} m typical floors` : ''}${stack.pk ? `, ${stack.pk} parking floor${stack.pk === 1 ? '' : 's'} at ${fmt(prof.parking, 1)} m` : ''}`;
    notes.push(
      t.units > 0
        ? `Programme: ${fmt(t.units)} ${unitWord} of ≈ ${fmt(prof.unit!.unit)} m² at ${Math.round(prof.netToGross * 100)}% net-to-gross on ${storeys}.`
        : `Programme: ${fmt(t.net)} m² of net ${input.type === 'office' ? 'lettable office space' : 'area'} at ${Math.round(prof.netToGross * 100)}% net-to-gross on ${storeys}.`,
    );
    if (t.retailGross > 0.5) {
      const g = floors[0];
      const L = streetFrontage(ringsToPaths(g.rings), p.street);
      const byShare = p.retailShare * (g.area - g.lobbyArea);
      const why =
        Number.isFinite(p.retailCap) && t.retailGross >= p.retailCap - 1
          ? `capped by the ย.7 commerce limit of ${fmt(p.retailCap)} m²`
          : t.retailGross < byShare - 1
            ? `the full ${DESIGN.mixed.shopDepth} m-deep street frontage; the brief's ${Math.round(p.retailShare * 100)}% of the ground floor would run deeper than a shop`
            : `${Math.round(p.retailShare * 100)}% of the ground floor after the lobby, as briefed`;
      notes.push(
        `Street-front shops and cafés: ${fmt(t.retailGross)} m² along ${fmt(L)} m of street faces (${why}), parked at 1 per ${PARKING_RATE.commercial} m².`,
      );
    } else if (p.retailShare > 0)
      notes.push('No street-front shops fit: the ground floor has no street face or the caps leave no room for them.');
    if (stack.compact)
      notes.push(
        `Large site: the capped programme stands as a compact ${stack.compact.floors}-storey block on the street side instead of a ${fmt(stack.compact.plate)} m² slab; ${fmtArea(stack.compact.open)} of the plot stays open.`,
      );
    if (stack.phase?.capped)
      notes.push(
        `Capped programme on a large footprint: the podium takes a ${fmt(stack.phase.parcel)} m² street-front parcel of the ${fmt(stack.phase.full)} m² buildable area, so the ${fmt(p.cap)} m² cap stands as a tower rather than a low slab; ${fmtArea(p.site - (floors[0]?.area ?? 0))} of the plot stays open.`,
      );
    else if (stack.phase) {
      const left = p.cap - t.gfa;
      notes.push(
        `Large site (${fmtArea(p.site)}): phase 1 of a masterplan on a ${fmt(stack.phase.parcel)} m² street-front parcel of the ${fmt(stack.phase.full)} m² high-rise footprint${left > 50 ? `; ${fmt(left)} m² of the GFA cap is left for later phases` : ''}.`,
      );
    }
    if (stack.court) {
      const from = stack.pk + 2;
      notes.push(
        `Floors ${from}–${floors.length} wrap a U-shaped courtyard open to the street: wings ≈ ${stack.court.wing} m deep so every ${unitWord.replace(/s$/, '')} faces daylight, around a ${fmt(stack.court.court)} m² court on the roof of the ${stack.pk ? `${stack.pk + 1}-storey base` : 'ground floor'}.`,
      );
    }
    if (stack.form === 'tower') {
      const tf = floors.filter((f) => f.part === 'tower');
      if (N.length > 1)
        notes.push(
          `${N.length === 2 ? 'Twin towers' : `${N.length}-tower cluster`} of ${N.join(' / ')} floors on a ${stack.pk + 1}-storey podium, plates ${fmt(spec.massing.towerDepth)} m deep and ≥ 16 m apart, stepping down from the tallest at the back of the plot where the 2 : 1 plane is highest.`,
        );
      else
        notes.push(
          `Tower of ${tf.length} floors × ≈ ${fmt(tf[0]?.area ?? 0)} m², ${fmt(spec.massing.towerDepth)} m deep, on a ${stack.pk + 1}-storey podium (ground lobby + ${stack.pk} parking floor${stack.pk === 1 ? '' : 's'}), set at the back of the plot where the 2 : 1 plane is highest.`,
        );
    }
    if (stack.bridge)
      notes.push(
        `Sky-bridge: an enclosed, glazed ${SKY_BRIDGE.storeys}-storey link spans the ${fmt(stack.bridge.gap, 1)} m between the two closest towers on floors ${stack.bridge.levels.map((l) => stack!.pk + 2 + l).join('–')}; its ${fmt(stack.bridge.area * SKY_BRIDGE.storeys)} m² count in the GFA like any floor.`,
      );
    else if (spec.massing.skyBridge)
      notes.push(
        N.length > 1
          ? 'No sky-bridge: no two towers face each other 6–36 m apart over the podium with room for a bridge under the 2 : 1 plane.'
          : 'No sky-bridge: this plot carries a single tower, and the bridge needs twin towers.',
      );
    notes.push(...c.notes, ...extra);
    if (spec.massing.maxStoreys != null)
      notes.push(`Height capped at ${spec.massing.maxStoreys} storeys as briefed; this design has ${floors.length}.`);
    const bays = t.parkingSupplied;
    notes.push(
      bays > 0
        ? `Parking: ${fmt(bays)} bays for ${fmt(t.parkingRequired)} required (${t.parkingBasis}), on the ground floor${stack.pk ? ` and ${stack.pk} parking floor${stack.pk === 1 ? '' : 's'} (3.0 m)` : ''}; no basement, so the planted open space stays on natural ground.`
        : `Parking: none required (${t.parkingBasis}).`,
    );
    if (regime === 'C')
      notes.push(
        input.toggles.fireRoadPlanted
          ? 'The 6 m clear band around the building doubles as the fire-engine road, in grass-block counted as planted (Assumptions).'
          : 'The 6 m clear band around the building doubles as the fire-engine road (paved, uncovered); the planted open space lies beyond it.',
      );
    else if (t.deck >= HIGH_RISE_H - 0.5 || t.grossAll >= EXTRA_LARGE_GFA - 50)
      notes.push('A mid-rise cap binds: the roof deck stays below 23 m and the floor area under 10,000 m².');

    const d: Design = {
      id: 'custom',
      name: spec.name,
      tagline: spec.tagline,
      regime,
      feasible: true,
      floors,
      totals: t,
      checks: [],
      notes,
      customSpec: spec,
      unitLabel: spec.program.unitLabel,
    };
    return customChecks(d, input, a, env, p, stack!);
  };

  const plain = compose(carved, []);
  const sculpt = sculptOf(spec);
  if (!isSculpted(sculpt) || !isDesign(plain)) return plain;
  const ctx: SculptCtx = { env, regime, n, own, bridges: c.bridges };
  for (const [lambda, grow] of [
    [1, true],
    [1, false],
    [0.6, false],
    [0.3, false],
  ] as const) {
    const r = sculptStack(carved, sculpt, ctx, lambda, grow);
    if (!r) continue;
    const alt = compose(r.floors, [sculptNote(sculpt, lambda, r)]);
    if (isDesign(alt) && alt.feasible) return alt;
  }
  return {
    ...plain,
    notes: [
      ...plain.notes,
      'Sculpting skipped: no twist, taper, chamfer or tier setting tried (down to 30% of the brief) kept every floor inside the setbacks and the 2 : 1 plane with all the ย.7 checks passing, so the floors keep their plain plates.',
    ],
  };
}

function failedCustom(spec: CustomBuildingSpec, regime: Regime, reason: string, notes: string[]): Design {
  return {
    id: 'custom',
    name: spec.name,
    tagline: spec.tagline,
    regime,
    feasible: false,
    reason,
    floors: [],
    totals: null,
    checks: [],
    notes,
    customSpec: spec,
    unitLabel: spec.program.unitLabel,
  };
}

const isDesign = (x: Design | { reason: string }): x is Design => 'floors' in x;

/**
 * The builder's custom concept for this site, under the legal basis the spec names. `analysis`, `envB` and `envC`
 * are reused when they were computed for that building type (the envelopes don't depend on it); otherwise the site
 * is re-analysed for it. Regime: 'B' and 'C' as asked (C falls back to B where high-rise isn't allowed, with a note
 * saying why); 'auto' takes C for towers wherever it is allowed, B for a U-court, and otherwise whichever regime
 * builds more floor area (C only when it adds > 10%). Infeasible only when neither regime fits.
 */
export function generateCustomDesign(
  input: SiteInput,
  analysis: SiteAnalysis,
  envB: Envelope,
  envC: Envelope,
  spec: CustomBuildingSpec,
): Design {
  const type = spec.legalBasis;
  const inp: SiteInput = input.type === type ? input : { ...input, type };
  const a = input.type === type ? analysis : analyseSite(inp);
  const pref = spec.massing.preferredRegime;
  const style = spec.massing.style;
  const head: string[] = spec.rationale ? [spec.rationale] : [];
  const cOk = envC.available && a.regimeC.available;
  const run = (r: Regime) => attempt(inp, a, r === 'B' ? envB : envC, r, spec);
  const gfa = (d: Design) => d.totals?.gfa ?? 0;
  const better = (x: Design, y: Design) => (x.feasible !== y.feasible ? (x.feasible ? x : y) : gfa(x) >= gfa(y) ? x : y);

  let chosen: Design | null = null;
  const fallback: string[] = [];
  let failure = '';
  if (pref === 'C' && !cOk)
    fallback.push(
      `You asked for a high-rise, but regime C isn't allowed here (${envC.reason || a.regimeC.reason}), so this is a mid-rise below 23 m instead.`,
    );
  const first: Regime[] =
    pref === 'B'
      ? ['B']
      : pref === 'C'
        ? [cOk ? 'C' : 'B']
        : !cOk || style === 'courtyard-u'
          ? ['B']
          : style === 'tower-podium'
            ? ['C']
            : ['B', 'C'];
  const tried = new Map<Regime, Design | { reason: string }>();
  for (const r of first) tried.set(r, run(r));
  const got = [...tried.values()].filter(isDesign);
  if (got.length === 2) {
    const [b, c] = got[0].regime === 'B' ? got : [got[1], got[0]];
    chosen = c.feasible && (!b.feasible || gfa(c) > 1.1 * gfa(b)) ? c : b.feasible ? b : better(b, c);
    if (chosen === c && b.feasible)
      fallback.push(`Regime C builds ${fmt(gfa(c))} m² against ${fmt(gfa(b))} m² below 23 m, so this concept goes high-rise.`);
    else if (chosen === b && c.feasible)
      fallback.push(
        `A high-rise would build ${fmt(gfa(c))} m² here against ${fmt(gfa(b))} m² below 23 m (the caps bind either way), so this concept stays mid-rise and skips the high-rise insets, fire road and extra open space.`,
      );
  } else chosen = got[0] ?? null;
  // the preferred regime fails: try the other one before giving up
  if (!chosen || !chosen.feasible) {
    const other: Regime | null = !tried.has('B') ? 'B' : !tried.has('C') && cOk && pref !== 'B' ? 'C' : null;
    if (other) {
      const alt = run(other);
      tried.set(other, alt);
      if (isDesign(alt) && (!chosen || better(alt, chosen) === alt)) {
        const was = chosen ? (chosen.regime === 'C' ? 'high-rise' : 'mid-rise') : first[0] === 'C' ? 'high-rise' : 'mid-rise';
        const why = chosen?.reason ?? [...tried.values()].map((x) => (isDesign(x) ? '' : x.reason)).find(Boolean) ?? '';
        fallback.push(
          `The ${was} version doesn't work here${why ? ` (${why.charAt(0).toLowerCase()}${why.slice(1)})` : ''}, so this is ${other === 'C' ? 'a high-rise (regime C)' : 'a mid-rise below 23 m (regime B)'} instead.`,
        );
        chosen = alt;
      }
    }
  }
  if (!chosen) {
    failure = [...tried.values()].map((x) => (isDesign(x) ? x.reason : x.reason)).filter(Boolean)[0] ?? 'Nothing fits on this site';
    return failedCustom(spec, first[0], failure, [...head, ...fallback]);
  }
  const fitted = fitElements(chosen, inp, chosen.regime === 'B' ? envB : envC, spec);
  return { ...chosen, customSpec: fitted.spec, notes: [...head, ...fallback, ...chosen.notes, ...fitted.notes] };
}
