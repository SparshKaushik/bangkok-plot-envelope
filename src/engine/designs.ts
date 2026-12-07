// Concept designs (spec §6). Each design is a parametric massing inside one envelope, with floor-by-floor
// area accounting and a checklist that re-verifies the geometry against the envelope (not just the
// construction), so a bug in a generator shows up as a failed check rather than a wrong number.
import {
  areaD,
  differenceD,
  EndType,
  FillRule,
  inflatePathsD,
  intersectD,
  JoinType,
  simplifyPathsD,
  unionD,
  type PathD,
  type PathsD,
} from 'clipper2-ts';
import { interiorPoint, pointInRing, signedArea, type XY } from '../geo/local';
import { floorsUnder23, openSpaceRequired, requiredParking, type PlaneLine, type SiteAnalysis } from './analysis';
import {
  CAR_AREA,
  DESIGN,
  EIA,
  EIA_COMMERCIAL,
  EXTRA_LARGE_GFA,
  FLOOR,
  FLOOR_OPEN_SPACE,
  HIGH_RISE_H,
  LAND_OPEN_SPACE,
  MIN_STOREY,
  PARAPET,
  PARKING_MODULE_WIDTH,
  ROOM_MIN,
  ZONE_Y7,
} from './constants';
import {
  clipAbove,
  fromPath,
  heightAt,
  openPaths,
  pathsArea,
  pathsToRings,
  ringsToPaths,
  toPath,
  type Envelope,
  type Plane,
} from './envelope';
import { isResidential, type BuildingType, type Regime, type SiteInput } from './types';
import type { CustomBuildingSpec } from './customSpec';

const PREC = 3;
export const DECK_MAX = HIGH_RISE_H - 0.1; // roof deck strictly below 23.00 m, with a 10 cm margin

export type FloorUse = 'ground' | 'parking' | 'main';

export interface Floor {
  level: number; // 1 = ground
  z0: number;
  z1: number;
  rings: XY[][];
  /** area = mainArea + retailArea + parkingArea + lobbyArea */
  area: number;
  use: FloorUse;
  parkingArea: number;
  mainArea: number;
  lobbyArea: number;
  /** Street-front shops (condo over shops, ground floor only); 0 for every other type and floor. */
  retailArea: number;
  part: 'podium' | 'tower' | 'block';
  /** Custom AI design: carved-out open landscaped sky-garden deck floor partway up a tower. */
  skyGarden?: boolean;
}

export type CheckStatus = 'pass' | 'fail' | 'warn' | 'info';
export interface Check {
  id: string;
  label: string;
  value: string;
  limit: string;
  clause: string;
  status: CheckStatus;
}

export interface Totals {
  gfa: number; // counted GFA (parking per toggle D1)
  grossAll: number; // all enclosed floor area = main + retail + parking + lobby
  mainGross: number;
  parkingGross: number;
  lobbyGross: number;
  /** Street-front shops on the ground floor (condo over shops); 0 otherwise. */
  retailGross: number;
  core: number; // core & circulation within main floors
  net: number; // saleable / lettable / key area
  units: number; // condo units, dormitory / apartment rooms, hotel keys (0 for office)
  parkingRequired: number;
  parkingSupplied: number;
  parkingBasis: string;
  floors: number;
  deck: number; // roof deck height
  highest: number; // deck + parapet / plant
  footprint: number;
  openSpace: number;
  openRequired: number;
  openGoverns: string;
  far: number;
  usable: number; // GFA excl. parking (EIA usable-area proxy), shops included
}

/**
 * Ground-level site geometry for drawing the legal open space. Rings keep their orientation so holes
 * survive: outer boundaries are counter-clockwise, holes (the building, or the fire road around it) clockwise.
 */
export interface SiteRings {
  /** High-rise with a paved fire road: the 6 m ring around the ground footprint, clipped to the plot. */
  fireRoadRings?: XY[][];
  /** Open space on natural ground that can be planted: plot − ground footprint (− the paved fire road). */
  plantedRings?: XY[][];
}

export interface Design {
  id: 'midrise' | 'tower' | 'eialight' | 'custom';
  name: string;
  tagline: string;
  regime: Regime;
  feasible: boolean;
  reason?: string;
  floors: Floor[];
  totals: Totals | null;
  checks: Check[];
  notes: string[];
  site?: SiteRings;
  /** Outward unit normals of the plot edges on roads: the street faces (shopfronts face these). */
  street?: XY[];
  /** Custom AI building specification (drives custom 3D facades, crowns, sky-bridge & open-area amenities). */
  customSpec?: CustomBuildingSpec;
  /** Custom plural label for units (e.g. "suites", "lofts", "clinics"). */
  unitLabel?: string;
}

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
/** An area for notes: m² up to 2 ha, hectares beyond. */
const fmtArea = (m2: number) => (m2 >= 20000 ? `${fmt(m2 / 10000, 1)} ha` : `${fmt(m2)} m²`);
const area = pathsArea;

export function insetPaths(ps: PathsD, d: number): PathsD {
  if (d <= 0) return ps;
  return inflatePathsD(ps, -d, JoinType.Miter, EndType.Polygon, 4, PREC);
}

/** Inset `ps` until its area ≤ target (bisection on the inset distance). */
export function insetToArea(ps: PathsD, target: number): PathsD {
  if (area(ps) <= target) return ps;
  if (target <= 0) return [];
  let lo = 0;
  let hi = 60;
  let best: PathsD = [];
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    const r = insetPaths(ps, mid);
    if (area(r) > target) lo = mid;
    else {
      hi = mid;
      best = r;
    }
  }
  return best;
}

/** Largest inset distance that leaves a non-empty polygon (≈ inradius). */
export function inradius(ps: PathsD): number {
  if (!ps.length) return 0;
  ps = simplifyPathsD(ps, 0.1); // 10 cm is plenty for a clear-width check, and insets of dense outlines are slow
  let lo = 0;
  let hi = Math.min(60, maxInset(ps) + 0.01); // deep insets past the inradius are the slowest
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (area(insetPaths(ps, mid)) > 0.01) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Upper bound on any inset that leaves area: 2A/P (equal to the inradius for tangential polygons). */
function maxInset(ps: PathsD): number {
  let per = 0;
  for (const path of ps)
    for (let i = 0; i < path.length; i++) {
      const q = path[(i + 1) % path.length];
      per += Math.hypot(q.x - path[i].x, q.y - path[i].y);
    }
  return per > 0 ? (2 * area(ps)) / per : 0;
}

export function rectUV(n: XY, uMin: number, uMax: number, vMin: number, vMax: number): PathD {
  const t: XY = [-n[1], n[0]]; // along the road
  const P = (u: number, v: number): XY => [n[0] * u + t[0] * v, n[1] * u + t[1] * v];
  return toPath([P(uMin, vMin), P(uMax, vMin), P(uMax, vMax), P(uMin, vMax)]);
}

export interface Params {
  type: BuildingType;
  site: number;
  cap: number; // counted-GFA cap
  grossCap: number; // total floor area incl. parking (regime thresholds)
  roomCap: number;
  usableCap: number; // cap on main + lobby + shops (EIA-light)
  mainCap: number; // cap on main-use gross (EIA-light units)
  /** Condo over shops: share of the ground floor (after the lobby) given to shops, and the cap on their area. */
  retailShare: number;
  retailCap: number;
  excludeParking: boolean;
  /** Direction along which partial floors are cut (keeps full depth). */
  cutDir: XY;
  /** Outward unit normals of the street faces (road edges of the plot). */
  street: XY[];
}

/** Length of a plate's walls that face a street: outward normal within ~45° of a road's (m). */
export function streetFrontage(rings: PathsD, street: XY[]): number {
  let L = 0;
  for (const path of rings)
    for (let i = 0; i < path.length; i++) {
      const a = path[i];
      const b = path[(i + 1) % path.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      // clipper paths: outer rings counter-clockwise, holes clockwise, so the solid is always on the left
      if (len > 1e-6 && street.some((q) => (q[0] * dy - q[1] * dx) / len > 0.7)) L += len;
    }
  return L;
}

/** Net-to-gross and the average unit / room / key of the main use (null for office: no units). */
export function unitModel(type: BuildingType): { netToGross: number; unit: number } | null {
  switch (type) {
    case 'condo':
      return { netToGross: DESIGN.condo.netToGross, unit: DESIGN.condo.avgUnit };
    case 'mixed':
      return { netToGross: DESIGN.mixed.netToGross, unit: DESIGN.mixed.avgUnit };
    case 'dorm':
      return { netToGross: DESIGN.dorm.netToGross, unit: DESIGN.dorm.avgUnit };
    case 'hotel':
      return { netToGross: DESIGN.hotel.netToGross, unit: DESIGN.hotel.avgKey };
    default:
      return null;
  }
}

/** Units / rooms / keys and parking demand for a given main-use gross area (plus lobby and shops). */
function program(p: Params, mainGross: number, lobby: number, retail: number, height: number) {
  const m = unitModel(p.type);
  const net = mainGross * (m ? m.netToGross : DESIGN.office.netToGross);
  const units = m ? Math.floor(net / m.unit) : 0;
  const req = requiredParking({
    type: p.type,
    gfaExParking: mainGross + lobby + retail,
    height,
    largeUnits: 0, // average units 22–35 m² < 60 m²
    rooms: units,
    officeArea: mainGross,
    retailArea: retail,
  });
  return { net, units, req };
}

/** Max main-use gross allowed by caps (rooms, EIA-light). */
function mainLimit(p: Params): number {
  let lim = p.mainCap;
  if (p.type === 'hotel' && Number.isFinite(p.roomCap))
    lim = Math.min(lim, ((p.roomCap + 0.999) * DESIGN.hotel.avgKey) / DESIGN.hotel.netToGross);
  return lim;
}

export function lobbyFor(type: BuildingType, a: number): number {
  const [share, lo, hi] = type === 'hotel' ? [0.3, 200, 1200] : [0.12, 100, 450];
  return Math.min(a, Math.max(lo, Math.min(hi, share * a)));
}

/** Binary-search a half-plane cut of `ps` along `axis` (keeping the low or high side) until area ≤ target. */
function cutAlong(ps: PathsD, target: number, axis: XY, keepHigh: boolean): PathsD {
  let sMin = Infinity;
  let sMax = -Infinity;
  for (const path of ps)
    for (const q of path) {
      const s = axis[0] * q.x + axis[1] * q.y;
      sMin = Math.min(sMin, s);
      sMax = Math.max(sMax, s);
    }
  const n: XY = [axis[1], -axis[0]];
  let lo = sMin;
  let hi = sMax;
  let best: PathsD = [];
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const clip = keepHigh ? rectUV(n, -1e4, 1e4, mid, sMax + 1) : rectUV(n, -1e4, 1e4, sMin - 1, mid);
    const r = intersectD(ps, [clip], FillRule.NonZero, PREC);
    if (area(r) > target) {
      if (keepHigh) lo = mid;
      else hi = mid;
    } else {
      if (keepHigh) hi = mid;
      else lo = mid;
      best = r;
    }
  }
  return best;
}

const MIN_ROOM_WING = 6; // m — minimum usable habitable wing width when trimming partial top floors

/**
 * Cut a plate along `dir` (keeping full depth) until its area ≤ target. If that cut slices a courtyard
 * wing lengthwise into a thin sliver (< 6 m wide), also try trimming from the road-facing tips back
 * (shortening U-arms symmetrically) and strip any remaining sub-6 m slivers so partial top floors never
 * leave unbuildably thin rooms.
 */
export function cutToArea(ps: PathsD, target: number, dir: XY): PathsD {
  const a0 = area(ps);
  if (a0 <= target) return ps;
  if (target <= 0) return [];
  const rawA = cutAlong(ps, target, dir, false);
  const aRawA = area(rawA);
  // Only guard against slivers if the source plate itself is ≥ 6 m wide.
  const canClean = area(openPaths(ps, MIN_ROOM_WING, 30)) >= 0.7 * a0;
  if (!canClean) return rawA;

  const cleanA = openPaths(rawA, MIN_ROOM_WING, 30);
  if (area(cleanA) >= 0.96 * aRawA) return rawA;

  // Slicing along `dir` left a thin sliver (e.g. lengthwise through a U-courtyard arm): try trimming
  // perpendicular to `dir` from the front tips back (keeping the deeper rear under the 2:1 plane).
  const n: XY = [dir[1], -dir[0]];
  const rawB = cutAlong(ps, target, n, true);
  const cleanB = openPaths(rawB, MIN_ROOM_WING, 30);
  if (area(cleanB) >= 0.96 * area(rawB) && area(cleanB) >= area(cleanA)) return rawB;

  // Also try the opposite end along `dir` and pick whichever clean result preserves the most usable area.
  const rawC = cutAlong(ps, target, dir, true);
  const cleanC = openPaths(rawC, MIN_ROOM_WING, 30);
  const cands = [cleanA, cleanB, cleanC].filter((c) => c.length > 0 && area(c) <= target + 0.5);
  cands.sort((x, y) => area(y) - area(x));
  return cands[0] ?? cleanA;
}

export type Plate = { rings: PathsD; z0: number; z1: number; part: Floor['part'] };

/** Extent of `ps` in the (u, v) frame: u along `n` (into the plot from the road), v along the road. */
export function uvBounds(ps: PathsD, n: XY) {
  let uMin = Infinity,
    uMax = -Infinity,
    vMin = Infinity,
    vMax = -Infinity;
  for (const path of ps)
    for (const q of path) {
      const u = n[0] * q.x + n[1] * q.y;
      const v = -n[1] * q.x + n[0] * q.y;
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    }
  return { uMin, uMax, vMin, vMax };
}

/** Clipper output with a negative-area path has a hole. */
export const hasHole = (ps: PathsD) => ps.some((q) => areaD(q) < 0);

/** Rings with their orientation kept (outer CCW, holes CW) so a renderer can tell holes apart. */
function signedRings(ps: PathsD): XY[][] {
  const rings = ps.map(fromPath).filter((r) => r.length >= 3);
  const total = ps.reduce((s, q) => s + areaD(q), 0);
  return total < 0 ? rings.map((r) => r.reverse()) : rings;
}

/**
 * Remove a strip of depth `d` from the road-facing (low-u) side of a plate, measured from `uFront`
 * (default: the plate's own front face). Returns null when that would split or gut the plate.
 */
export function stepBack(ps: PathsD, n: XY, d: number, uFront?: number, minKeep = 0.5): PathsD | null {
  const b = uvBounds(ps, n);
  const u0 = (uFront ?? b.uMin) + d;
  if (u0 <= b.uMin) return ps;
  const out = intersectD(ps, [rectUV(n, u0, b.uMax + 1, b.vMin - 1, b.vMax + 1)], FillRule.NonZero, PREC);
  if (!out.length || out.length !== ps.length || hasHole(out)) return null;
  const a = area(out);
  if (a < 30 || a < minKeep * area(ps)) return null;
  return out;
}

/** Re-cut a finished floor to new rings, scaling its use split so the area accounting still reconciles. */
export function reshapeFloor(f: Floor, rings: PathsD): Floor {
  const a = area(rings);
  const k = f.area > 0 ? a / f.area : 0;
  return {
    ...f,
    rings: pathsToRings(rings),
    area: a,
    mainArea: f.mainArea * k,
    parkingArea: f.parkingArea * k,
    lobbyArea: f.lobbyArea * k,
    retailArea: f.retailArea * k,
  };
}

const COURT = { wing: [15, 14, 16], minWidth: 9, minFootprint: 700, sliver: 6 } as const;

/**
 * U-shaped daylight court for a mid-rise footprint: everything deeper than `wing` from the outline (the
 * core), opened to the road through a slot as wide as the core, so the plate stays one simple ring with
 * no hole. Wings follow the outline at ~15 m depth (single-aspect units either side of a corridor get
 * daylight from the court or the street). Null when the footprint is too small or the result would split.
 */
export function courtyardFootprint(fp: PathsD, n: XY): { rings: PathsD; wing: number; court: number } | null {
  if (!fp.length || area(fp) < COURT.minFootprint) return null;
  const simple = simplifyPathsD(fp, 0.05); // the core only shapes the notch; the result is cut from `fp` itself
  for (const wing of COURT.wing) {
    const core = insetPaths(simple, wing);
    if (area(core) < COURT.minWidth * COURT.minWidth) continue;
    const c = uvBounds(core, n);
    if (c.vMax - c.vMin < COURT.minWidth || c.uMax - c.uMin < COURT.minWidth) continue;
    const f = uvBounds(fp, n);
    const slot = rectUV(n, f.uMin - 1, (c.uMin + c.uMax) / 2, c.vMin, c.vMax);
    const notch = unionD([...core, slot], FillRule.NonZero, PREC);
    const rings = openPaths(differenceD(fp, notch, FillRule.NonZero, PREC), COURT.sliver, 30);
    if (rings.length !== fp.length || hasHole(rings)) continue;
    const kept = area(rings);
    if (kept < 0.35 * area(fp)) continue; // the GFA comparison in midRiseDesign decides whether it is worth it
    return { rings, wing, court: area(fp) - kept };
  }
  return null;
}

/** Road-facing normal for a design: the governing plane's, else perpendicular to the cut direction. */
export const frontNormal = (p: Params): XY => [p.cutDir[1], -p.cutDir[0]];

/**
 * Allocate uses bottom-up for a given parking demand (spaces): ground floor = lobby + parking + main;
 * parking then fills podium/block floors (never the tower); everything else is main use. Then trim to
 * the GFA, room and EIA caps from the top (partial top floor cut along its length; < 40% → dropped).
 */
/** Whole parking spaces in an area (the epsilon absorbs float drift from scaling floor areas). */
export const spacesIn = (parkingArea: number) => Math.floor(parkingArea / CAR_AREA + 1e-6);

function allocate(p: Params, plates: Plate[], spaces: number): Floor[] {
  let parkLeft = spaces * CAR_AREA;
  const floors: Floor[] = [];
  let gfa = 0;
  let gross = 0;
  let mainSum = 0;
  let usable = 0;
  const mLim = mainLimit(p);
  for (let i = 0; i < plates.length; i++) {
    const pl = plates[i];
    const a = area(pl.rings);
    if (a < 1) break;
    let lobbyArea = i === 0 ? lobbyFor(p.type, a) : 0;
    // condo over shops: street-front shops take a share of the ground floor left after the residential lobby
    // shops: a share of what is left of the ground floor (or of the capped programme, when that is smaller) after the
    // lobby, at most one shop depth along the street faces, the ย.7 commerce cap and the design cap
    let retailArea = 0;
    if (i === 0 && p.retailShare > 0) {
      const budget = Math.min(a, p.cap - gfa, p.grossCap - gross, p.usableCap - usable) - lobbyArea;
      const front = DESIGN.mixed.shopDepth * streetFrontage(pl.rings, p.street);
      retailArea = Math.max(0, Math.min(budget * p.retailShare, p.retailCap, front));
    }
    let parkingArea = pl.part === 'tower' ? 0 : Math.min(a - lobbyArea - retailArea, parkLeft);
    let mainArea = a - lobbyArea - retailArea - parkingArea;
    // caps: counted GFA (FAR, use gating), total floor area (regime thresholds), main-use caps
    const counted = () => mainArea + lobbyArea + retailArea + (p.excludeParking ? 0 : parkingArea);
    const total = () => mainArea + lobbyArea + retailArea + parkingArea;
    const roomMain = Math.min(mLim - mainSum, p.usableCap - usable - lobbyArea - retailArea);
    if (mainArea > roomMain) mainArea = Math.max(0, roomMain);
    // shops give way before the lobby when the usable-area cap (EIA-light) is tighter than the ground floor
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

/**
 * Fixed point: parking demand depends on the main area, which depends on how much parking takes.
 * Plain iteration usually settles in 2–3 passes. When a cap binds it can oscillate, so fall back to a
 * binary search for the fewest spaces that cover their own demand (more spaces → less main area →
 * less demand, so that predicate is monotone); the fewest such spaces leave the most main area.
 */
function solveStack(p: Params, plates: Plate[]): { floors: Floor[]; ok: boolean; shortfall: number } {
  const evalAt = (spaces: number) => {
    const floors = allocate(p, plates, spaces);
    const main = floors.reduce((s, f) => s + f.mainArea, 0);
    const lobby = floors.reduce((s, f) => s + f.lobbyArea, 0);
    const retail = floors.reduce((s, f) => s + f.retailArea, 0);
    const deck = floors.length ? floors[floors.length - 1].z1 : 0;
    const req = program(p, main, lobby, retail, deck).req.spaces;
    const supplied = spacesIn(floors.reduce((s, f) => s + f.parkingArea, 0));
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
  // binary search on the number of spaces placed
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

function totalsOf(p: Params, floors: Floor[]): Totals {
  const mainGross = floors.reduce((s, f) => s + f.mainArea, 0);
  const parkingGross = floors.reduce((s, f) => s + f.parkingArea, 0);
  const lobbyGross = floors.reduce((s, f) => s + f.lobbyArea, 0);
  const retailGross = floors.reduce((s, f) => s + f.retailArea, 0);
  const grossAll = mainGross + parkingGross + lobbyGross + retailGross;
  const gfa = mainGross + lobbyGross + retailGross + (p.excludeParking ? 0 : parkingGross);
  const deck = floors.length ? floors[floors.length - 1].z1 : 0;
  const { net, units, req } = program(p, mainGross, lobbyGross, retailGross, deck);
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

export function paramsFor(input: SiteInput, a: SiteAnalysis, regime: Regime, mainCap = Infinity, usableCap = Infinity): Params {
  const pl = a.planes[regime][0];
  let cutDir: XY = pl ? [-pl.n[1], pl.n[0]] : [1, 0];
  if (!pl) {
    // fall back to the longest plot edge
    let best = 0;
    input.plot.forEach((q, i) => {
      const r = input.plot[(i + 1) % input.plot.length];
      const L = Math.hypot(r[0] - q[0], r[1] - q[1]);
      if (L > best) {
        best = L;
        cutDir = [(r[0] - q[0]) / L, (r[1] - q[1]) / L];
      }
    });
  }
  const shops = input.type === 'mixed';
  const nIn: XY = [cutDir[1], -cutDir[0]];
  return {
    type: input.type,
    site: a.area,
    cap: a.gfaCap[regime],
    grossCap: a.grossCap[regime],
    roomCap: a.use.roomCap,
    mainCap,
    usableCap,
    retailShare: shops ? DESIGN.mixed.retailShare : 0,
    retailCap: shops ? Math.min(DESIGN.mixed.retailMax, a.use.retailCap) : 0,
    excludeParking: input.toggles.excludeParkingFromGfa,
    cutDir,
    street: streetNormals(input, [-nIn[0], -nIn[1]]),
  };
}

/** Footprint limited by open-space requirements (iterates because OSR depends on the GFA built). */
export function coverageLimited(p: Params, base: PathsD, build: (fp: PathsD) => Floor[]): { fp: PathsD; floors: Floor[] } {
  let fp = base;
  let floors = build(fp);
  for (let it = 0; it < 6; it++) {
    const t = totalsOf(p, floors);
    const maxCover = p.site - t.openRequired;
    if (area(fp) <= maxCover + 0.5) break;
    fp = insetToArea(base, maxCover - 0.5);
    floors = build(fp);
  }
  return { fp, floors };
}

export const FIRE_ROAD = 6;

/** Ground footprint plus its 6 m fire-road ring, clipped to the plot; `outside` is ring area that falls off the plot (R9). */
export function fireRing(ground: PathsD, plot: PathsD): { covered: number; outside: number } {
  if (!ground.length) return { covered: 0, outside: 0 };
  // 2 cm under 6 m absorbs the arc approximation of the round setback buffer the footprint came from
  const ring = inflatePathsD(ground, FIRE_ROAD - 0.02, JoinType.Round, EndType.Polygon, 2, PREC, 0.05);
  const inside = area(intersectD(ring, plot, FillRule.NonZero, PREC));
  return { covered: inside, outside: Math.max(0, area(ring) - inside) };
}

/** Does the paved fire road eat into the open space that could be planted? (high-rise, unless the toggle counts grass-block as planted) */
const fireRoadPaved = (input: SiteInput, regime: Regime) => regime === 'C' && !input.toggles.fireRoadPlanted;

/** Open space that can be planted on natural ground: all of it, minus the paved fire-road ring where that applies. */
function plantedAvailable(input: SiteInput, regime: Regime, site: number, openSpace: number, ground: PathsD): number {
  if (!fireRoadPaved(input, regime)) return openSpace;
  return site - fireRing(ground, [toPath(input.plot)]).covered;
}

const plantedRequired = (gfa: number) => (ZONE_Y7.osrPct / 100) * gfa * 0.5;

/**
 * High-rise: shrink the footprint until the open space left outside the paved fire-road ring covers the
 * planted half of the OSR. The ring's area falls almost linearly with the inset distance, so a secant
 * search lands in a few buffer operations (this runs once per podium height on every redraw).
 */
export function plantedLimited(
  input: SiteInput,
  p: Params,
  r: { fp: PathsD; floors: Floor[] },
  build: (fp: PathsD) => Floor[],
): { fp: PathsD; floors: Floor[] } {
  if (!fireRoadPaved(input, 'C')) return r;
  const plot = [toPath(input.plot)];
  let { fp, floors } = r;
  for (let it = 0; it < 3 && fp.length; it++) {
    const target = p.site - plantedRequired(totalsOf(p, floors).gfa) - 0.5; // covered area must not exceed this
    const coveredAt = (d: number) => {
      const c = insetPaths(fp, d);
      return { c, covered: c.length ? fireRing(c, plot).covered : 0 };
    };
    let a = { d: 0, ...coveredAt(0) };
    if (a.covered <= target) break;
    const rIn = maxInset(fp);
    let b = { d: Math.min(rIn, 1), ...coveredAt(Math.min(rIn, 1)) };
    const fits = (x: typeof b) => x.c.length > 0 && x.covered <= target;
    let ok = fits(b) ? b : null;
    for (let i = 0; i < 8 && !(ok && target - ok.covered < 2); i++) {
      const slope = (a.covered - b.covered) / (b.d - a.d || 1e-6);
      let d = b.c.length ? b.d + (b.covered - target) / Math.max(slope, 1e-3) : (a.d + b.d) / 2;
      if (ok) d = Math.min(d, ok.d);
      d = Math.max(0, Math.min(rIn, d + (i > 3 ? 0.01 : 0)));
      a = b;
      b = { d, ...coveredAt(d) };
      if (fits(b) && (!ok || b.d < ok.d)) ok = b;
    }
    if (!ok) {
      // secant failed (odd shapes): bisect instead
      let lo = 0;
      let hi = rIn;
      for (let i = 0; i < 14; i++) {
        const m = { d: (lo + hi) / 2, ...coveredAt((lo + hi) / 2) };
        if (!m.c.length) hi = m.d;
        else if (fits(m)) {
          hi = m.d;
          ok = m;
        } else lo = m.d;
      }
    }
    fp = ok?.c ?? [];
    floors = fp.length ? build(fp) : [];
  }
  return { fp, floors };
}

// ------------------------------------------------------------------------------------------- designs

function failed(id: Design['id'], name: string, tagline: string, regime: Regime, reason: string): Design {
  return { id, name, tagline, regime, feasible: false, reason, floors: [], totals: null, checks: [], notes: [] };
}

/** A mid-rise plate a developer would draw: roughly a 20 m deep double-loaded slab, 60–70 m long (m²). */
export const PREFERRED_PLATE = 1400;
/** Smallest compact plate: a core plus a 16 m two-sided parking module and still some units (m²). */
export const MIN_PLATE = 600;
/** A cap-limited stack of ≤ 2 storeys on plates bigger than this reads as a pancake, not a building (m²). */
export const FLAT_PLATE = 3000;

/** A street frontage in the road frame: its front line `u` and its run `v0`–`v1` along the street. */
export type Frontage = { u: number; v0: number; v1: number };

/**
 * Where the governing road meets the plot, in the road frame of `n`: the plot edges on that road that face along
 * `n`. Null without such an edge.
 */
export function roadFront(input: SiteInput, pl: PlaneLine | undefined, n: XY): Frontage | null {
  if (!pl) return null;
  const { plot, edges } = input;
  const t: XY = [-n[1], n[0]];
  let u = Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  edges.forEach((e, i) => {
    if (e.kind !== 'road' || (e.roadKey ?? `edge-${i}`) !== pl.roadKey) return;
    const a = plot[i];
    const b = plot[(i + 1) % plot.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1 || Math.abs(((b[0] - a[0]) * n[0] + (b[1] - a[1]) * n[1]) / L) > 0.1) return; // a side street, not this front
    for (const q of [a, b]) {
      u = Math.min(u, n[0] * q[0] + n[1] * q[1]);
      const v = t[0] * q[0] + t[1] * q[1];
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
  });
  return Number.isFinite(u) ? { u, v0, v1 } : null;
}

/**
 * A compact building plot inside `base`, on the street: a road-aligned rectangle (≈ 1.6 : 1, long side on the
 * street) of `target` m², as close to the governing road's frontage (`front`, from `roadFront`) as it fits wholly
 * inside, i.e. on the setback line and centred on the frontage of an ordinary plot. Concave plots reach out past
 * the frontage line; those far reaches are only used when nothing fits behind it. It prefers the part of the
 * footprint where a full-height stack already clears the 2 : 1 plane (`full`). Where no such rectangle fits (narrow
 * or ragged plots), the overlap of a growing front rectangle with the footprint. Null when there is nothing to
 * gain, or the overlap comes out in pieces (comb plots) or with a hole.
 */
export function compactFootprint(base: PathsD, target: number, n: XY, full?: PathsD, front?: Frontage | null): PathsD | null {
  const region = full && area(full) >= 1.3 * target ? full : base;
  if (!region.length || area(region) < 1.05 * target) return null;
  const b = uvBounds(region, n);
  let fr = front ?? null;
  if (!fr) {
    // no road known: the front strip of the footprint stands in for the frontage
    const strip = intersectD(region, [rectUV(n, b.uMin - 1, b.uMin + 25, b.vMin - 1, b.vMax + 1)], FillRule.NonZero, PREC);
    const fb = strip.length ? uvBounds(strip, n) : b;
    fr = { u: b.uMin, v0: (fb.vMin + fb.vMax) / 2, v1: (fb.vMin + fb.vMax) / 2 };
  }
  const rect = inscribedRect(region, target, n, fr, fr.u) ?? (fr.u > b.uMin ? inscribedRect(region, target, n, fr, -Infinity) : null);
  if (rect) return rect;
  const u0 = Math.min(Math.max(fr.u, b.uMin), b.uMax);
  const vc = (fr.v0 + fr.v1) / 2;
  const D0 = Math.sqrt(target / 1.6);
  const L0 = 1.6 * D0;
  const at = (s: number) =>
    intersectD(region, [rectUV(n, u0 - 1, u0 + s * D0, vc - (s * L0) / 2, vc + (s * L0) / 2)], FillRule.NonZero, PREC);
  let lo = 0.5;
  let hi = 1;
  let best = at(hi);
  while (area(best) < target && hi < 64) best = at((hi *= 2));
  if (area(best) < 0.98 * target) return null;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const r = at(mid);
    if (area(r) >= target) {
      hi = mid;
      best = r;
    } else lo = mid;
  }
  const clean = openPaths(best, 6, 30);
  if (clean.length !== 1 || hasHole(clean)) return null;
  return clean;
}

/**
 * The road-aligned rectangle of `target` m² wholly inside `region` (long side on the street, 1.6 : 1, or squarer /
 * longer where that sits closer) nearest the frontage `front`, scanning back from `uStart`: on an ordinary plot the
 * front-most one, centred on the frontage. Ties keep the preferred aspect. Null if none fits.
 */
function inscribedRect(region: PathsD, target: number, n: XY, front: Frontage, uStart: number): PathsD | null {
  const s = uvScan(region, n);
  if (!s) return null;
  const du = Math.max(0.5, (s.uMax - s.uMin) / 240);
  const dv = (s.vMax - s.vMin) / s.vs.length; // scanline spacing
  const vc = (front.v0 + front.v1) / 2;
  const fLen = front.v1 - front.v0;
  // how far a candidate's street face is from the frontage: set back from its line, plus the length of the face
  // that misses it (beyond what a frontage shorter than the face makes unavoidable), plus any distance along it
  const gap = (uA: number, c: number, L: number) => {
    const overlap = Math.max(0, Math.min(c + L / 2, front.v1) - Math.max(c - L / 2, front.v0));
    const apart = Math.max(0, front.v0 - (c + L / 2), c - L / 2 - front.v1);
    return Math.max(0, uA - front.u) + Math.max(0, Math.min(L, fLen) - overlap) + apart;
  };
  let best: { r: PathsD; gap: number } | null = null;
  for (const aspect of [1.6, 1.25, 2.2, 1, 3]) {
    const D = Math.sqrt(target / aspect);
    const L = aspect * D;
    if (D > s.uMax - s.uMin || L > s.vMax - s.vMin) continue;
    for (let uA = Math.max(s.uMin, uStart); uA + D <= s.uMax + 1e-6; uA += du) {
      if (best && uA - front.u >= best.gap - 1e-6) break; // everything further back is further from the street
      // sampled runs first (cheap); exact run ends only where a long enough run may exist
      if (!bandRuns(s, uA, uA + D).some(([v0, v1]) => v1 - v0 >= L - 2 * dv)) continue;
      let at: number | null = null;
      for (const [v0, v1] of bandRuns(s, uA, uA + D, true)) {
        if (v1 - v0 < L) continue;
        const c = Math.max(v0 + L / 2, Math.min(v1 - L / 2, vc));
        if (at === null || Math.abs(c - vc) < Math.abs(at - vc)) at = c;
      }
      if (at === null) continue;
      const g = gap(uA, at, L);
      if (best && g >= best.gap - 1e-6) continue;
      // the scanlines sample the outline; clip off anything that pokes past it between them
      const r = openPaths(intersectD(region, [rectUV(n, uA, uA + D, at - L / 2, at + L / 2)], FillRule.NonZero, PREC), 6, 30);
      if (r.length === 1 && !hasHole(r) && area(r) >= 0.97 * target) best = { r, gap: g };
    }
  }
  return best?.r ?? null;
}

export function midRiseDesign(input: SiteInput, a: SiteAnalysis, env: Envelope, variant: 'midrise' | 'eialight' = 'midrise'): Design {
  const isEia = variant === 'eialight';
  const roomsWord = input.type === 'hotel' || input.type === 'dorm' ? 'rooms' : 'units';
  const name = isEia ? 'EIA-light block' : 'Mid-rise block';
  const tagline = isEia
    ? `Under ${EIA.units} ${roomsWord} and ${fmt(EIA.usableArea)} m² usable — avoids a 6–12 month EIA`
    : 'Stepped block below 23 m, fills envelope B';
  if (!env.available) return failed(variant, name, tagline, 'B', env.reason);
  const F = FLOOR[input.type];
  let mainCap = Infinity;
  let usableCap = Infinity;
  const um = unitModel(input.type);
  if (isEia && um) {
    mainCap = ((EIA.units - 1) * um.unit) / um.netToGross - 1;
    usableCap = EIA.usableArea - 1;
  }
  const p = paramsFor(input, a, 'B', mainCap, usableCap);
  const planes21 = env.planes.filter((pl) => pl.kind === 'plane');
  let base = ringsToPaths(env.footprint);
  const n = frontNormal(p);
  /**
   * Candidate plates bottom-up: ground, then typical floors; roof deck < 23 m; each under the 2:1 plane
   * incl. parapet. With `courtFrom`, floors from that index up wrap a U-shaped court (null if it won't fit).
   */
  const courts = new Map<PathsD, ReturnType<typeof courtyardFootprint>>();
  const courtFor = (fp: PathsD) => {
    if (!courts.has(fp)) courts.set(fp, courtyardFootprint(fp, n));
    return courts.get(fp)!;
  };
  const platesFor = (fp: PathsD, courtFrom = 0): Plate[] | null => {
    const court = courtFrom > 0 ? courtFor(fp) : null;
    if (courtFrom > 0 && !court) return null;
    const out: Plate[] = [];
    let z = 0;
    for (let i = 0; i < 40; i++) {
      const h = i === 0 ? F.ground : F.typical;
      const z1 = z + h;
      if (z1 > DECK_MAX + 1e-9) break;
      const notched = court && i >= courtFrom;
      const rings = clipAbove(notched ? court.rings : fp, planes21, z1 + PARAPET);
      if (area(rings) < 30) break;
      if (notched && hasHole(rings)) return null;
      out.push({ rings, z0: z, z1, part: 'block' });
      z = z1;
    }
    return out;
  };
  const solve = (courtFrom: number, from = base) => {
    let valid = true;
    const r = coverageLimited(p, from, (fp) => {
      const plates = platesFor(fp, courtFrom);
      if (!plates) {
        valid = false;
        return [];
      }
      return solveStack(p, plates).floors;
    });
    return valid && r.floors.length ? r : null;
  };
  let solid = solve(0);
  if (!solid) return failed(variant, name, tagline, 'B', 'No floor fits under the envelope');
  // Large plots: the capped programme (mid-rise < 10,000 m², EIA-light < 4,000 m² usable) would spread over one or
  // two storeys of a huge plate: a single-storey pancake, or a full-depth strip cut along the road. Re-plan it as a
  // compact block on the street side, as many storeys as the programme needs (up to the 23 m line).
  let compact: { floors: number; open: number } | null = null;
  const solidFloors = solid.floors.length;
  const plateMax = Math.max(...solid.floors.map((f) => f.area));
  const g0 = plateShape(ringsToPaths(solid.floors[0].rings), n);
  const flat =
    (solid.floors.length === 1 && plateMax > 1.5 * PREFERRED_PLATE) || (solid.floors.length === 2 && plateMax > FLAT_PLATE);
  // a capped programme cut out of a deep plot along the road: a full-depth strip a few metres wide
  const sliver = Math.min(g0.du, g0.dv) < 12 && g0.area < 0.9 * area(base);
  if (flat || sliver) {
    const t0 = totalsOf(p, solid.floors);
    const programme = (x: Totals) => x.mainGross + x.retailGross;
    const nMax = floorsUnder23(F);
    const nF = Math.max(1, Math.min(nMax, Math.round(t0.grossAll / PREFERRED_PLATE)));
    const full = clipAbove(base, planes21, F.ground + (nMax - 1) * F.typical + PARAPET);
    const front = roadFront(input, a.planes.B[0], n);
    for (const grow of [1, 1.3, 1.7]) {
      const fp = compactFootprint(base, Math.max(MIN_PLATE, (t0.grossAll / nF) * grow), n, full, front);
      if (!fp) break;
      const alt = solve(0, fp);
      if (!alt) continue;
      const ta = totalsOf(p, alt.floors);
      // the same programme (units / rooms / offices and shops); a smaller lobby on a compact plate is fine
      if (ta.mainGross <= 0 || programme(ta) < 0.98 * programme(t0)) continue;
      base = fp;
      solid = alt;
      compact = { floors: alt.floors.length, open: p.site - Math.max(...alt.floors.filter((f) => f.level === 1).map((f) => f.area)) };
      break;
    }
  }
  const t = totalsOf(p, solid.floors);
  if (t.mainGross <= 0)
    return {
      ...failed(variant, name, tagline, 'B', 'Parking demand fills every floor; no room for the main use'),
      floors: solid.floors,
      totals: t,
    };
  /**
   * What the ground floor holds and where the parking goes. Parking fills by area from the ground up, so a floor of
   * flats can carry the last bays; count them all as Totals does and name every floor that holds some.
   */
  const groundNote = (floors: Floor[]) => {
    const shops = floors[0].retailArea > 0.5 ? ` + ${fmt(floors[0].retailArea)} m² of street-front shops` : '';
    const bays = spacesIn(floors.reduce((s, f) => s + f.parkingArea, 0));
    if (bays <= 0) return `Ground floor: lobby${shops}; no parking required, so no parking floors and no basement.`;
    const span = (lv: number[]) =>
      lv.length === 1
        ? `floor ${lv[0]}`
        : lv.every((l, i) => i === 0 || l === lv[i - 1] + 1)
          ? `floors ${lv[0]}–${lv[lv.length - 1]}`
          : `floors ${lv.join(', ')}`;
    const where = span(floors.filter((f) => f.parkingArea > 0.5).map((f) => f.level));
    const full = floors.filter((f) => f.use === 'parking').map((f) => f.level);
    const fullNote = full.length ? ` (${span(full)} all parking)` : '';
    return `Ground floor: lobby${shops}${floors[0].parkingArea > 0.5 ? ' + parking' : ''}. ${fmt(bays)} parking bay${bays === 1 ? '' : 's'} on ${where}${fullNote}; no basement, so the planted open space stays on natural ground.`;
  };
  const planeNote = `Upper floors step back where the 2 : 1 plane cuts in (parapet ${PARAPET} m included).`;
  const compactNote = (floors: Floor[]) =>
    compact
      ? [
          `Large site: the ${isEia ? 'EIA-light' : 'mid-rise'} programme is capped (${isEia ? `< ${EIA.units} ${roomsWord}, < ${fmt(EIA.usableArea)} m² usable` : '< 23 m and < 10,000 m²'}), so it stands as a compact ${floors.length}-storey block on the street side instead of ${sliver && !flat ? 'a thin full-depth strip' : `a ${fmt(plateMax)} m² ${solidFloors === 1 ? 'single-storey' : 'two-storey'} slab`}; ${fmtArea(compact.open)} of the plot stays open.`,
        ]
      : [];
  const make = (floors: Floor[], tag: string, notes: string[]) =>
    finish(
      { id: variant, name, tagline: tag, regime: 'B', feasible: true, floors, totals: totalsOf(p, floors), checks: [], notes },
      input,
      a,
      env,
      p,
    );

  if (isEia) {
    const terraced = eiaTerraces(solid.floors, n);
    const floors = terraced?.floors ?? solid.floors;
    const notes = [
      'Sized to stay under both EIA triggers; a developer trading size for a faster permit.',
      ...compactNote(floors),
      groundNote(floors),
      planeNote,
    ];
    if (terraced)
      notes.push(
        `The top ${terraced.count === 1 ? 'floor steps' : `${terraced.count} floors step`} back ${terraced.count === 1 ? `${TERRACE} m` : `${TERRACE} m and ${2 * TERRACE} m`} from the street face, giving ${fmt(terraced.deck)} m² of open terrace decks.`,
      );
    return make(floors, terraced ? `${tagline}; terraced top floors` : tagline, notes);
  }

  const solidDesign = make(solid.floors, tagline, [...compactNote(solid.floors), groundNote(solid.floors), planeNote]);
  // Courtyard variant: floors above the parking keep a U-shaped daylight court open to the road.
  const courtFrom = Math.max(1, solid.floors.filter((f) => f.parkingArea > 0.5).length);
  const cr = courtFrom < solid.floors.length ? solve(courtFrom) : null;
  if (!cr) return solidDesign;
  const court = courtFor(cr.fp)!;
  const courtFloors = cr.floors.filter((f) => f.level > courtFrom);
  const parksInCourt = courtFloors.some((f) => f.parkingArea > 0.5);
  if (!courtFloors.length || parksInCourt) return solidDesign;
  const levels =
    courtFrom + 1 === cr.floors.length ? `Floor ${cr.floors.length} wraps` : `Floors ${courtFrom + 1}–${cr.floors.length} wrap`;
  const who = input.type === 'office' ? 'every desk is near a window' : `every ${roomsWord === 'rooms' ? 'room' : 'unit'} faces daylight`;
  const deck = courtFrom === 1 ? 'the ground floor' : `the ${courtFrom}-storey base that holds the parking`;
  const courtDesign = make(cr.floors, 'U-shaped courtyard block below 23 m, ~15 m deep daylit wings', [
    ...compactNote(cr.floors),
    `${levels} a U-shaped courtyard open to the street: wings ≈ ${court.wing} m deep so ${who}, around a ${fmt(court.court)} m² court on the roof of ${deck}.`,
    groundNote(cr.floors),
    planeNote,
  ]);
  // keep the court only if it passes every check and costs at most 20% of the solid block's GFA
  return courtDesign.feasible && courtDesign.totals!.gfa >= 0.8 * solidDesign.totals!.gfa ? courtDesign : solidDesign;
}

const TERRACE = 3; // m, EIA-light step-back per terrace
/** EIA-light: step the top 1–2 main floors back from the street (3 m, then 6 m) to make open terrace decks. */
function eiaTerraces(floors: Floor[], n: XY): { floors: Floor[]; count: number; deck: number } | null {
  const main = floors.filter((f) => f.level > 1 && f.use === 'main');
  if (main.length < 3) return null;
  const count = main.length >= 4 ? 2 : 1;
  const top = floors.length - 1;
  if (floors[top].use !== 'main') return null;
  const out = floors.slice();
  let deck = 0;
  for (let j = 0; j < count; j++) {
    const f = floors[top - j];
    if (f.use !== 'main') return null;
    const cut = stepBack(ringsToPaths(f.rings), n, TERRACE * (count - j), undefined, 0.6);
    if (!cut) return null;
    out[top - j] = reshapeFloor(f, cut);
    deck += f.area - out[top - j].area;
  }
  return { floors: out, count, deck };
}

// ------------------------------------------------------------------------------------------- tower layout

/** Realistic Bangkok high-rise scale: no tower above 45 floors (≈ 150 m); a bigger programme becomes a cluster. */
export const MAX_TOWER_FLOORS = 45;
/** One tower that would need more floors than this splits into 2–4 towers when the podium has room for them. */
export const TOWER_COMFORT_FLOORS = 34;
/** Clear daylight separation between sibling towers (m), along the road and between rows. */
export const TOWER_GAP = 16;
export const TOWER_GAP_MAX = 28; // siblings in one row stand at most this far apart, so a cluster reads as one composition
export const MAX_TOWERS = 4;
/** A phase-1 masterplan parcel on a very large plot carries up to this many towers (two rows of three). */
export const MAX_TOWERS_PHASE = 6;
export const TOWER_LEN = { max: 54, min: 30 } as const;
export const CLUSTER_MIN_FLOORS = 8;
/** Floors each sibling steps down from the tallest tower (index 0), by tower count: composed, not copy-pasted. */
export const STAGGER: Record<number, readonly number[]> = {
  1: [0],
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 2, 4, 3],
  5: [0, 2, 4, 3, 5],
  6: [0, 2, 4, 3, 5, 6],
};
/**
 * Largest podium one phase carries (m²). A high-rise footprint beyond ~1.2× this (plots of roughly 3 ha and up) is
 * built as phase 1 of a masterplan: a compact parcel on the street front, sized to the programme, the rest left open.
 */
export const PHASE_PODIUM = 20000;
/** Podium area per m² of the GFA cap when sizing a phase-1 parcel (≈ parking at 1 per 120 m² over three floors). */
export const PHASE_PODIUM_SHARE = 0.08;
/** A tower plate smaller than this, or longer than this aspect ratio, is a sliver rather than a tower. */
export const PLATE = { minArea: 180, maxAspect: 4.5 } as const;
/** Plots above this area get a 3-storey podium under a tower cluster rather than a 2-storey slab. */
export const LARGE_PLOT = 6000;

/** Plate area and its extents in the road frame (u into the plot, v along the road). */
export function plateShape(ps: PathsD, n: XY) {
  const b = uvBounds(ps, n);
  return { area: area(ps), du: b.uMax - b.uMin, dv: b.vMax - b.vMin };
}

export function healthyPlate(ps: PathsD, n: XY): boolean {
  const s = plateShape(ps, n);
  return s.area >= PLATE.minArea && Math.max(s.du, s.dv) <= PLATE.maxAspect * Math.max(Math.min(s.du, s.dv), 1e-6);
}

/**
 * A polygon set as scanlines across the road frame: the u crossings (into the plot) at evenly spaced v
 * (along the road). The tower layout tests hundreds of band positions on it without any clipping.
 */
interface UVScan {
  polys: XY[][]; // rings in (u, v)
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  vs: number[]; // scanline positions
  xs: number[][]; // sorted u crossings per scanline; inside between pairs
}

function crossings(polys: XY[][], v: number): number[] {
  const out: number[] = [];
  for (const r of polys)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[j];
      const b = r[i];
      if (a[1] <= v !== b[1] <= v) out.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
  return out.sort((p, q) => p - q);
}

function uvScan(ps: PathsD, n: XY): UVScan | null {
  const polys = ps.filter((q) => q.length >= 3).map((q) => q.map((pt): XY => [n[0] * pt.x + n[1] * pt.y, -n[1] * pt.x + n[0] * pt.y]));
  if (!polys.length) return null;
  let uMin = Infinity,
    uMax = -Infinity,
    vMin = Infinity,
    vMax = -Infinity;
  for (const r of polys)
    for (const [u, v] of r) {
      uMin = Math.min(uMin, u);
      uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    }
  if (!(uMax - uMin > 1 && vMax - vMin > 1)) return null;
  const M = Math.min(320, Math.max(8, Math.ceil(vMax - vMin)));
  const dv = (vMax - vMin) / M;
  const vs = Array.from({ length: M }, (_, j) => vMin + (j + 0.5) * dv);
  return { polys, uMin, uMax, vMin, vMax, vs, xs: vs.map((v) => crossings(polys, v)) };
}

/** Does this scanline cover u ∈ [uA, uB] in one piece? */
function spans(xs: number[], uA: number, uB: number): boolean {
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i] <= uA + 0.02 && xs[i + 1] >= uB - 0.02) return true;
  return false;
}

type Run = [number, number];

/** v intervals where the band u ∈ [uA, uB] lies wholly inside (full tower depth); `exact` bisects their ends. */
function bandRuns(s: UVScan, uA: number, uB: number, exact = false): Run[] {
  const edge = (inside: number, outside: number) => {
    for (let i = 0; i < 10; i++) {
      const m = (inside + outside) / 2;
      if (spans(crossings(s.polys, m), uA, uB)) inside = m;
      else outside = m;
    }
    return inside;
  };
  const runs: Run[] = [];
  let start = -1;
  for (let j = 0; j <= s.vs.length; j++) {
    const ok = j < s.vs.length && spans(s.xs[j], uA, uB);
    if (ok && start < 0) start = j;
    if (ok || start < 0) continue;
    const lo = exact ? edge(s.vs[start], start > 0 ? s.vs[start - 1] : s.vMin) : s.vs[start];
    const hi = exact ? edge(s.vs[j - 1], j < s.vs.length ? s.vs[j] : s.vMax) : s.vs[j - 1];
    runs.push([lo, hi]);
    start = -1;
  }
  return runs;
}

/** Up to `want` tower lengths in a row's runs: 30–54 m each, ≥ TOWER_GAP apart, the most total length. */
function rowSlots(runs: Run[], want: number): Run[] {
  const W = runs.map(([a, b]) => b - a);
  const cnt = runs.map(() => 0);
  const total = (w: number, c: number) => (c ? Math.min(c * TOWER_LEN.max, w - (c - 1) * TOWER_GAP) : 0);
  for (let k = 0; k < want; k++) {
    let best = -1;
    let gain = 0;
    W.forEach((w, i) => {
      const c = cnt[i] + 1;
      if ((w - (c - 1) * TOWER_GAP) / c < TOWER_LEN.min) return;
      const g = total(w, c) - total(w, c - 1);
      if (g > gain + 1e-9) {
        gain = g;
        best = i;
      }
    });
    if (best < 0) break;
    cnt[best]++;
  }
  const out: Run[] = [];
  runs.forEach(([a], i) => {
    const c = cnt[i];
    if (!c) return;
    const L = Math.min(TOWER_LEN.max, (W[i] - (c - 1) * TOWER_GAP) / c);
    const gap = c > 1 ? Math.min(TOWER_GAP_MAX, (W[i] - c * L) / (c - 1)) : 0;
    const v0 = a + (W[i] - c * L - (c - 1) * gap) / 2; // the group is centred in its run
    for (let k = 0; k < c; k++) out.push([v0 + k * (L + gap), v0 + k * (L + gap) + L]);
  });
  return out;
}

export interface Slot {
  rect: PathD;
  uA: number;
  uB: number;
  v0: number;
  v1: number;
  row: number;
}

/**
 * Tower slots inside `P` (the plate left under the 2 : 1 plane at the towers' reference height): rows
 * parallel to the governing road from the back of the plot, each slot `depth` deep and 30–54 m long,
 * siblings ≥ TOWER_GAP apart both along the road and between rows. The back row sits as far back as it can
 * while keeping ≥ 92% of the best layout's plate length, so a plot that tapers to a point at the back pulls
 * its towers forward onto full rectangles instead of jamming one into the corner. Tallest (primary) first.
 */
export function towerSlotter(P: PathsD, n: XY, depth: number): (want: number) => Slot[] {
  const s = uvScan(P, n);
  if (!s) return () => [];
  const pitch = depth + TOWER_GAP;
  const cache = new Map<number, Run[]>();
  const runsAt = (uB: number) => {
    const key = Math.round(uB * 100);
    let r = cache.get(key);
    if (!r) cache.set(key, (r = bandRuns(s, uB - depth, uB)));
    return r;
  };
  /** Slots in rows from `u1` forward, `split[r]` of them in row r (fewer where a row has no room). */
  const rows = (u1: number, split: number[], exact: boolean) => {
    const out: Omit<Slot, 'rect'>[] = [];
    split.forEach((m, r) => {
      const uB = u1 - r * pitch;
      const uA = uB - depth;
      if (uA < s.uMin - 1e-6) return;
      for (const [v0, v1] of rowSlots(exact ? bandRuns(s, uA, uB, true) : runsAt(uB), m)) out.push({ uA, uB, v0, v1, row: r });
    });
    return out;
  };
  const du = Math.max(1, (s.uMax - s.uMin) / 160);
  return (want) => {
    // every way to spread `want` towers over consecutive rows: 2 = [2] or [1, 1]; 3 = [3], [2, 1], [1, 2], [1, 1, 1] …
    const splits: number[][] = [];
    const compose = (left: number, acc: number[]) => {
      if (!left) splits.push(acc);
      for (let m = 1; m <= left; m++) compose(left - m, [...acc, m]);
    };
    compose(want, []);
    const cands: { u1: number; split: number[]; count: number; len: number }[] = [];
    for (let u1 = s.uMax; u1 - depth >= s.uMin - 1e-6; u1 -= du)
      for (const split of splits) {
        const sl = rows(u1, split, false);
        cands.push({ u1, split, count: sl.length, len: sl.reduce((t, x) => t + x.v1 - x.v0, 0) });
      }
    const most = Math.max(0, ...cands.map((c) => c.count));
    if (!most) return [];
    const pool = cands.filter((c) => c.count === most);
    const top = Math.max(...pool.map((c) => c.len));
    const u1 = pool.find((c) => c.len >= 0.92 * top)!.u1;
    // at that depth: the longest plates, then the fewest rows (side by side reads better than one behind another)
    const pick = pool
      .filter((c) => c.u1 === u1)
      .reduce((b, c) => (c.len > b.len + 1e-6 || (c.len > b.len - 1e-6 && c.split.length < b.split.length) ? c : b));
    const sl = rows(pick.u1, pick.split, true);
    if (!sl.length) return [];
    // primary: the back-row slot nearest the middle of its row; then its row-mates, then the rows in front
    const mid = (x: { v0: number; v1: number }) => (x.v0 + x.v1) / 2;
    const r0 = Math.min(...sl.map((x) => x.row));
    const first = sl.filter((x) => x.row === r0);
    const centre = (Math.min(...first.map((x) => x.v0)) + Math.max(...first.map((x) => x.v1))) / 2;
    const prim = first.reduce((b, x) => (Math.abs(mid(x) - centre) < Math.abs(mid(b) - centre) - 1e-6 ? x : b));
    const rest = sl.filter((x) => x !== prim).sort((p, q) => p.row - q.row || Math.abs(mid(p) - mid(prim)) - Math.abs(mid(q) - mid(prim)));
    return [prim, ...rest].map((x) => ({ ...x, rect: rectUV(n, x.uA, x.uB, x.v0, x.v1) }));
  };
}

/** Which of the tower regions a floor ring belongs to (-1: none). */
export function ownerOf(ring: XY[], regions: PathsD[]): number {
  const pt = interiorPoint(ring);
  return regions.findIndex((g) => g.some((path) => pointInRing(pt, fromPath(path))));
}

/** Floors per tower, tallest first (towers share levels, each ring belongs to one tower's region). */
export function floorsPerTower(floors: Floor[], regions: PathsD[]): number[] {
  const count = regions.map(() => 0);
  for (const f of floors) {
    if (f.part !== 'tower') continue;
    const here = new Set(f.rings.map((r) => ownerOf(r, regions)));
    for (const o of here) if (o >= 0) count[o]++;
  }
  return count;
}

/** What a tower layout put on the podium. */
interface TowerScheme {
  /** One region per tower (tallest first) holding every plate of that tower: tells towers apart on shared levels. */
  regions: PathsD[];
  /** Tower plates per level above the podium (one ring per tower present at that level). */
  levels: PathsD[];
}

export function towerDesign(input: SiteInput, a: SiteAnalysis, env: Envelope): Design {
  const name = 'Tower on podium';
  const tagline = 'Parking podium + slender tower, envelope C';
  if (!env.available) return failed('tower', name, tagline, 'C', `High-rise not allowed: ${env.reason}`);
  const plane0 = a.planes.C[0];
  if (!plane0) return failed('tower', name, tagline, 'C', 'No public road to orient the tower');
  const F = FLOOR[input.type];
  const p = paramsFor(input, a, 'C');
  const planes21: Plane[] = env.planes;
  let base = ringsToPaths(env.footprint);
  // plate depth by use: offices deeper, hotel keys and dormitory studios on shallower double-loaded plates
  const depth = input.type === 'office' ? 28 : input.type === 'hotel' ? 22 : input.type === 'dorm' ? 20 : 24;
  const maxLen = TOWER_LEN.max;
  const n = plane0.n;
  const t: XY = [-n[1], n[0]];
  // Very large plots: one podium spread over the whole high-rise footprint is a pancake, and no tower count fills it.
  // Build phase 1 on a compact parcel along the street, sized to the programme; the rest stays open for later phases.
  const fullFootprint = area(base);
  let phase: { parcel: number } | null = null;
  if (fullFootprint > 1.2 * PHASE_PODIUM) {
    const target = Math.max(3000, Math.min(PHASE_PODIUM, PHASE_PODIUM_SHARE * p.cap));
    // on the part of the footprint where the podium and ~10 tower floors clear the 2 : 1 plane, laid out from the street
    const clear = clipAbove(base, planes21, F.ground + 3 * FLOOR.parking + 10 * F.typical + PARAPET);
    const parcel = compactFootprint(base, target, n, clear, roadFront(input, plane0, n));
    if (parcel) {
      base = parcel;
      phase = { parcel: area(parcel) };
    }
  } else if (2 * fullFootprint > 0.5 * p.cap) {
    // A capped programme (e.g. condo/office ≤ 10,000 m² on a large plot): a 2-storey podium over the whole
    // footprint would consume the cap before a tower can rise. Shrink the podium to a compact street-front
    // parcel (~20% of the cap, ≥ 1,200 m²) so the tower rises cleanly above it and the rest stays open.
    const target = Math.max(1200, 0.2 * p.cap);
    if (target < 0.8 * fullFootprint) {
      const clear = clipAbove(base, planes21, F.ground + 2 * FLOOR.parking + 8 * F.typical + PARAPET);
      const parcel = compactFootprint(base, target, n, clear, roadFront(input, plane0, n));
      if (parcel) {
        base = parcel;
        phase = { parcel: area(parcel) };
      }
    }
  }
  const maxTowers = phase ? MAX_TOWERS_PHASE : MAX_TOWERS;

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

  /** One tower: the floor count that maximises area under the cap, the plate sized at its own top. */
  const oneTower = (plateAt: (k: number) => PathsD, podiumArea: number) => {
    let best = { k: 0, plate: [] as PathsD, gfa: 0 };
    for (let k = 1; k <= MAX_TOWER_FLOORS; k++) {
      const plate = plateAt(k);
      const A = area(plate);
      if (A < 150) break;
      const g = podiumArea + k * A;
      if (g > best.gfa) best = { k, plate, gfa: g };
      if (g >= p.cap + A) break;
    }
    return best;
  };

  /**
   * A cluster: the tallest tower K floors, siblings stepping down (STAGGER), each plate sized at its own top.
   * Floors are allocated bottom-up and stop at the cap, so the cap has to fall on the tallest tower's own top
   * floors: K is the first height that reaches it, and siblings give up surplus floors from the top.
   */
  const cluster = (fp: PathsD, slots: Slot[], deck: (k: number) => number, podiumArea: number) => {
    const Qs = slots.map((sl) => intersectD(fp, [sl.rect], FillRule.NonZero, PREC));
    const off = STAGGER[slots.length];
    let best: { K: number; ks: number[]; plates: PathsD[]; gfa: number } | null = null;
    for (let K = 1; K <= MAX_TOWER_FLOORS; K++) {
      const ks = off.map((o) => Math.max(0, K - o));
      const plates = Qs.map((Q, i) => (ks[i] ? clipAbove(Q, planes21, deck(ks[i]) + PARAPET) : []));
      if (plates.some((pl, i) => ks[i] > 0 && !healthyPlate(pl, n))) break;
      const g = podiumArea + plates.reduce((s, pl, i) => s + ks[i] * area(pl), 0);
      if (!best || g > best.gfa) best = { K, ks, plates, gfa: g };
      if (g >= p.cap) break;
    }
    if (!best) return null;
    const A = best.plates.map(area);
    for (let changed = true; changed && best.gfa - A[0] >= p.cap; ) {
      changed = false;
      for (let i = best.ks.length - 1; i > 0; i--)
        if (best.ks[i] > CLUSTER_MIN_FLOORS && best.gfa - A[i] >= p.cap) {
          best.ks[i]--;
          best.gfa -= A[i];
          changed = true;
        }
    }
    return Math.min(...best.ks) >= CLUSTER_MIN_FLOORS ? best : null;
  };

  /**
   * Towers on a podium footprint `fp` whose roof is at `z`. One tower at the back of the plot (the original
   * massing) whenever it absorbs the GFA cap within TOWER_COMFORT_FLOORS; otherwise 2–4 towers, the fewest
   * that get there, each ≤ MAX_TOWER_FLOORS.
   */
  const scheme = (fp: PathsD, z: number, podiumArea: number): TowerScheme => {
    const deck = (k: number) => z + k * F.typical;
    let one = oneTower((k) => towerPlate(fp, deck(k)), podiumArea);
    const s = plateShape(one.plate, n);
    const w = uvBounds(clipAbove(fp, planes21, deck(one.k) + PARAPET), n);
    if (one.k && (s.area < 0.85 * s.du * s.dv || s.dv < 0.8 * Math.min(maxLen, w.vMax - w.vMin))) {
      // The back strip tapers into a corner, or is much narrower than the plot: a full rectangle further
      // forward, laid out at the height a full-size plate would need (and a few taller ones, where the plane
      // pushes it back), when it holds the floor area in about as many floors.
      const full = Math.ceil(Math.max(1, p.cap - podiumArea) / (depth * maxLen));
      const refs = [...new Set([full, Math.round(1.5 * full), 2 * full, TOWER_COMFORT_FLOORS])].filter((k) => k < one.k);
      for (const k of refs) {
        const slot = towerSlotter(clipAbove(fp, planes21, deck(k) + PARAPET), n, depth)(1)[0];
        if (!slot) continue;
        const Q = intersectD(fp, [slot.rect], FillRule.NonZero, PREC);
        const alt = oneTower((j) => clipAbove(Q, planes21, deck(j) + PARAPET), podiumArea);
        const gain = Math.min(alt.gfa, p.cap) - Math.min(one.gfa, p.cap);
        if (alt.k && alt.k <= one.k + 3 && (gain > 1 || (gain >= -0.03 * Math.min(one.gfa, p.cap) && alt.k < one.k))) one = alt;
      }
    }
    const solo: TowerScheme = { regions: [one.plate], levels: Array.from({ length: one.k }, () => one.plate) };
    // one tower is enough, or a room cap rather than the FAR limits the programme
    if (!one.k || (one.gfa >= p.cap - 1 && one.k <= TOWER_COMFORT_FLOORS) || Number.isFinite(mainLimit(p))) return solo;
    // 2–4 towers, laid out under the plane at the height of a comfortable tower
    const slotsFor = towerSlotter(clipAbove(fp, planes21, deck(TOWER_COMFORT_FLOORS) + PARAPET), n, depth);
    let best = solo;
    let bestGfa = one.gfa;
    for (let N = 2; N <= maxTowers; N++) {
      const slots = slotsFor(N);
      if (slots.length < N) break;
      const c = cluster(fp, slots, deck, podiumArea);
      if (!c) continue;
      const sch: TowerScheme = {
        regions: slots.map((sl) => [sl.rect]),
        levels: Array.from({ length: c.K }, (_, j) => c.plates.flatMap((pl, i) => (c.ks[i] > j ? pl : []))),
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
  const build = (fp: PathsD, pk: number): Plate[] => {
    const plates: Plate[] = [];
    let z = 0;
    for (let i = 0; i <= pk; i++) {
      const h = i === 0 ? F.ground : FLOOR.parking;
      const rings = clipAbove(fp, planes21, z + h + PARAPET);
      if (area(rings) < 30) break;
      plates.push({ rings, z0: z, z1: z + h, part: 'podium' });
      z += h;
    }
    const sch = scheme(
      fp,
      z,
      plates.reduce((s, pl) => s + area(pl.rings), 0),
    );
    lastScheme = sch;
    sch.levels.forEach((rings, k) => plates.push({ rings, z0: z + k * F.typical, z1: z + (k + 1) * F.typical, part: 'tower' }));
    return plates;
  };

  type Candidate = { floors: Floor[]; ok: boolean; pk: number; shortfall: number; scheme: TowerScheme | null };
  const solve = (pk: number): Candidate => {
    let ok = false;
    let shortfall = 0;
    lastScheme = null;
    const stack = (fp: PathsD) => {
      const s = solveStack(p, build(fp, pk));
      ok = s.ok;
      shortfall = s.shortfall;
      return s.floors;
    };
    const r = plantedLimited(input, p, coverageLimited(p, base, stack), stack);
    return { floors: r.floors, ok, pk, shortfall, scheme: lastScheme as TowerScheme | null };
  };
  let chosen: Candidate | null = null;
  for (let pk = 1; pk <= 8; pk++) {
    const cand = solve(pk);
    if (!chosen || (cand.ok && !chosen.ok) || (!cand.ok && !chosen.ok && cand.shortfall < chosen.shortfall)) chosen = cand;
    if (!cand.ok) continue;
    // a large plot carrying a tower cluster: a 3-storey podium reads as a base rather than a thin slab
    if (pk === 1 && p.site > LARGE_PLOT && (cand.scheme?.regions.length ?? 0) > 1) {
      const taller = solve(2);
      if (taller.ok && taller.floors.some((f) => f.part === 'tower')) chosen = taller;
    }
    break;
  }
  if (!chosen || !chosen.floors.some((f) => f.part === 'tower')) {
    const tc = chosen && chosen.floors.length ? totalsOf(p, chosen.floors) : null;
    const capHit = !!tc && tc.gfa >= p.cap - 50;
    // tower plates were laid out but the room cap ran out in the podium (its top floor < 40% full is dropped)
    const roomHit = !!tc && (chosen?.scheme?.levels.length ?? 0) > 0 && Number.isFinite(mainLimit(p));
    return failed(
      'tower',
      name,
      tagline,
      'C',
      capHit
        ? `The GFA cap (${fmt(p.cap)} m²) is already reached in the podium, so a tower adds nothing here`
        : roomHit
          ? `The ${fmt(p.roomCap)}-${p.type === 'hotel' ? 'room' : 'unit'} cap is already reached in the podium, so a tower adds nothing here`
          : 'The 6 m insets and the 2 : 1 plane leave no room for a tower floor plate',
    );
  }
  const regions = chosen.scheme?.regions ?? [];
  const crown = towerCrown(chosen.floors, n, regions);
  const floors = crown?.floors ?? chosen.floors;
  const tt = totalsOf(p, floors);
  const towerFloors = floors.filter((f) => f.part === 'tower');
  const perTower = regions.length > 1 ? floorsPerTower(floors, regions).filter((c) => c > 0) : [towerFloors.length];
  const N = perTower.length;
  const lowNote =
    tt.deck < HIGH_RISE_H && tt.grossAll < EXTRA_LARGE_GFA
      ? [
          'This scheme stays below 23 m and 10,000 m² because a cap binds first, so it pays the 6 m setbacks without needing them; the mid-rise block is the better fit here.',
        ]
      : [];
  const mainWord = input.type === 'office' ? 'offices' : input.type === 'hotel' || input.type === 'dorm' ? 'rooms' : 'units';
  const podiumUse = `parking first, the rest ${mainWord}`;
  const shopsNote = tt.retailGross > 0.5 ? ` + ${fmt(tt.retailGross)} m² of street-front shops` : '';
  const podiumNote = `Podium: ground lobby${shopsNote} + ${chosen.pk} floor${chosen.pk === 1 ? '' : 's'} (${podiumUse})`;
  const towerArea = towerFloors.reduce((s, f) => s + f.area, 0);
  const tallest = MAX_TOWER_FLOORS * F.typical;
  const notes = [...lowNote];
  if (phase) {
    const left = p.cap - tt.gfa;
    notes.push(
      `Large site (${fmtArea(p.site)}): phase 1 of a multi-phase masterplan. One podium over the whole ${fmt(fullFootprint)} m² high-rise footprint would be a pancake no tower count could fill, so this phase stands on a ${fmt(phase.parcel)} m² parcel along the street and ${fmtArea(p.site - tt.footprint)} stays open${left > 50 ? `; ${fmt(left)} m² of the GFA cap is left for later phases` : ''}.`,
    );
  }
  if (N > 1) {
    // the lowest tower level holds every tower of the cluster
    notes.push(
      `${podiumNote}; ${N} towers of ${perTower.join(' / ')} floors on ≈ ${fmt(towerFloors[0].area / N)} m² plates, ${depth} m deep and ≥ ${TOWER_GAP} m apart, toward the back of the plot where the 2 : 1 plane is highest.`,
      `Cluster: on one ${depth} × ${maxLen} m plate the tower floors would stack ${Math.ceil(towerArea / (depth * maxLen))} storeys high; towers here stop at ${MAX_TOWER_FLOORS} floors (≈ ${fmt(tallest)} m), so the floor area splits into ${N} towers stepping down from the tallest, with daylight and views between them.`,
    );
  } else {
    notes.push(
      `${podiumNote}; tower ${towerFloors.length} floors × ${fmt(towerFloors[0]?.area ?? 0)} m², ${depth} m deep, set at the back of the plot where the 2 : 1 plane is highest.`,
    );
    if (towerFloors.length >= MAX_TOWER_FLOORS && tt.gfa < p.cap - 50)
      notes.push(
        `The tower stops at ${MAX_TOWER_FLOORS} floors (≈ ${fmt(tallest)} m), a realistic Bangkok high-rise; there is no room for a second tower ≥ ${TOWER_GAP} m away, so ${fmt(p.cap - tt.gfa)} m² of the GFA cap stays unused.`,
      );
  }
  notes.push(
    input.toggles.fireRoadPlanted
      ? 'The 6 m clear band around the building doubles as the fire-engine road, in grass-block counted as planted (Assumptions).'
      : 'The 6 m clear band around the building doubles as the fire-engine road (paved, uncovered); the planted open space lies beyond it, so the podium is pulled in where needed.',
  );
  if (crown)
    notes.splice(
      notes.length - 1,
      0,
      N > 1
        ? `Crowns: the top ${crown.count} floors of ${crown.towers === N ? 'each tower' : `${crown.towers} of the towers`} step back ${fmt(crown.inset, 1)} m from the street face, giving ${fmt(crown.terrace)} m² of sky terraces; the tallest roof still clears a 10 × 10 m pad.`
        : `Crown: the top ${crown.count} floors step back ${fmt(crown.inset, 1)} m from the street face, giving a ${crown.count}-storey-high ${fmt(crown.terrace)} m² sky terrace; the roof still clears a 10 × 10 m pad.`,
    );
  const clusterName = N === 2 ? 'Twin towers' : `${N}-tower cluster`;
  return finish(
    {
      id: 'tower',
      name: N > 1 ? `${clusterName} on podium` : name,
      tagline:
        N > 1
          ? `${phase ? 'Phase 1: parking' : 'Parking'} podium + ${N === 2 ? 'twin towers' : `${N} towers`} stepping down from ${perTower[0]} floors${crown ? ', sky-terrace crowns' : ''}, envelope C`
          : crown
            ? `${phase ? 'Phase 1: parking' : 'Parking'} podium + slender tower with a stepped sky-terrace crown, envelope C`
            : phase
              ? 'Phase 1: parking podium + slender tower on a street-front parcel, envelope C'
              : tagline,
      regime: 'C',
      feasible: true,
      floors,
      totals: tt,
      checks: [],
      notes,
    },
    input,
    a,
    env,
    p,
  );
}

/**
 * Tower crown: with ≥ 10 tower floors, the top 2 (3 from 16 floors) step back ~3 m from the street face
 * of the typical plate, as sky terraces. Skipped if the top plate would lose its 10 × 10 m roof pad.
 * With a cluster (`regions`), every tower of ≥ 10 floors gets its own crown, cut from its own street face.
 */
function towerCrown(
  floors: Floor[],
  n: XY,
  regions: PathsD[] = [],
): { floors: Floor[]; count: number; inset: number; terrace: number; towers: number } | null {
  if (regions.length > 1) return clusterCrown(floors, n, regions);
  const idx = floors.flatMap((f, i) => (f.part === 'tower' ? [i] : []));
  if (idx.length < 10 || idx[idx.length - 1] !== floors.length - 1) return null;
  const count = idx.length >= 16 ? 3 : 2;
  const crown = idx.slice(-count);
  const uFront = uvBounds(ringsToPaths(floors[idx[idx.length - count - 1]].rings), n).uMin;
  for (const inset of [3, 2.5]) {
    const out = floors.slice();
    let terrace = 0;
    let ok = true;
    for (const i of crown) {
      const cut = stepBack(ringsToPaths(floors[i].rings), n, inset, uFront, 0.6);
      if (!cut) {
        ok = false;
        break;
      }
      out[i] = reshapeFloor(floors[i], cut);
    }
    // one terrace at the crown's base (the floors above step back by the same amount, so it is open to the sky)
    if (ok) terrace = floors[crown[0]].area - out[crown[0]].area;
    if (!ok || terrace < 1) continue;
    if (inradius(ringsToPaths(out[out.length - 1].rings)) < 5.05) continue;
    return { floors: out, count, inset, terrace, towers: 1 };
  }
  return null;
}

function clusterCrown(floors: Floor[], n: XY, regions: PathsD[]) {
  const idx = floors.flatMap((f, i) => (f.part === 'tower' ? [i] : []));
  if (!idx.length || idx[idx.length - 1] !== floors.length - 1) return null;
  const per = regions.map(() => [] as number[]);
  for (const i of idx)
    for (const r of floors[i].rings) {
      const o = ownerOf(r, regions);
      if (o < 0) return null;
      if (per[o][per[o].length - 1] !== i) per[o].push(i);
    }
  const out = floors.slice();
  const mine = (i: number, ti: number) => ringsToPaths(out[i].rings.filter((r) => ownerOf(r, regions) === ti));
  const others = (i: number, ti: number) => ringsToPaths(out[i].rings.filter((r) => ownerOf(r, regions) !== ti));
  let terrace = 0;
  let towers = 0;
  let count = 0;
  let inset = 0;
  per.forEach((fl, ti) => {
    if (fl.length < 10) return;
    const c = fl.length >= 16 ? 3 : 2;
    const crown = fl.slice(-c);
    const uFront = uvBounds(mine(fl[fl.length - c - 1], ti), n).uMin;
    for (const d of [3, 2.5]) {
      const cuts = crown.map((i) => stepBack(mine(i, ti), n, d, uFront, 0.6));
      if (cuts.some((x) => !x)) continue;
      const deck = area(mine(crown[0], ti)) - area(cuts[0]!);
      if (deck < 1) continue;
      const top = crown[crown.length - 1];
      if (top === floors.length - 1 && inradius([...others(top, ti), ...cuts[cuts.length - 1]!]) < 5.05) continue;
      crown.forEach((i, k) => (out[i] = reshapeFloor(out[i], [...others(i, ti), ...cuts[k]!])));
      terrace += deck;
      if (!towers) {
        count = c;
        inset = d;
      }
      towers++;
      break;
    }
  });
  return towers ? { floors: out, count, inset, terrace, towers } : null;
}

// ------------------------------------------------------------------------------------------- checks

/** Exact ground-level geometry of the paved fire road and the plantable open space (matches the 'planted' check). */
function siteRings(input: SiteInput, regime: Regime, ground: PathsD): SiteRings {
  const plot = [toPath(input.plot)];
  const open = ground.length ? differenceD(plot, ground, FillRule.NonZero, PREC) : plot;
  if (!fireRoadPaved(input, regime) || !ground.length) return { plantedRings: signedRings(open) };
  const ring = inflatePathsD(ground, FIRE_ROAD - 0.02, JoinType.Round, EndType.Polygon, 2, PREC, 0.05);
  return {
    fireRoadRings: signedRings(intersectD(ring, open, FillRule.NonZero, PREC)),
    plantedRings: signedRings(differenceD(open, ring, FillRule.NonZero, PREC)),
  };
}

/** Outward unit normals of the plot edges on roads (`fallback`, the front, if no edge is marked as a road). */
function streetNormals(input: SiteInput, fallback: XY): XY[] {
  const plot = input.plot;
  const s = signedArea(plot) >= 0 ? 1 : -1; // CCW: the interior is on the left, so outward is on the right
  const out: XY[] = [];
  input.edges.forEach((e, i) => {
    if (e.kind !== 'road') return;
    const a = plot[i];
    const b = plot[(i + 1) % plot.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 2) return;
    const nOut: XY = [(s * (b[1] - a[1])) / L, (-s * (b[0] - a[0])) / L];
    if (!out.some((q) => q[0] * nOut[0] + q[1] * nOut[1] > 0.999)) out.push(nOut);
  });
  if (!out.length) out.push(fallback);
  return out;
}

export function finish(d: Design, input: SiteInput, a: SiteAnalysis, env: Envelope, p: Params): Design {
  const t = d.totals!;
  const checks: Check[] = [];
  const st = (ok: boolean): CheckStatus => (ok ? 'pass' : 'fail');
  const farMax = a.far;
  if (!a.roads.length)
    checks.push({
      id: 'access',
      label: 'Road access',
      value: 'no plot edge is on a road',
      limit: 'a right of way to a public road (mark the access edge as a road)',
      clause: 'BMA52(6); MR33 ข้อ2',
      status: 'fail',
    });
  checks.push({
    id: 'far',
    label: 'Floor area ratio',
    value: `FAR ${fmt(t.far, 2)} (${fmt(t.gfa)} m²)`,
    limit: `≤ ${fmt(farMax, 2)} (${fmt(a.gfaFar)} m²)`,
    clause: 'ข้อ ๑๔(๑)',
    status: st(t.gfa <= a.gfaFar + 0.5),
  });

  // use gating
  if (input.type === 'hotel') {
    checks.push({
      id: 'use',
      label: 'Hotel rooms (use gating)',
      value: `${t.units} rooms`,
      limit: Number.isFinite(a.use.roomCap) ? `≤ ${a.use.roomCap}` : 'no cap (eligible)',
      clause: 'ข้อ ๑๔ (๘), ๓๖, ๓๗',
      status: st(t.units <= a.use.roomCap),
    });
  } else {
    const res = isResidential(input.type);
    checks.push({
      id: 'use',
      label:
        input.type === 'mixed'
          ? 'Whole building size (use gating)'
          : input.type === 'dorm'
            ? 'Dormitory size (use gating)'
            : res
              ? 'Condo size (use gating)'
              : 'Office size (use gating)',
      value: `${fmt(t.gfa)} m²`,
      limit: Number.isFinite(a.use.gfaCap) ? `≤ ${fmt(a.use.gfaCap)} m²` : 'no cap (eligible)',
      clause: res ? 'ข้อ ๑๔ (๑๑), ๓๖(๔), ๓๗' : 'ข้อ ๑๔ (๑๓)',
      status: st(t.gfa <= a.use.gfaCap + 0.5),
    });
    if (input.type === 'mixed')
      checks.push({
        id: 'use-retail',
        label: 'Shop floor area (use gating)',
        value: `${fmt(t.retailGross)} m² of shops`,
        limit: Number.isFinite(a.use.retailCap) ? `≤ ${fmt(a.use.retailCap)} m²` : 'no cap (eligible)',
        clause: 'ข้อ ๑๔ (๑๒), ๓๖, ๓๗',
        status: st(t.retailGross <= a.use.retailCap + 0.5),
      });
  }

  // open space
  const osr = (ZONE_Y7.osrPct / 100) * t.gfa;
  checks.push({
    id: 'osr',
    label: 'Open space ratio (6% of GFA)',
    value: `${fmt(t.openSpace)} m² open`,
    limit: `≥ ${fmt(osr)} m²`,
    clause: 'ข้อ ๑๔(๒)',
    status: st(t.openSpace + 0.5 >= osr),
  });
  const ground = ringsToPaths(d.floors.filter((f) => f.level === 1).flatMap((f) => f.rings));
  const planted = plantedAvailable(input, d.regime, p.site, t.openSpace, ground);
  checks.push({
    id: 'planted',
    label: 'Planted, permeable half of OSR',
    value: `${fmt(planted)} m² on natural ground${fireRoadPaved(input, d.regime) ? ' (outside the paved fire road)' : ''}`,
    limit: `≥ ${fmt(osr / 2)} m², no basement below it`,
    clause: 'ข้อ ๑๔(๒)',
    status: st(planted + 0.5 >= osr / 2),
  });
  const landShare = LAND_OPEN_SPACE[input.type];
  checks.push({
    id: 'land',
    label: `Open space ≥ ${landShare * 100}% of land`,
    value: `${fmt((t.openSpace / p.site) * 100, 1)}%`,
    limit: `≥ ${landShare * 100}% (${fmt(landShare * p.site)} m²)`,
    clause: `BMA52 / MR33 ข้อ6 (R12)${input.type === 'mixed' ? ': shops with housing take the residential share' : ''}`,
    status: st(t.openSpace + 0.5 >= landShare * p.site),
  });
  const largest = d.floors.reduce((m, f) => Math.max(m, f.area), 0);
  const floorShare = FLOOR_OPEN_SPACE[input.type];
  checks.push({
    id: 'floor-open',
    label: `Open space ≥ ${floorShare * 100}% of largest floor`,
    value: `${fmt(t.openSpace)} m²`,
    limit: `≥ ${fmt(floorShare * largest)} m²`,
    clause: 'MR55 ข้อ33 (R13)',
    status: st(t.openSpace + 0.5 >= floorShare * largest),
  });

  // setbacks: every floor inside the envelope footprint (independent check)
  const fp = ringsToPaths(env.footprint);
  let outside = 0;
  for (const f of d.floors) outside += area(differenceD(ringsToPaths(f.rings), fp, FillRule.NonZero, PREC));
  const sbMin = Math.min(...a.setbacks[d.regime]);
  const sbMax = Math.max(...a.setbacks[d.regime]);
  checks.push({
    id: 'setbacks',
    label: 'Setbacks on every edge',
    value: outside < 0.5 ? 'all floors inside' : `${fmt(outside, 1)} m² outside`,
    limit: d.regime === 'C' ? '6 m on every side, incl. basements' : `${fmt(sbMin, 1)}–${fmt(sbMax, 1)} m by edge`,
    clause: d.regime === 'C' ? 'MR33 ข้อ4 (R8)' : 'BMA50, BMA54 (R3, R6)',
    status: st(outside < 0.5),
  });

  // 2:1 plane: every plate vertex, deck + parapet
  const planes21 = env.planes.filter((pl) => pl.kind === 'plane');
  let worst = Infinity;
  for (const f of d.floors) for (const r of f.rings) for (const v of r) worst = Math.min(worst, heightAt(planes21, v) - (f.z1 + PARAPET));
  if (planes21.length) {
    checks.push({
      id: 'plane',
      label: '2 : 1 height plane',
      value: worst >= -0.01 ? `${fmt(worst, 1)} m clearance at the tightest point` : `${fmt(-worst, 1)} m above the plane`,
      limit: 'highest point (incl. parapet) under the plane',
      clause: 'BMA49 / MR55 ข้อ44 (R1)',
      status: st(worst >= -0.01),
    });
  }

  // regime thresholds
  if (d.regime === 'B') {
    checks.push({
      id: 'regime',
      label: 'Stays mid-rise',
      value: `deck ${fmt(t.deck, 2)} m · GFA ${fmt(t.grossAll)} m²`,
      limit: '< 23.00 m and < 10,000 m²',
      clause: 'MR33; BMA def. 102, 110',
      status: st(t.deck < HIGH_RISE_H && t.grossAll < EXTRA_LARGE_GFA),
    });
  } else {
    checks.push({
      id: 'r10',
      label: 'Frontage for high-rise',
      value: a.regimeC.reason,
      limit: '≥ 12 m on a public road ≥ 10 m (≥ 18 m road if > 30,000 m²)',
      clause: 'MR33 ข้อ2 (R10)',
      status: st(a.regimeC.available && (t.grossAll <= 30000 || a.regimeC.gfaCap === Infinity)),
    });
    const fire = fireRing(ground, [toPath(input.plot)]);
    checks.push({
      id: 'fireroad',
      label: '6 m fire road around the building',
      value: fire.outside < 1 ? '6 m clear on every side, within the plot' : `${fmt(fire.outside)} m² of the 6 m ring falls off the plot`,
      limit: input.toggles.fireRoadPlanted ? '≥ 6 m clear, uncovered (grass-block allowed per Assumptions)' : '≥ 6 m paved, uncovered',
      clause: 'MR33 ข้อ3 (R9)',
      status: st(fire.outside < 1),
    });
    checks.push({
      id: 'r11',
      label: 'High-rise FAR cap',
      value: `FAR ${fmt(t.far, 2)}`,
      limit: '≤ 10',
      clause: 'MR33 ข้อ5 (R11)',
      status: st(t.far <= 10),
    });
    if (t.deck >= HIGH_RISE_H) {
      const top = d.floors[d.floors.length - 1];
      const r = inradius(ringsToPaths(top.rings));
      checks.push({
        id: 'roofpad',
        label: 'Roof clear area 10 × 10 m',
        value: `top plate ≈ ${fmt(2 * r, 1)} m clear width`,
        limit: '10 × 10 m',
        clause: 'MR33 ข้อ29 (R22)',
        status: st(r >= 5),
      });
    }
  }

  // parking
  checks.push({
    id: 'parking',
    label: 'Parking supplied',
    value: `${t.parkingSupplied} spaces`,
    limit: `≥ ${t.parkingRequired} (${t.parkingBasis})`,
    clause: 'BMA84–85 (R27)',
    status: st(t.parkingSupplied >= t.parkingRequired),
  });
  const parkFloors = d.floors.filter((f) => f.use === 'parking');
  if (parkFloors.length) {
    const w = 2 * inradius(ringsToPaths(parkFloors[0].rings));
    checks.push({
      id: 'module',
      label: 'Parking floor fits a two-sided bay module',
      value: `≈ ${fmt(w, 1)} m clear width`,
      limit: `≥ ${PARKING_MODULE_WIDTH} m (5 + 6 + 5)`,
      clause: 'BMA86, 88 (R28–R29)',
      status: w >= PARKING_MODULE_WIDTH ? 'pass' : 'warn',
    });
  }
  const um = unitModel(input.type);
  if (um && isResidential(input.type)) {
    const dorm = input.type === 'dorm';
    checks.push({
      id: 'unit',
      label: dorm ? 'Room size' : 'Unit size',
      value: dorm ? `${um.unit} m² studios` : `${um.unit} m² average`,
      limit: dorm
        ? `apartment unit ≥ ${ROOM_MIN.unit} m² (dormitory room ≥ ${ROOM_MIN.dormRoom} m², ≥ ${ROOM_MIN.dormWidth} m wide)`
        : `≥ ${ROOM_MIN.unit} m²`,
      clause: dorm ? 'MR55 ข้อ19; BMA27, BMA30 (R20)' : 'MR55 ข้อ19 (R20)',
      status: st(um.unit >= ROOM_MIN.unit),
    });
  }
  // R19 floor-to-floor minimums: rooms 2.60 m, offices 3.00 m, shops 3.50 m (the shop floor is the ground floor)
  const F = FLOOR[input.type];
  const minTypical = input.type === 'office' ? MIN_STOREY.office : MIN_STOREY.room;
  const shops = t.retailGross > 0.5;
  checks.push({
    id: 'storeys',
    label: 'Floor-to-floor heights',
    value: shops ? `shop floor ${fmt(F.ground, 2)} m · ${fmt(F.typical, 2)} m above` : `${fmt(F.typical, 2)} m typical`,
    limit: shops
      ? `shops ≥ ${fmt(MIN_STOREY.shop, 2)} m, rooms ≥ ${fmt(MIN_STOREY.room, 2)} m`
      : `≥ ${fmt(minTypical, 2)} m (${input.type === 'office' ? 'offices' : 'rooms'})`,
    clause: 'MR55 ข้อ22 (R19)',
    status: st(F.typical >= minTypical - 1e-9 && (!shops || F.ground >= MIN_STOREY.shop - 1e-9)),
  });

  // flags
  if (input.type !== 'office') {
    const eia = t.units >= EIA.units || t.usable >= EIA.usableArea;
    const near = !eia && (t.units >= EIA.units * 0.9 || t.usable >= EIA.usableArea * 0.9);
    checks.push({
      id: 'eia',
      label: eia ? 'EIA required' : near ? 'Close to the EIA threshold' : 'No EIA needed',
      value: `${t.units} ${input.type === 'hotel' || input.type === 'dorm' ? 'rooms' : 'units'} · ${fmt(t.usable)} m² usable${shops ? ' (shops included)' : ''}`,
      limit: `EIA if ≥ ${EIA.units} or ≥ ${fmt(EIA.usableArea)} m²`,
      clause: 'MNRE EIA notification B.E. 2566 (amended No. 2 B.E. 2568)',
      status: eia ? 'warn' : near ? 'warn' : 'info',
    });
    if (shops) {
      // 2025 notice: retail, department-store and office + retail buildings ≥ 10,000 m² or ≥ 23 m. A condo over
      // shops is not named, so this is a flag; it warns once the shops near the 10,000 m² a retail building triggers.
      const nearRetail = t.retailGross >= 0.9 * EIA_COMMERCIAL.area;
      checks.push({
        id: 'eia-retail',
        label: nearRetail ? 'Shops close to the commercial EIA size' : 'Commercial EIA (2025 notice)',
        value: `${fmt(t.retailGross)} m² of shops`,
        limit: `retail buildings ≥ ${fmt(EIA_COMMERCIAL.area)} m² or ≥ ${EIA_COMMERCIAL.height} m (condo over shops not named)`,
        clause: 'MNRE (ฉบับที่ 2) 2568 item 27',
        status: nearRetail ? 'warn' : 'info',
      });
    }
  } else if (t.deck >= HIGH_RISE_H || t.grossAll >= EXTRA_LARGE_GFA) {
    checks.push({
      id: 'eia',
      label: 'EIA required',
      value: `${fmt(t.grossAll)} m² · ${fmt(t.deck, 1)} m height`,
      limit: 'private office ≥ 23 m or ≥ 10,000 m²',
      clause: 'MNRE EIA notification B.E. 2566 (amended No. 2 B.E. 2568) item 27.3',
      status: 'warn',
    });
  }
  if (t.grossAll >= 2000)
    checks.push({
      id: 'energy',
      label: 'Building Energy Code',
      value: `${fmt(t.grossAll)} m²`,
      limit: 'applies ≥ 2,000 m²',
      clause: 'Energy Conservation Act',
      status: 'info',
    });

  const feasible = checks.every((c) => c.status !== 'fail');
  return {
    ...d,
    checks,
    site: siteRings(input, d.regime, ground),
    street: p.street,
    feasible,
    reason: feasible
      ? undefined
      : checks
          .filter((c) => c.status === 'fail')
          .map((c) => c.label)
          .join(', '),
  };
}

export function generateDesigns(input: SiteInput, a: SiteAnalysis, envB: Envelope, envC: Envelope): Design[] {
  const out = [midRiseDesign(input, a, envB), towerDesign(input, a, envC)];
  if (input.type !== 'office') out.push(midRiseDesign(input, a, envB, 'eialight'));
  return out;
}

export { fromPath };
