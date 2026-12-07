import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Matrix4, Vector3, type BufferGeometry, type Group, type InstancedMesh, type Material, type Mesh, type MeshStandardMaterial } from 'three';
import { EXAMPLE_SITES } from '../data/zones';
import { buildPlot } from '../geo/plot';
import { pointInRing, type LngLat, type XY } from '../geo/local';
import { designObject } from '../map/designMesh';
import { disposeGroup } from '../map/meshes';
import { analyseSite } from './analysis';
import { FLOOR } from './constants';
import { bridgeRingIndices, generateCustomDesign } from './customDesign';
import { sanitizeCustomSpec, type CustomBuildingSpec } from './customSpec';
import { CUSTOM_PRESETS } from './customSpec.fixtures';
import type { Design } from './designs';
import { buildEnvelope, pathsArea, ringsToPaths } from './envelope';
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
