import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Matrix4, Vector3, type BufferGeometry, type Group, type InstancedMesh, type Material, type Mesh, type MeshStandardMaterial } from 'three';
import { EXAMPLE_SITES } from '../data/zones';
import { buildPlot } from '../geo/plot';
import { pointInRing, type LngLat, type XY } from '../geo/local';
import { designObject } from '../map/designMesh';
import { disposeGroup } from '../map/meshes';
import { analyseSite } from './analysis';
import { FLOOR, PARAPET } from './constants';
import { bridgeRingIndices, customElementInstances, elementCorners, generateCustomDesign, sculptable, sculptTierIndices } from './customDesign';
import { CustomBuildingSpecSchema, ELEMENT_KINDS, FACADE_PATTERNS, sanitizeCustomSpec, sculptOf, type CustomBuildingSpec } from './customSpec';
import { CUSTOM_PRESETS, SCULPTED_FIXTURES } from './customSpec.fixtures';
import type { Design } from './designs';
import { buildEnvelope, clipAbove, heightAt, pathsArea, ringsToPaths } from './envelope';
import { differenceD, FillRule, intersectD } from 'clipper2-ts';
import { DECK_MAX } from './designs';
import { DEFAULT_TOGGLES, type BuildingType, type EdgeSpec, type SiteInput } from './types';

const road = (W: number): EdgeSpec => ({ kind: 'road', roadWidth: W, isPublic: true, roadName: 'Rd', roadKey: 'r' });
const priv: EdgeSpec = { kind: 'private' };

/** An example site as the app sees it: the plot in local metres (CCW) with the road on its first edge. */
function example(id: string, roadWidth: number, station: number): (type: BuildingType) => SiteInput {
  const ll = EXAMPLE_SITES.find((s) => s.id === id)!.plot! as LngLat[];
  const g = buildPlot(ll);
  const p0 = g.frame.toXY(ll[0]);
  const p1 = g.frame.toXY(ll[1]);
  const at = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
  const edges = g.xy.map((a, i) => {
    const b = g.xy[(i + 1) % g.xy.length];
    return (at(a, p0) && at(b, p1)) || (at(a, p1) && at(b, p0)) ? road(roadWidth) : priv;
  });
  return (type) => ({ plot: g.xy, edges, zone: 'ย.7', stationDistance: station, type, toggles: { ...DEFAULT_TOGGLES } });
}

const SITES: Record<string, (type: BuildingType) => SiteInput> = {
  // Sukhumvit (wide trunk road), ~250 m from BTS Bearing: high-rise, no use caps
  bearing: example('bearing', 40, 250),
  // Chaloem Phrakiat R.9 Rd (W 24 m), ~680 m from MRT Si Udom: high-rise, residential capped at 10,000 m²
  chaloem: example('chaloem-r9', 24, 680),
  // Soi Sam Thahan (W 6 m), ~560 m from BTS On Nut: mid-rise only, hotel ≤ 50 rooms, office ≤ 1,000 m²
  samthahan: example('sam-thahan', 6, 560),
  // 20,000 m² plot on a 30 m road near a station: towers and clusters
  giant: (type) => ({
    plot: [
      [0, 0],
      [160, 0],
      [160, 125],
      [0, 125],
    ],
    edges: [road(30), priv, priv, priv],
    zone: 'ย.7',
    stationDistance: 300,
    type,
    toggles: { ...DEFAULT_TOGGLES },
  }),
};

/** Generate as the app does: the analysis and envelopes of whatever type the UI has selected (condo by default). */
function run(site: string, spec: CustomBuildingSpec, uiType: BuildingType = 'condo') {
  const input = SITES[site](uiType);
  const a = analyseSite(input);
  const B = buildEnvelope(input, a, 'B');
  const C = buildEnvelope(input, a, 'C');
  return generateCustomDesign(input, a, B, C, spec);
}

const preset = (id: string) => structuredClone(CUSTOM_PRESETS.find((p) => p.id === id)!.spec);
const variant = (id: string, edit: (s: CustomBuildingSpec) => void) => {
  const s = preset(id);
  edit(s);
  return sanitizeCustomSpec(s);
};

const MUST_PASS = ['setbacks', 'plane', 'far', 'osr', 'planted', 'land', 'floor-open', 'parking', 'fireroad', 'r10', 'r11', 'roofpad'];

function reconcile(d: Design) {
  const t = d.totals!;
  const sum = d.floors.reduce((s, f) => s + f.area, 0);
  expect(Math.abs(sum - t.grossAll)).toBeLessThan(0.5);
  expect(Math.abs(t.mainGross + t.parkingGross + t.lobbyGross + t.retailGross - t.grossAll)).toBeLessThan(0.5);
  expect(Math.abs(t.net + t.core - t.mainGross)).toBeLessThan(0.5);
  for (const f of d.floors) {
    expect(Math.abs(f.mainArea + f.retailArea + f.parkingArea + f.lobbyArea - f.area)).toBeLessThan(0.5);
    // the stated area is the geometry's area
    expect(Math.abs(pathsArea(ringsToPaths(f.rings)) - f.area)).toBeLessThan(0.5);
    for (const k of ['mainArea', 'retailArea', 'parkingArea', 'lobbyArea'] as const) expect(f[k]).toBeGreaterThanOrEqual(-1e-6);
  }
  for (let i = 1; i < d.floors.length; i++) expect(Math.abs(d.floors[i].z0 - d.floors[i - 1].z1)).toBeLessThan(1e-6);
  for (const v of Object.values(t)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  for (const id of MUST_PASS) {
    const c = d.checks.find((x) => x.id === id);
    if (c) expect(`${id}: ${c.status}`).not.toBe(`${id}: fail`);
  }
}

/** Floor-to-floor heights follow the brief: its ground floor, 3.0 m parking floors, its typical floor. */
function heights(d: Design, spec: CustomBuildingSpec) {
  const h = (i: number) => d.floors[i].z1 - d.floors[i].z0;
  expect(h(0)).toBeCloseTo(Math.max(spec.program.groundFloorHeight, 3.5), 6);
  for (let i = 1; i < d.floors.length; i++) {
    const f = d.floors[i];
    if (f.use === 'parking') expect(h(i)).toBeCloseTo(FLOOR.parking, 6);
    else expect([FLOOR.parking, spec.program.typicalFloorHeight].some((x) => Math.abs(x - h(i)) < 1e-6)).toBe(true);
    if (f.use === 'main' && f.parkingArea < 0.5) expect(h(i)).toBeCloseTo(spec.program.typicalFloorHeight, 6);
  }
}

describe('custom design: the four presets on every test site', () => {
  for (const site of Object.keys(SITES))
    for (const p of CUSTOM_PRESETS)
      it(`${p.id} on ${site}`, () => {
        const d = run(site, p.spec);
        expect(d.id).toBe('custom');
        expect(d.name).toBe(p.spec.name);
        expect(d.tagline).toBe(p.spec.tagline);
        expect(d.customSpec).toEqual(p.spec);
        expect(d.unitLabel).toBe(p.spec.program.unitLabel);
        expect(d.notes[0]).toBe(p.spec.rationale);
        expect(d.feasible, d.reason).toBe(true);
        reconcile(d);
        heights(d, p.spec);
        const t = d.totals!;
        if (p.spec.legalBasis === 'office') {
          expect(t.units).toBe(0);
          expect(t.retailGross).toBe(0);
        } else expect(t.units).toBe(Math.floor((t.mainGross * p.spec.program.netToGross) / p.spec.program.avgUnitArea + 1e-9));
        if (p.spec.massing.maxStoreys != null) expect(d.floors.length).toBeLessThanOrEqual(p.spec.massing.maxStoreys);
        // the checks are the standard ones for the spec's legal basis
        for (const id of ['far', 'use', 'osr', 'setbacks', 'plane', 'parking', 'storeys']) expect(d.checks.some((c) => c.id === id), id).toBe(true);
        if (d.regime === 'C') for (const id of ['fireroad', 'planted', 'r10', 'r11']) expect(d.checks.some((c) => c.id === id), id).toBe(true);
        if (d.regime === 'C' && t.deck >= 23) expect(d.checks.find((c) => c.id === 'roofpad')?.status).toBe('pass');
        expect(t.parkingSupplied).toBeGreaterThanOrEqual(t.parkingRequired);
        // ground-floor shops sit on the street side only, never above the ground floor
        for (const f of d.floors.slice(1)) expect(f.retailArea).toBe(0);
      });
});

describe('custom design: programme and massing rules', () => {
  it('is deterministic', () => {
    const a = run('bearing', preset('biophilic-skybridge'));
    const b = run('bearing', preset('biophilic-skybridge'));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('re-analyses the site for the spec legal basis, whatever type the UI had selected', () => {
    const spec = preset('tropical-wellness');
    const fromCondo = run('chaloem', spec, 'condo');
    const fromHotel = run('chaloem', spec, 'hotel');
    expect(JSON.stringify(fromCondo)).toBe(JSON.stringify(fromHotel));
    expect(fromCondo.checks.find((c) => c.id === 'use')!.label).toMatch(/hotel|room/i);
  });

  it('mid-tower sky garden: one floor 55–65% up the tower steps back from the street face', () => {
    for (const site of ['bearing', 'chaloem', 'giant']) {
      const d = run(site, preset('tropical-wellness'));
      const sky = d.floors.filter((f) => f.skyGarden);
      expect(sky.length).toBe(1);
      const i = d.floors.indexOf(sky[0]);
      expect(sky[0].part).toBe('tower');
      // a ledge: the floor below is bigger and the floor above is bigger again
      expect(d.floors[i - 1].area - sky[0].area).toBeGreaterThan(20);
      expect(d.floors[i + 1].area).toBeGreaterThan(sky[0].area);
      const tower = d.floors.filter((f) => f.part === 'tower');
      const tallest = site === 'giant' ? Math.max(...d.notes.join(' ').match(/(\d+) \/ (\d+) floors/)!.slice(1, 3).map(Number)) : tower.length;
      const j = sky[0].level - tower[0].level;
      expect((j + 0.5) / tallest).toBeGreaterThan(0.5);
      expect((j + 0.5) / tallest).toBeLessThan(0.7);
      expect(d.notes.some((n) => /sky garden on floor/.test(n))).toBe(true);
    }
  });

  it('no sky garden below 10 tower floors, with a note saying why', () => {
    const d = run('samthahan', preset('tropical-wellness'));
    expect(d.floors.some((f) => f.skyGarden)).toBe(false);
    expect(d.notes.some((n) => /No mid-tower sky garden/.test(n))).toBe(true);
  });

  it('terraced ziggurat: the top floors step back 2.5–3 m per tier from the road face, under the storey cap', () => {
    for (const site of ['bearing', 'chaloem', 'samthahan', 'giant']) {
      const d = run(site, preset('coliving-lofts'));
      expect(d.floors.length).toBeLessThanOrEqual(12);
      const top = d.floors.slice(-3);
      // strictly shrinking tiers, each at least a 2.5 m strip of the plate narrower
      expect(top[0].area).toBeLessThan(d.floors[d.floors.length - 4].area - 1);
      expect(top[1].area).toBeLessThan(top[0].area - 1);
      expect(top[2].area).toBeLessThan(top[1].area - 1);
      expect(d.notes.some((n) => /Terraced ziggurat: the top \d floors step back/.test(n))).toBe(true);
      if (d.regime === 'C') expect(d.checks.find((c) => c.id === 'roofpad')?.status).not.toBe('fail');
    }
  });

  it('maxStoreys caps the total number of floors', () => {
    for (const site of ['bearing', 'giant']) {
      const d = run(site, variant('tropical-wellness', (s) => (s.massing.maxStoreys = 9)));
      expect(d.feasible).toBe(true);
      expect(d.floors.length).toBeLessThanOrEqual(9);
      expect(d.checks.find((c) => c.id === 'max-storeys')?.status).toBe('pass');
      reconcile(d);
    }
  });

  it('stricterParkingPerSqm: required bays = max(statutory, developer target), named in the basis', () => {
    for (const site of ['bearing', 'chaloem', 'giant']) {
      const d = run(site, preset('signature-hq'));
      const t = d.totals!;
      const target = Math.ceil((t.mainGross + t.lobbyGross + t.retailGross) / 50 - 1e-9);
      expect(t.parkingRequired).toBe(Math.max(target, Math.ceil(t.mainGross / 60 - 1e-9)));
      expect(t.parkingBasis).toMatch(/developer target 1 per 50 m²/);
      expect(t.parkingSupplied).toBeGreaterThanOrEqual(t.parkingRequired);
    }
    const strict = run('bearing', variant('biophilic-skybridge', (s) => (s.program.stricterParkingPerSqm = 45)));
    const t = strict.totals!;
    expect(t.parkingRequired).toBeGreaterThanOrEqual(Math.ceil((t.mainGross + t.lobbyGross + t.retailGross) / 45 - 1e-9));
    reconcile(strict);
  });

  it('street-front shops: ground floor only, ≤ 18 m deep along the street, parked at 1 per 60 m²', () => {
    const d = run('bearing', preset('coliving-lofts'));
    const t = d.totals!;
    expect(t.retailGross).toBeGreaterThan(100);
    expect(d.floors[0].retailArea).toBeCloseTo(t.retailGross, 6);
    expect(t.parkingBasis).toMatch(/shops|1 per 120/);
    expect(d.checks.find((c) => c.id === 'use-retail')?.status).toBe('pass');
  });

  it('sky-bridge: twin towers on the giant plot get an enclosed 2-storey link 6–36 m long, counted in the GFA', () => {
    const d = run('giant', preset('biophilic-skybridge'));
    const bridged = d.floors.filter((f) => bridgeRingIndices(f).length === 1);
    expect(bridged.length).toBe(2);
    expect(bridged[1].level).toBe(bridged[0].level + 1);
    for (const f of bridged) {
      const r = f.rings[bridgeRingIndices(f)[0]];
      const A = pathsArea(ringsToPaths([r]));
      expect(A).toBeGreaterThan(7 * 6 * 0.6);
      expect(A).toBeLessThan(7 * 36 * 1.4);
      expect(f.rings.length).toBe(3);
    }
    expect(d.notes.some((n) => /Sky-bridge: an enclosed, glazed 2-storey link/.test(n))).toBe(true);
    // the bridge floors sit 60–80% up the shorter tower
    const nums = d.notes.join(' ').match(/(\d+) \/ (\d+) floors/)!.slice(1, 3).map(Number);
    const towerBase = d.floors.find((f) => f.part === 'tower')!.level;
    const pos = (bridged[0].level - towerBase) / Math.min(...nums);
    expect(pos).toBeGreaterThan(0.55);
    expect(pos).toBeLessThan(0.8);
    reconcile(d);
  });

  it('a single tower notes why there is no sky-bridge', () => {
    const d = run('bearing', preset('signature-hq'));
    expect(d.floors.some((f) => bridgeRingIndices(f).length)).toBe(false);
    expect(d.notes.some((n) => /No sky-bridge/.test(n))).toBe(true);
  });

  it("preferredRegime 'C' where high-rise is not allowed falls back to a mid-rise with a note", () => {
    const d = run('samthahan', variant('tropical-wellness', (s) => (s.massing.preferredRegime = 'C')));
    expect(d.regime).toBe('B');
    expect(d.feasible).toBe(true);
    expect(d.notes.some((n) => /regime C isn't allowed here/.test(n))).toBe(true);
    expect(d.totals!.deck).toBeLessThan(23);
    // hotel without a station or a 16 m road: ≤ 50 keys
    expect(d.totals!.units).toBeLessThanOrEqual(50);
  });

  it("preferredRegime 'B' keeps the design below 23 m even where high-rise would build more", () => {
    const d = run('bearing', variant('coliving-lofts', (s) => (s.massing.preferredRegime = 'B')));
    expect(d.regime).toBe('B');
    expect(d.totals!.deck).toBeLessThan(23);
    expect(d.totals!.grossAll).toBeLessThan(10000);
  });

  it('courtyard-u: upper floors wrap a court open to the street', () => {
    for (const site of ['bearing', 'giant']) {
      const d = run(site, variant('biophilic-skybridge', (s) => (s.massing.style = 'courtyard-u')));
      expect(d.feasible).toBe(true);
      expect(d.regime).toBe('B');
      expect(d.notes.some((n) => /U-shaped courtyard open to the street/.test(n))).toBe(true);
      const top = d.floors[d.floors.length - 1];
      expect(top.area).toBeLessThan(0.85 * d.floors[0].area);
      reconcile(d);
    }
  });

  it('tower-podium and sculpted-step on a high-rise site; sculpted bands step in from the street face', () => {
    const t = run('bearing', variant('biophilic-skybridge', (s) => (s.massing.style = 'tower-podium')));
    expect(t.regime).toBe('C');
    expect(t.floors.some((f) => f.part === 'tower')).toBe(true);
    const s = run('giant', preset('biophilic-skybridge'));
    expect(s.notes.some((n) => /Sculpted steps: bands of 4–5 floors/.test(n))).toBe(true);
    reconcile(t);
    reconcile(s);
  });

  it('a capped office on a big plot stands as a tower on a street-front podium parcel', () => {
    const d = run('giant', preset('signature-hq'));
    expect(d.regime).toBe('C');
    expect(d.floors.some((f) => f.part === 'tower')).toBe(true);
    expect(d.totals!.gfa).toBeLessThanOrEqual(10000.5);
    expect(d.notes.some((n) => /Capped programme on a large footprint/.test(n))).toBe(true);
  });

  it('a plot with no buildable footprint is infeasible with a reason, never a throw', () => {
    const input: SiteInput = {
      plot: [
        [0, 0],
        [6, 0],
        [6, 6],
        [0, 6],
      ],
      edges: [road(8), priv, priv, priv],
      zone: 'ย.7',
      stationDistance: null,
      type: 'condo',
      toggles: { ...DEFAULT_TOGGLES },
    };
    const a = analyseSite(input);
    for (const p of CUSTOM_PRESETS) {
      const d = generateCustomDesign(input, a, buildEnvelope(input, a, 'B'), buildEnvelope(input, a, 'C'), p.spec);
      expect(d.feasible).toBe(false);
      expect(d.reason).toBeTruthy();
      expect(d.id).toBe('custom');
      expect(d.customSpec).toEqual(p.spec);
    }
  });
});

// ------------------------------------------------------------------------------------------- 3D model

// designObject paints facade textures on a 2D canvas: a no-op canvas stands in for it under bun:test (as in robustness).
const g = globalThis as { document?: unknown };
let hadDocument = false;
/** Canvases the stand-in document has made: the facade painter's cache shows up here. */
let canvases = 0;
beforeAll(() => {
  hadDocument = 'document' in g;
  if (hadDocument) return;
  const ctx = new Proxy(
    {},
    {
      get: (_t, k) =>
        k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern'
          ? () => ({ addColorStop() {} })
          : k === 'measureText'
            ? () => ({ width: 10 })
            : k === 'getImageData'
              ? () => ({ data: new Uint8ClampedArray(4) })
              : () => {},
      set: () => true,
    },
  );
  g.document = {
    createElement: () => {
      canvases++;
      return { width: 0, height: 0, getContext: () => ctx };
    },
  };
});
afterAll(() => {
  if (!hadDocument) delete g.document;
});

/** How far `p` lies outside the plot (0 on or inside it). */
function beyond(p: XY, plot: XY[]) {
  if (pointInRing(p, plot)) return 0;
  let d = Infinity;
  for (let k = 0; k < plot.length; k++) {
    const a = plot[k];
    const b = plot[(k + 1) % plot.length];
    const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L2));
    d = Math.min(d, Math.hypot(p[0] - a[0] - t * (b[0] - a[0]), p[1] - a[1] - t * (b[1] - a[1])));
  }
  return d;
}

/** Vertex counts, non-finite coordinates, and how far built (merged) and planted (instanced) geometry reaches. */
function meshStats(o: Group, plot: XY[]) {
  let merged = 0;
  let instanced = 0;
  let bad = 0;
  let builtTop = -Infinity;
  let plantTop = -Infinity;
  let off = 0;
  const m = new Matrix4();
  const v = new Vector3();
  o.updateMatrixWorld(true);
  o.traverse((c) => {
    const mesh = c as Mesh;
    if (!mesh.isMesh) return;
    const pos = (mesh.geometry as BufferGeometry).getAttribute('position');
    if (!pos) return;
    const inst = (c as InstancedMesh).isInstancedMesh ? (c as InstancedMesh) : null;
    for (let i = 0; i < (inst ? inst.count : 1); i++) {
      if (inst) inst.getMatrixAt(i, m).premultiply(c.matrixWorld);
      else m.copy(c.matrixWorld);
      for (let j = 0; j < pos.count; j++) {
        v.fromBufferAttribute(pos, j).applyMatrix4(m);
        if (!Number.isFinite(v.x + v.y + v.z)) {
          bad++;
          continue;
        }
        off = Math.max(off, beyond([v.x, v.y], plot));
        if (inst) plantTop = Math.max(plantTop, v.z);
        else builtTop = Math.max(builtTop, v.z);
      }
    }
    if (inst) instanced += pos.count * inst.count;
    else merged += pos.count;
  });
  return { merged, instanced, bad, builtTop, plantTop, off };
}

const materialsOf = (o: Group) => {
  const out = new Set<Material>();
  o.traverse((c) => {
    const m = (c as Mesh).material as Material | Material[] | undefined;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) out.add(x);
  });
  return [...out];
};
/** The facades painted for this design: textured, emissive, and not from the shared material cache. */
const facadesOf = (o: Group) => materialsOf(o).filter((m): m is MeshStandardMaterial => !m.userData.shared && !!(m as MeshStandardMaterial).emissiveMap);

describe('custom design: 3D model', () => {
  for (const site of Object.keys(SITES))
    for (const p of CUSTOM_PRESETS)
      it(`${p.id} on ${site}: finite, bounded, on the plot and under the roof envelope`, () => {
        const d = run(site, p.spec);
        const input = SITES[site](p.spec.legalBasis);
        const o = designObject(d, p.spec.legalBasis, input.plot);
        const s = meshStats(o, input.plot);
        expect(s.bad).toBe(0);
        expect(s.merged).toBeGreaterThan(100);
        expect(s.merged).toBeLessThan(160000);
        expect(s.instanced).toBeLessThan(200000);
        // nothing crosses the plot line: balconies, awnings, portals, crowns and planting included
        expect(s.off).toBeLessThan(0.01);
        // crowns, pavilions, pools, bars, courts and roof planting: within 1.45 m of the top roof deck (float32: 1 mm)
        const top = Math.max(...d.floors.map((f) => f.z1));
        expect(s.builtTop).toBeLessThanOrEqual(top + 1.45 + 1e-3);
        // so are the trees on decks and terraces (trees on the ground may outgrow a low building)
        if (top > 12) expect(s.plantTop).toBeLessThanOrEqual(top + 1.45 + 1e-3);
      });

  it('facades are painted per design and freed by disposeGroup; the shared materials survive', () => {
    const spec = preset('tropical-wellness');
    const d = run('bearing', spec);
    const plot = SITES.bearing(spec.legalBasis).plot;
    const a = designObject(d, spec.legalBasis, plot);
    const n = canvases;
    const b = designObject(d, spec.legalBasis, plot);
    // the same look paints nothing new: both designs' textures draw the cached canvases
    if (!hadDocument) expect(canvases).toBe(n);
    const fa = facadesOf(a);
    const fb = facadesOf(b);
    expect(fa.length).toBeGreaterThanOrEqual(2);
    expect(fb.length).toBe(fa.length);
    fa.forEach((m, i) => {
      expect(fb[i]).not.toBe(m);
      expect(fb[i].map).not.toBe(m.map);
      expect(fb[i].map!.image).toBe(m.map!.image);
    });
    const mats = materialsOf(a);
    const own = mats.filter((m) => !m.userData.shared);
    const shared = mats.filter((m) => m.userData.shared);
    const textures = fa.flatMap((m) => [m.map!, m.roughnessMap!, m.emissiveMap!]);
    expect(textures.every((t) => !t.userData.shared)).toBe(true);
    const freed = new Set<object>();
    for (const m of mats) m.addEventListener('dispose', () => freed.add(m));
    for (const t of textures) t.addEventListener('dispose', () => freed.add(t));
    disposeGroup(a);
    for (const x of [...own, ...textures]) expect(freed.has(x)).toBe(true);
    for (const m of shared) expect(freed.has(m)).toBe(false);
  });

  it('keeps the most recently painted facades (24 sets) and repaints one only once it has dropped out', () => {
    if (hadDocument) return;
    const spec = preset('coliving-lofts');
    const d = run('samthahan', spec);
    const plot = SITES.samthahan(spec.legalBasis).plot;
    // primaryHex is pure look: the same massing in another colourway
    const draw = (i: number) => {
      const look = variant('coliving-lofts', (s) => {
        s.facade.primaryHex = `#${(0x203040 + 0x020202 * i).toString(16)}`;
      });
      designObject({ ...d, customSpec: look }, spec.legalBasis, plot);
    };
    draw(0);
    let n = canvases;
    draw(0);
    expect(canvases).toBe(n);
    for (let i = 1; i <= 24; i++) draw(i);
    n = canvases;
    draw(24);
    expect(canvases).toBe(n);
    draw(0);
    expect(canvases).toBeGreaterThan(n);
  });
});

// ------------------------------------------------------------------------------------------- sculpting & elements

/** The site's envelopes for a design's regime, as the engine built them. */
function envFor(site: string, spec: CustomBuildingSpec, regime: 'B' | 'C') {
  const input = SITES[site](spec.legalBasis);
  const a = analyseSite(input);
  return { input, env: buildEnvelope(input, a, regime) };
}

/** Independent legality of every floor: inside the setback footprint and the ground floor, under the 2 : 1 plane. */
function legalPlates(site: string, d: Design, spec: CustomBuildingSpec) {
  const { env } = envFor(site, spec, d.regime);
  const fp = ringsToPaths(env.footprint);
  const ground = ringsToPaths(d.floors[0].rings);
  const planes = env.planes.filter((pl) => pl.kind === 'plane');
  for (const f of d.floors) {
    const ps = ringsToPaths(f.rings);
    expect(pathsArea(differenceD(ps, fp, FillRule.NonZero, 3))).toBeLessThan(0.5);
    if (f.level > 1) expect(pathsArea(differenceD(ps, ground, FillRule.NonZero, 3))).toBeLessThan(0.5);
    expect(pathsArea(differenceD(ps, clipAbove(ps, planes, f.z1 + PARAPET), FillRule.NonZero, 3))).toBeLessThan(0.5);
    for (const r of f.rings) for (const v of r) expect(heightAt(planes, v) - (f.z1 + PARAPET)).toBeGreaterThan(-0.02);
  }
}

const sculpted = (id: string, edit: (s: CustomBuildingSpec) => void) => variant(id, edit);
/** Generous per-test timeout: these build many designs and meshes, and the suite runs files in parallel. */
const SLOW = 120_000;

describe('custom design: parametric sculpting', () => {
  const CASES: [string, (s: CustomBuildingSpec) => void][] = [
    ['twist', (s) => (s.massing.twistPerFloorDeg = 3)],
    ['strong twist', (s) => (s.massing.twistPerFloorDeg = 12)],
    ['taper', (s) => (s.massing.taperTopRatio = 0.55)],
    ['flare', (s) => (s.massing.taperTopRatio = 1.15)],
    ['chamfer', (s) => (s.massing.cornerChamferM = 6)],
    [
      'tiers',
      (s) =>
        (s.massing.tiers = [
          { fromFrac: 0.3, toFrac: 0.5, scaleX: 0.7, scaleY: 0.8, offsetXFrac: 0, offsetYFrac: 0, rotationDeg: 0, skyGarden: true, facadeHex: '#aa7733' },
          { fromFrac: 0.7, toFrac: 1, scaleX: 1.25, scaleY: 1, offsetXFrac: 0.35, offsetYFrac: -0.2, rotationDeg: 20, skyGarden: false, facadeHex: null },
        ]),
    ],
    [
      'everything',
      (s) => {
        s.massing.twistPerFloorDeg = -4;
        s.massing.taperTopRatio = 0.7;
        s.massing.cornerChamferM = 3;
        s.massing.tiers = [{ fromFrac: 0.4, toFrac: 0.6, scaleX: 1.2, scaleY: 0.6, offsetXFrac: -0.3, offsetYFrac: 0.3, rotationDeg: -30, skyGarden: true, facadeHex: '#123456' }];
      },
    ],
  ];
  for (const site of Object.keys(SITES))
    for (const [name, edit] of CASES)
      it(`${name} on ${site}: feasible, inside the setbacks and the 2 : 1 plane, areas reconciled`, () => {
        for (const base of ['tropical-wellness', 'coliving-lofts']) {
          const spec = sculpted(base, edit);
          const d = run(site, spec);
          expect(d.feasible, d.reason).toBe(true);
          reconcile(d);
          legalPlates(site, d, spec);
          heights(d, spec);
          const note = d.notes.find((n) => /^Sculpted massing|^Sculpting skipped/.test(n));
          // every case here sculpts (none needs the fallback)
          expect(note).toMatch(/^Sculpted massing/);
          // the plain design under the same brief: sculpting never changes the floor count or the heights
          const plain = run(site, preset(base));
          {
            expect(d.floors.length).toBe(plain.floors.length);
            d.floors.forEach((f, i) => expect(f.z1).toBeCloseTo(plain.floors[i].z1, 6));
            // something actually changed shape (a flare may find the plates already filling the legal envelope)
            if (name !== 'flare') expect(d.floors.some((f, i) => JSON.stringify(f.rings) !== JSON.stringify(plain.floors[i].rings))).toBe(true);
            // the ground floor and podium never move
            d.floors.forEach((f, i) => {
              if (!sculptable(plain.floors[i])) expect(f.rings).toEqual(plain.floors[i].rings);
            });
          }
        }
      }, SLOW);

  it('a twist rotates successive floors progressively about the tower axis', () => {
    const spec = sculpted('signature-hq', (s) => (s.massing.twistPerFloorDeg = 2));
    const d = run('bearing', spec);
    expect(d.notes.some((n) => /2° twist per floor/.test(n))).toBe(true);
    const tower = d.floors.filter(sculptable);
    // the longest edge's bearing turns by about 2° a floor (until the envelope clips it)
    const bearing = (r: XY[]) => {
      let best = 0;
      let ang = 0;
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L > best) [best, ang] = [L, Math.atan2(b[1] - a[1], b[0] - a[0])];
      }
      return ang;
    };
    const turn = (bearing(tower[3].rings[0]) - bearing(tower[0].rings[0])) * (180 / Math.PI);
    const wrapped = ((turn % 180) + 270) % 180 - 90;
    expect(Math.abs(Math.abs(wrapped) - 6)).toBeLessThan(1.5);
  }, SLOW);

  it('taper shrinks the top plates; tiers mark their floors and open a sky garden', () => {
    const t = run('bearing', sculpted('signature-hq', (s) => (s.massing.taperTopRatio = 0.6)));
    const plain = run('bearing', preset('signature-hq'));
    const top = t.floors.length - 1;
    expect(t.floors[top].area).toBeLessThan(0.7 * plain.floors[top].area);
    expect(t.totals!.gfa).toBeLessThan(plain.totals!.gfa);
    const fx = SCULPTED_FIXTURES.find((f) => f.id === 'jenga-skyboxes')!.spec;
    const d = run('giant', fx);
    expect(d.feasible, d.reason).toBe(true);
    const idx = sculptTierIndices(d.floors, d.customSpec!);
    expect(new Set(idx.filter((i) => i >= 0)).size).toBe(3);
    // every sculptable floor in a tier, none of the podium
    d.floors.forEach((f, i) => {
      if (!sculptable(f)) expect(idx[i]).toBe(-1);
    });
    expect(d.floors.filter((f) => f.skyGarden).length).toBeGreaterThanOrEqual(1);
    reconcile(d);
    legalPlates('giant', d, fx);
  }, SLOW);

  it('towerCount: a single monolith or twin towers on the giant plot', () => {
    const one = run('giant', sculpted('biophilic-skybridge', (s) => ((s.massing.towerCount = 1), (s.massing.style = 'tower-podium'))));
    expect(one.feasible).toBe(true);
    expect(one.notes.some((n) => /Twin towers|-tower cluster/.test(n))).toBe(false);
    expect(one.notes.some((n) => /^Tower of \d+ floors/.test(n))).toBe(true);
    const two = run('giant', sculpted('tropical-wellness', (s) => (s.massing.towerCount = 2)));
    expect(two.feasible).toBe(true);
    expect(two.notes.some((n) => /^Twin towers/.test(n))).toBe(true);
    reconcile(one);
    reconcile(two);
    // a small plot cannot take twins: a note says so
    const tight = run('bearing', sculpted('tropical-wellness', (s) => (s.massing.towerCount = 3)));
    expect(tight.notes.some((n) => /The brief asks for 3 towers/.test(n))).toBe(true);
  }, SLOW);

  it('is deterministic and stays backward compatible with specs that predate the sculpting fields', () => {
    const fx = SCULPTED_FIXTURES[0].spec;
    expect(JSON.stringify(run('chaloem', fx))).toBe(JSON.stringify(run('chaloem', fx)));
    // an old spec (no sculpting, materials or elements) parses with neutral defaults and builds what it always built
    const old = structuredClone(CUSTOM_PRESETS[2].spec) as Record<string, any>;
    for (const k of ['twistPerFloorDeg', 'taperTopRatio', 'cornerChamferM', 'towerCount', 'tiers']) delete old.massing[k];
    for (const k of ['pattern', 'podiumHex', 'glassHex', 'glassOpacity', 'slabEdgeHex']) delete old.facade[k];
    delete old.customElements;
    const s = sanitizeCustomSpec(old);
    expect(sculptOf(s)).toEqual({ twistPerFloorDeg: 0, taperTopRatio: 1, cornerChamferM: 0, towerCount: null, tiers: [] });
    expect(s.facade.pattern).toBe('standard');
    expect(s.facade.glassOpacity).toBe(0.78);
    expect(s.customElements).toEqual([]);
    expect(JSON.stringify(run('bearing', s).floors)).toBe(JSON.stringify(run('bearing', CUSTOM_PRESETS[2].spec).floors));
  }, SLOW);

  it('the sanitizer clamps wild values instead of rejecting the spec', () => {
    const s = sanitizeCustomSpec({
      ...structuredClone(CUSTOM_PRESETS[0].spec),
      massing: { ...CUSTOM_PRESETS[0].spec.massing, twistPerFloorDeg: 90, taperTopRatio: 0.1, cornerChamferM: 50, towerCount: 9, tiers: Array.from({ length: 9 }, () => ({ fromFrac: 0.9, toFrac: 0.2, scaleX: 3, rotationDeg: 400, facadeHex: 'red' })) },
      facade: { ...CUSTOM_PRESETS[0].spec.facade, glassOpacity: 2, glassHex: 'nope', podiumHex: '#ABCDEF' },
      customElements: [{ id: 'A b!', kind: 'warp-drive', widthM: 900, repeatCount: 50 }, { id: 'a-b' }, {}],
    });
    expect(sculptOf(s)).toMatchObject({ twistPerFloorDeg: 12, taperTopRatio: 0.45, cornerChamferM: 8, towerCount: 4 });
    expect(s.massing.tiers!.length).toBe(6);
    expect(s.massing.tiers![0]).toMatchObject({ fromFrac: 0.2, toFrac: 0.9, scaleX: 1.25, rotationDeg: 45, facadeHex: null });
    expect(s.facade).toMatchObject({ glassOpacity: 0.95, glassHex: null, podiumHex: '#abcdef' });
    const ids = s.customElements!.map((e) => e.id);
    expect(new Set(ids).size).toBe(3);
    expect(s.customElements![0]).toMatchObject({ kind: 'box', widthM: 40, repeatCount: 12 });
    expect(CustomBuildingSpecSchema.safeParse(s).success).toBe(true);
  }, SLOW);
});

describe('custom design: freeform elements', () => {
  it('fits every element on the plot / inside the footprint, under the 2 : 1 plane and the 23 m cap', () => {
    for (const site of Object.keys(SITES)) {
      const spec = SCULPTED_FIXTURES[0].spec;
      const d = run(site, spec);
      expect(d.feasible, d.reason).toBe(true);
      expect(d.notes.some((n) => /^Custom elements: \d+ of 15 placed/.test(n))).toBe(true);
      const kept = d.customSpec!.customElements!;
      expect(kept.length).toBeGreaterThan(0);
      const { input, env } = envFor(site, spec, d.regime);
      const planes = env.planes.filter((pl) => pl.kind === 'plane');
      const plot = ringsToPaths([input.plot]);
      const footprint = ringsToPaths(env.footprint);
      const ground = intersectD(ringsToPaths(d.floors[0].rings), footprint, FillRule.NonZero, 3);
      const inst = customElementInstances(d);
      expect(inst.length).toBe(kept.reduce((s, e) => s + e.repeatCount, 0));
      for (const e of inst) {
        const ring = elementCorners(e);
        const isLandscapeGround = e.anchor === 'ground' && (e.kind === 'water-pool' || e.kind === 'tree-grove');
        const region = e.anchor === 'ground' ? (isLandscapeGround ? plot : footprint) : ground;
        expect(pathsArea(differenceD(ringsToPaths([ring]), region, FillRule.NonZero, 3)), e.id).toBeLessThan(0.02);
        for (const p of ring) expect(e.z0 + e.h, e.id).toBeLessThanOrEqual(heightAt(planes, p) + 1e-6);
        if (d.regime === 'B') expect(e.z0 + e.h).toBeLessThan(DECK_MAX + 1e-6);
        expect(e.z0).toBeGreaterThanOrEqual(0);
        expect([e.w, e.d, e.h, ...e.c].every(Number.isFinite)).toBe(true);
      }
      // the fitted spec is stable: fitting it again changes nothing
      const again = run(site, d.customSpec!);
      expect(again.customSpec!.customElements).toEqual(kept);
    }
  }, SLOW);

  it('anchors: roof items sit on the top deck, podium items on the podium roof, ground items on the ground', () => {
    const d = run('bearing', SCULPTED_FIXTURES[0].spec);
    const top = Math.max(...d.floors.map((f) => f.z1));
    const podium = Math.max(...d.floors.filter((f) => f.part === 'podium').map((f) => f.z1));
    for (const e of customElementInstances(d)) {
      if (e.anchor === 'roof') expect(e.z0).toBeCloseTo(top, 6);
      if (e.anchor === 'podium') expect(e.z0).toBeCloseTo(podium, 6);
      if (e.anchor === 'ground') expect(e.z0).toBe(0);
    }
    // a radial ring spreads its copies around the centre; a row lines them up
    const ring = customElementInstances(d).filter((e) => e.id === 'palm-ring');
    const row = customElementInstances(d).filter((e) => e.id === 'colonnade');
    expect(ring.length).toBe(6);
    expect(row.length).toBe(8);
    const cx = ring.reduce((s, e) => s + e.c[0], 0) / ring.length;
    const cy = ring.reduce((s, e) => s + e.c[1], 0) / ring.length;
    const radii = ring.map((e) => Math.hypot(e.c[0] - cx, e.c[1] - cy));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1e-6);
  }, SLOW);

  it('drops an element with no legal room and says so; a too-tall spire is trimmed under the plane', () => {
    const spec = sanitizeCustomSpec({
      ...structuredClone(CUSTOM_PRESETS[2].spec),
      massing: { ...CUSTOM_PRESETS[2].spec.massing, preferredRegime: 'B', maxStoreys: 4 },
      customElements: [
        { id: 'giant-box', kind: 'box', anchor: 'roof', widthM: 40, depthM: 40, heightM: 35, zOffsetM: 24 },
        { id: 'tall-spire', kind: 'spire', anchor: 'roof', widthM: 2, depthM: 2, heightM: 35 },
      ],
    });
    const d = run('samthahan', spec);
    expect(d.regime).toBe('B');
    const kept = d.customSpec!.customElements!;
    expect(kept.map((e) => e.id)).toEqual(['tall-spire']);
    expect(kept[0].heightM).toBeLessThan(35);
    expect(d.notes.some((n) => /'giant-box' dropped/.test(n) && /'tall-spire' trimmed/.test(n))).toBe(true);
    for (const e of customElementInstances(d)) expect(e.z0 + e.h).toBeLessThan(23);
    // the cap binds the spire: it rises to just under 23 m
    expect(Math.max(...customElementInstances(d).map((e) => e.z0 + e.h))).toBeGreaterThan(22);
  }, SLOW);
});

describe('custom design: sculpted 3D model', () => {
  it('builds finite, non-empty meshes for every element kind, pattern and sculpt, on the plot', () => {
    for (const site of ['bearing', 'giant', 'samthahan']) {
      for (const fx of SCULPTED_FIXTURES) {
        const d = run(site, fx.spec);
        const input = SITES[site](fx.spec.legalBasis);
        const o = designObject(d, fx.spec.legalBasis, input.plot);
        const st = meshStats(o, input.plot);
        expect(st.bad).toBe(0);
        expect(st.merged).toBeGreaterThan(1000);
        expect(st.off).toBeLessThan(0.01);
        // nothing (elements included) rises above the 2 : 1 plane's reach: the top deck plus the roof items' fitted heights
        const tops = customElementInstances(d).map((e) => e.z0 + e.h);
        expect(st.builtTop).toBeLessThanOrEqual(Math.max(Math.max(...d.floors.map((f) => f.z1)) + 1.45, ...tops) + 1e-3);
        disposeGroup(o);
      }
      for (const pattern of FACADE_PATTERNS) {
        const spec = sculpted('tropical-wellness', (s) => ((s.facade.pattern = pattern), (s.massing.twistPerFloorDeg = 1.5)));
        const d = run(site, spec);
        const o = designObject(d, spec.legalBasis, SITES[site](spec.legalBasis).plot);
        const st = meshStats(o, SITES[site](spec.legalBasis).plot);
        expect(st.bad, pattern).toBe(0);
        expect(st.off, pattern).toBeLessThan(0.01);
        disposeGroup(o);
      }
    }
  }, SLOW);

  it('each element kind adds its own geometry', () => {
    const base = run('bearing', preset('tropical-wellness'));
    const plot = SITES.bearing('hotel').plot;
    const count = (d: Design) => meshStats(designObject(d, 'hotel', plot), plot);
    const plain = count(base);
    for (const kind of ELEMENT_KINDS) {
      const spec = sanitizeCustomSpec({
        ...structuredClone(preset('tropical-wellness')),
        customElements: [{ id: kind, kind, anchor: kind === 'helipad' || kind === 'dome' || kind === 'spire' ? 'roof' : 'ground', xFrac: 0.3, yFrac: 0.5, widthM: 6, depthM: 5, heightM: 4, material: kind === 'glass-atrium' ? 'glass' : 'stone' }],
      });
      const d = run('bearing', spec);
      expect(d.customSpec!.customElements!.length, kind).toBe(1);
      const st = count(d);
      expect(st.bad, kind).toBe(0);
      expect(st.merged + st.instanced, kind).toBeGreaterThan(plain.merged + plain.instanced);
    }
  }, SLOW);

  it('per-tier colours, the podium colour and the glass tint each get their own materials', () => {
    const fx = SCULPTED_FIXTURES.find((f) => f.id === 'jenga-skyboxes')!.spec;
    const d = run('giant', fx);
    const o = designObject(d, fx.legalBasis, SITES.giant(fx.legalBasis).plot);
    const colours = new Set(
      materialsOf(o)
        .filter((m): m is MeshStandardMaterial => !m.userData.shared && !!(m as MeshStandardMaterial).color && !(m as MeshStandardMaterial).map)
        .map((m) => m.color.getHexString()),
    );
    for (const hex of ['b0613d', 'f2efe8', '30353b']) expect(colours.has(hex), hex).toBe(true);
    // three tier looks + the base look paint distinct facades
    expect(facadesOf(o).length).toBeGreaterThanOrEqual(4);
    disposeGroup(o);
  }, SLOW);
});
