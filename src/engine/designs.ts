// Concept designs (spec §6). Each design is a parametric massing inside one envelope, with floor-by-floor
// area accounting and a checklist that re-verifies the geometry against the envelope (not just the
// construction), so a bug in a generator shows up as a failed check rather than a wrong number.
import { differenceD, EndType, FillRule, inflatePathsD, intersectD, JoinType, simplifyPathsD, type PathD, type PathsD } from 'clipper2-ts';
import type { XY } from '../geo/local';
import { openSpaceRequired, requiredParking, type SiteAnalysis } from './analysis';
import { CAR_AREA, DESIGN, EIA, EXTRA_LARGE_GFA, FLOOR, HIGH_RISE_H, PARAPET, PARKING_MODULE_WIDTH, ZONE_Y7 } from './constants';
import { clipAbove, fromPath, heightAt, pathsArea, pathsToRings, ringsToPaths, toPath, type Envelope, type Plane } from './envelope';
import type { BuildingType, Regime, SiteInput } from './types';

const PREC = 3;
const DECK_MAX = HIGH_RISE_H - 0.1; // roof deck strictly below 23.00 m, with a 10 cm margin

export type FloorUse = 'ground' | 'parking' | 'main';

export interface Floor {
  level: number; // 1 = ground
  z0: number;
  z1: number;
  rings: XY[][];
  area: number;
  use: FloorUse;
  parkingArea: number;
  mainArea: number;
  lobbyArea: number;
  part: 'podium' | 'tower' | 'block';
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
  grossAll: number; // all enclosed floor area
  mainGross: number;
  parkingGross: number;
  lobbyGross: number;
  core: number; // core & circulation within main floors
  net: number; // saleable / lettable / key area
  units: number; // condo units, hotel keys (0 for office)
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
  usable: number; // GFA excl. parking (EIA usable-area proxy)
}

export interface Design {
  id: 'midrise' | 'tower' | 'eialight';
  name: string;
  tagline: string;
  regime: Regime;
  feasible: boolean;
  reason?: string;
  floors: Floor[];
  totals: Totals | null;
  checks: Check[];
  notes: string[];
}

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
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

function rectUV(n: XY, uMin: number, uMax: number, vMin: number, vMax: number): PathD {
  const t: XY = [-n[1], n[0]]; // along the road
  const P = (u: number, v: number): XY => [n[0] * u + t[0] * v, n[1] * u + t[1] * v];
  return toPath([P(uMin, vMin), P(uMax, vMin), P(uMax, vMax), P(uMin, vMax)]);
}

interface Params {
  type: BuildingType;
  site: number;
  cap: number; // counted-GFA cap
  grossCap: number; // total floor area incl. parking (regime thresholds)
  roomCap: number;
  usableCap: number; // cap on main + lobby (EIA-light)
  mainCap: number; // cap on main-use gross (EIA-light units)
  excludeParking: boolean;
  /** Direction along which partial floors are cut (keeps full depth). */
  cutDir: XY;
}

/** Units / keys and parking demand for a given main-use gross area. */
function program(p: Params, mainGross: number, lobby: number, height: number) {
  let net = 0;
  let units = 0;
  if (p.type === 'condo') {
    net = mainGross * DESIGN.condo.netToGross;
    units = Math.floor(net / DESIGN.condo.avgUnit);
  } else if (p.type === 'hotel') {
    net = mainGross * DESIGN.hotel.netToGross;
    units = Math.floor(net / DESIGN.hotel.avgKey);
  } else {
    net = mainGross * DESIGN.office.netToGross;
  }
  const req = requiredParking({
    type: p.type,
    gfaExParking: mainGross + lobby,
    height,
    largeUnits: 0, // average unit 35 m² < 60 m²
    rooms: units,
    officeArea: mainGross,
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

function lobbyFor(type: BuildingType, a: number): number {
  const [share, lo, hi] = type === 'hotel' ? [0.3, 200, 1200] : [0.12, 100, 450];
  return Math.min(a, Math.max(lo, Math.min(hi, share * a)));
}

/** Cut a plate along `dir` (keeping full depth) until its area ≤ target. */
export function cutToArea(ps: PathsD, target: number, dir: XY): PathsD {
  const a0 = area(ps);
  if (a0 <= target) return ps;
  if (target <= 0) return [];
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const path of ps)
    for (const q of path) {
      const v = dir[0] * q.x + dir[1] * q.y;
      vMin = Math.min(vMin, v);
      vMax = Math.max(vMax, v);
    }
  const n: XY = [dir[1], -dir[0]];
  let lo = vMin;
  let hi = vMax;
  let best: PathsD = [];
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const r = intersectD(ps, [rectUV(n, -1e4, 1e4, vMin - 1, mid)], FillRule.NonZero, PREC);
    if (area(r) > target) hi = mid;
    else {
      lo = mid;
      best = r;
    }
  }
  return best;
}

type Plate = { rings: PathsD; z0: number; z1: number; part: Floor['part'] };

/**
 * Allocate uses bottom-up for a given parking demand (spaces): ground floor = lobby + parking + main;
 * parking then fills podium/block floors (never the tower); everything else is main use. Then trim to
 * the GFA, room and EIA caps from the top (partial top floor cut along its length; < 40% → dropped).
 */
/** Whole parking spaces in an area (the epsilon absorbs float drift from scaling floor areas). */
const spacesIn = (parkingArea: number) => Math.floor(parkingArea / CAR_AREA + 1e-6);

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
    let parkingArea = pl.part === 'tower' ? 0 : Math.min(a - lobbyArea, parkLeft);
    let mainArea = a - lobbyArea - parkingArea;
    // caps: counted GFA (FAR, use gating), total floor area (regime thresholds), main-use caps
    const counted = () => mainArea + lobbyArea + (p.excludeParking ? 0 : parkingArea);
    const total = () => mainArea + lobbyArea + parkingArea;
    const roomMain = Math.min(mLim - mainSum, p.usableCap - usable - lobbyArea);
    if (mainArea > roomMain) mainArea = Math.max(0, roomMain);
    const trim = (over: () => number, includesParking: boolean) => {
      if (over() <= 0) return;
      mainArea -= Math.min(mainArea, over());
      if (over() > 0.01 && includesParking) parkingArea = Math.max(0, parkingArea - over());
      if (over() > 0.01) lobbyArea = Math.max(0, lobbyArea - over());
    };
    trim(() => counted() - (p.cap - gfa), !p.excludeParking);
    trim(() => total() - (p.grossCap - gross), true);
    const na = mainArea + lobbyArea + parkingArea;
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
      part: pl.part,
    });
    parkLeft -= parkingArea * k;
    gfa += (mainArea + lobbyArea + (p.excludeParking ? 0 : parkingArea)) * k;
    gross += (mainArea + lobbyArea + parkingArea) * k;
    mainSum += mainArea * k;
    usable += (mainArea + lobbyArea) * k;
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
    const deck = floors.length ? floors[floors.length - 1].z1 : 0;
    const req = program(p, main, lobby, deck).req.spaces;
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
  const grossAll = mainGross + parkingGross + lobbyGross;
  const gfa = mainGross + lobbyGross + (p.excludeParking ? 0 : parkingGross);
  const deck = floors.length ? floors[floors.length - 1].z1 : 0;
  const { net, units, req } = program(p, mainGross, lobbyGross, deck);
  const footprint = floors.length ? Math.max(...floors.filter((f) => f.level === 1).map((f) => f.area), 0) : 0;
  const largest = floors.reduce((m, f) => Math.max(m, f.area), 0);
  const os = openSpaceRequired(p.type, p.site, gfa, largest);
  return {
    gfa,
    grossAll,
    mainGross,
    parkingGross,
    lobbyGross,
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
    usable: mainGross + lobbyGross,
  };
}

function paramsFor(input: SiteInput, a: SiteAnalysis, regime: Regime, mainCap = Infinity, usableCap = Infinity): Params {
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
  return {
    type: input.type,
    site: a.area,
    cap: a.gfaCap[regime],
    grossCap: a.grossCap[regime],
    roomCap: a.use.roomCap,
    mainCap,
    usableCap,
    excludeParking: input.toggles.excludeParkingFromGfa,
    cutDir,
  };
}

/** Footprint limited by open-space requirements (iterates because OSR depends on the GFA built). */
function coverageLimited(p: Params, base: PathsD, build: (fp: PathsD) => Floor[]): { fp: PathsD; floors: Floor[] } {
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

const FIRE_ROAD = 6;

/** Ground footprint plus its 6 m fire-road ring, clipped to the plot; `outside` is ring area that falls off the plot (R9). */
function fireRing(ground: PathsD, plot: PathsD): { covered: number; outside: number } {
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
function plantedLimited(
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

export function midRiseDesign(input: SiteInput, a: SiteAnalysis, env: Envelope, variant: 'midrise' | 'eialight' = 'midrise'): Design {
  const isEia = variant === 'eialight';
  const name = isEia ? 'EIA-light block' : 'Mid-rise block';
  const tagline = isEia
    ? `Under ${EIA.units} ${input.type === 'hotel' ? 'rooms' : 'units'} and ${fmt(EIA.usableArea)} m² usable — avoids a 6–12 month EIA`
    : 'Stepped block below 23 m, fills envelope B';
  if (!env.available) return failed(variant, name, tagline, 'B', env.reason);
  const F = FLOOR[input.type];
  let mainCap = Infinity;
  let usableCap = Infinity;
  if (isEia) {
    const ntg = input.type === 'hotel' ? DESIGN.hotel.netToGross : DESIGN.condo.netToGross;
    const unitA = input.type === 'hotel' ? DESIGN.hotel.avgKey : DESIGN.condo.avgUnit;
    mainCap = ((EIA.units - 1) * unitA) / ntg - 1;
    usableCap = EIA.usableArea - 1;
  }
  const p = paramsFor(input, a, 'B', mainCap, usableCap);
  const planes21 = env.planes.filter((pl) => pl.kind === 'plane');
  const base = ringsToPaths(env.footprint);
  /** Candidate plates bottom-up: ground, then typical floors; roof deck < 23 m; each under the 2:1 plane incl. parapet. */
  const platesFor = (fp: PathsD): Plate[] => {
    const out: Plate[] = [];
    let z = 0;
    for (let i = 0; i < 40; i++) {
      const h = i === 0 ? F.ground : F.typical;
      const z1 = z + h;
      if (z1 > DECK_MAX + 1e-9) break;
      const rings = clipAbove(fp, planes21, z1 + PARAPET);
      if (area(rings) < 30) break;
      out.push({ rings, z0: z, z1, part: 'block' });
      z = z1;
    }
    return out;
  };
  let ok = false;
  const chosen = coverageLimited(p, base, (fp) => {
    const s = solveStack(p, platesFor(fp));
    ok = s.ok;
    return s.floors;
  });
  if (!chosen.floors.length) return failed(variant, name, tagline, 'B', 'No floor fits under the envelope');
  void ok;
  const t = totalsOf(p, chosen.floors);
  if (t.mainGross <= 0)
    return {
      ...failed(variant, name, tagline, 'B', 'Parking demand fills every floor; no room for the main use'),
      floors: chosen.floors,
      totals: t,
    };
  const pkFloors = chosen.floors.filter((f) => f.use === 'parking').length;
  const notes = [
    `Ground floor: lobby + ${fmt(Math.floor(chosen.floors[0].parkingArea / CAR_AREA))} parking bays; ${pkFloors} parking floor${pkFloors === 1 ? '' : 's'} above. No basement, so the planted open space stays on natural ground.`,
    `Upper floors step back where the 2 : 1 plane cuts in (parapet ${PARAPET} m included).`,
  ];
  if (isEia) notes.unshift('Sized to stay under both EIA triggers; a developer trading size for a faster permit.');
  return finish(
    { id: variant, name, tagline, regime: 'B', feasible: true, floors: chosen.floors, totals: t, checks: [], notes },
    input,
    a,
    env,
    p,
  );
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
  const base = ringsToPaths(env.footprint);
  const depth = input.type === 'office' ? 28 : input.type === 'hotel' ? 22 : 24;
  const maxLen = 54;
  const n = plane0.n;
  const t: XY = [-n[1], n[0]];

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
    // tower: extruded plate sized at its own top; pick the floor count that maximises area under the cap
    const podiumArea = plates.reduce((s, pl) => s + area(pl.rings), 0);
    let bestN = 0;
    let bestPlate: PathsD = [];
    let bestGfa = 0;
    for (let k = 1; k <= 90; k++) {
      const plate = towerPlate(fp, z + k * F.typical);
      const A = area(plate);
      if (A < 150) break;
      const g = podiumArea + k * A;
      if (g > bestGfa) {
        bestGfa = g;
        bestN = k;
        bestPlate = plate;
      }
      if (g >= p.cap + A) break;
    }
    for (let k = 0; k < bestN; k++) plates.push({ rings: bestPlate, z0: z + k * F.typical, z1: z + (k + 1) * F.typical, part: 'tower' });
    return plates;
  };

  let chosen: { floors: Floor[]; ok: boolean; pk: number; shortfall: number } | null = null;
  for (let pk = 1; pk <= 8; pk++) {
    let ok = false;
    let shortfall = 0;
    const stack = (fp: PathsD) => {
      const s = solveStack(p, build(fp, pk));
      ok = s.ok;
      shortfall = s.shortfall;
      return s.floors;
    };
    const r = plantedLimited(input, p, coverageLimited(p, base, stack), stack);
    const cand = { floors: r.floors, ok, pk, shortfall };
    if (!chosen || (ok && !chosen.ok) || (!ok && !chosen.ok && shortfall < chosen.shortfall)) chosen = cand;
    if (ok) break;
  }
  if (!chosen || !chosen.floors.some((f) => f.part === 'tower')) {
    const capHit = chosen && chosen.floors.length && totalsOf(p, chosen.floors).gfa >= p.cap - 50;
    return failed(
      'tower',
      name,
      tagline,
      'C',
      capHit
        ? `The GFA cap (${fmt(p.cap)} m²) is already reached in the podium, so a tower adds nothing here`
        : 'The 6 m insets and the 2 : 1 plane leave no room for a tower floor plate',
    );
  }
  const tt = totalsOf(p, chosen.floors);
  const towerFloors = chosen.floors.filter((f) => f.part === 'tower');
  const lowNote =
    tt.deck < HIGH_RISE_H && tt.grossAll < EXTRA_LARGE_GFA
      ? [
          'This scheme stays below 23 m and 10,000 m² because a cap binds first, so it pays the 6 m setbacks without needing them; the mid-rise block is the better fit here.',
        ]
      : [];
  const notes = [
    ...lowNote,
    `Podium: ground lobby + ${chosen.pk} floor${chosen.pk === 1 ? '' : 's'} (parking first, the rest ${input.type === 'condo' ? 'units' : input.type === 'hotel' ? 'rooms' : 'offices'}); tower ${towerFloors.length} floors × ${fmt(towerFloors[0]?.area ?? 0)} m², ${depth} m deep, set at the back of the plot where the 2 : 1 plane is highest.`,
    input.toggles.fireRoadPlanted
      ? 'The 6 m clear band around the building doubles as the fire-engine road, in grass-block counted as planted (Assumptions).'
      : 'The 6 m clear band around the building doubles as the fire-engine road (paved, uncovered); the planted open space lies beyond it, so the podium is pulled in where needed.',
  ];
  return finish(
    { id: 'tower', name, tagline, regime: 'C', feasible: true, floors: chosen.floors, totals: tt, checks: [], notes },
    input,
    a,
    env,
    p,
  );
}

// ------------------------------------------------------------------------------------------- checks

function finish(d: Design, input: SiteInput, a: SiteAnalysis, env: Envelope, p: Params): Design {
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
    checks.push({
      id: 'use',
      label: input.type === 'condo' ? 'Condo size (use gating)' : 'Office size (use gating)',
      value: `${fmt(t.gfa)} m²`,
      limit: Number.isFinite(a.use.gfaCap) ? `≤ ${fmt(a.use.gfaCap)} m²` : 'no cap (eligible)',
      clause: input.type === 'condo' ? 'ข้อ ๑๔ (๑๑), ๓๖, ๓๗' : 'ข้อ ๑๔ (๑๓)',
      status: st(t.gfa <= a.use.gfaCap + 0.5),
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
  const landShare = input.type === 'condo' ? 0.3 : 0.1;
  checks.push({
    id: 'land',
    label: `Open space ≥ ${landShare * 100}% of land`,
    value: `${fmt((t.openSpace / p.site) * 100, 1)}%`,
    limit: `≥ ${landShare * 100}% (${fmt(landShare * p.site)} m²)`,
    clause: 'BMA52 / MR33 ข้อ6 (R12)',
    status: st(t.openSpace + 0.5 >= landShare * p.site),
  });
  const largest = d.floors.reduce((m, f) => Math.max(m, f.area), 0);
  const floorShare = input.type === 'condo' ? 0.3 : 0.1;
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
  if (input.type === 'condo') {
    checks.push({
      id: 'unit',
      label: 'Unit size',
      value: `${DESIGN.condo.avgUnit} m² average`,
      limit: '≥ 20 m²',
      clause: 'MR55 ข้อ19 (R20)',
      status: 'pass',
    });
  }

  // flags
  if (input.type !== 'office') {
    const eia = t.units >= EIA.units || t.usable >= EIA.usableArea;
    const near = !eia && (t.units >= EIA.units * 0.9 || t.usable >= EIA.usableArea * 0.9);
    checks.push({
      id: 'eia',
      label: eia ? 'EIA required' : near ? 'Close to the EIA threshold' : 'No EIA needed',
      value: `${t.units} ${input.type === 'hotel' ? 'rooms' : 'units'} · ${fmt(t.usable)} m² usable`,
      limit: `EIA if ≥ ${EIA.units} or ≥ ${fmt(EIA.usableArea)} m²`,
      clause: 'MNRE 2561 items 30–31 (R33)',
      status: eia ? 'warn' : near ? 'warn' : 'info',
    });
  } else if (t.deck >= HIGH_RISE_H || t.grossAll >= EXTRA_LARGE_GFA) {
    checks.push({
      id: 'eia',
      label: 'EIA (2025 notice)',
      value: 'high-rise or ≥ 10,000 m² office',
      limit: 'thresholds unverified',
      clause: 'MNRE (ฉบับที่ 2) 2568',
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
