// Bake BMA road register (ROAD/ROAD_BMA layers 0-2) and planned road-widening lines
// (GI_Platform/BMAGI_Planing layer 4) into static files. Build time only.
// Roads are split into a grid of 0.05° cells so the app loads only the cells around a plot.
// Usage: node scripts/bake-roads.mjs
import { mkdir, writeFile, rm } from 'node:fs/promises';

const B = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services';
const CELL = 0.05;

async function queryAll(url, outFields, extra = {}) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const p = new URLSearchParams({
      where: '1=1', outFields, returnGeometry: 'true', outSR: '4326', f: 'geojson',
      resultOffset: String(offset), resultRecordCount: '1000', orderByFields: 'OBJECTID', ...extra,
    });
    let fc;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await fetch(`${url}/query?${p}`);
        if (!r.ok) throw new Error(String(r.status));
        fc = await r.json();
        break;
      } catch (e) {
        if (attempt === 3) throw e;
        await new Promise((res) => setTimeout(res, 2000));
      }
    }
    out.push(...fc.features);
    if (fc.features.length < 1000) break;
  }
  return out;
}

const r5 = (n) => Math.round(n * 1e6) / 1e6;
const lines = (g) => (!g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);

// --- road register
const roads = [];
for (const layer of [0, 1, 2]) {
  const feats = await queryAll(`${B}/ROAD/ROAD_BMA/FeatureServer/${layer}`, 'OBJECTID,ROAD_NAME,ROAD_WIDTH,SURFACE_WIDTH,ROAD_LANE,ROAD_TYPE_1', {
    maxAllowableOffset: '0.000005',
  });
  console.log(`layer ${layer}: ${feats.length}`);
  for (const f of feats) {
    const p = f.properties;
    for (const l of lines(f.geometry)) {
      if (l.length < 2) continue;
      roads.push({
        id: `${layer}-${p.OBJECTID}`,
        name: (p.ROAD_NAME ?? '').trim(),
        w: p.ROAD_WIDTH ?? null,
        sw: p.SURFACE_WIDTH ?? null,
        lanes: p.ROAD_LANE ?? null,
        c: l.map(([x, y]) => [r5(x), r5(y)]),
      });
    }
  }
}

await rm('public/data/roads', { recursive: true, force: true });
await mkdir('public/data/roads', { recursive: true });
const cells = new Map();
for (const r of roads) {
  const keys = new Set(r.c.map(([x, y]) => `${Math.floor(x / CELL)}_${Math.floor(y / CELL)}`));
  for (const k of keys) {
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(r);
  }
}
for (const [k, rs] of cells) await writeFile(`public/data/roads/${k}.json`, JSON.stringify(rs));
await writeFile('public/data/roads/index.json', JSON.stringify({ cell: CELL, cells: [...cells.keys()], fetched: new Date().toISOString(),
  source: 'BMA CPUD ArcGIS ROAD/ROAD_BMA FeatureServer layers 0-2 (ROAD_WIDTH = right-of-way)' }));
console.log(`${roads.length} road lines in ${cells.size} cells`);

// --- planned widening lines
const wl = await queryAll(`${B}/GI_Platform/BMAGI_Planing/MapServer/4`, 'OBJECTID,TPL_TYPE,TPL_CODE,TPL_NAME,TPL_WIDTH');
const widening = {
  type: 'FeatureCollection',
  metadata: { source: 'BMA GI Platform BMAGI_Planing/MapServer/4 (transport projects, 2013 plan)', fetched: new Date().toISOString() },
  features: wl.flatMap((f) => lines(f.geometry).map((l) => ({
    type: 'Feature',
    properties: { code: f.properties.TPL_CODE, name: f.properties.TPL_NAME, w: f.properties.TPL_WIDTH, t: f.properties.TPL_TYPE },
    geometry: { type: 'LineString', coordinates: l.map(([x, y]) => [r5(x), r5(y)]) },
  }))),
};
await writeFile('public/data/widening-lines.geojson', JSON.stringify(widening));
console.log(`${widening.features.length} widening lines`);
