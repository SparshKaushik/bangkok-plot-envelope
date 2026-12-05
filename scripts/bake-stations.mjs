// Bake operational mass-transit stations and platforms in Bangkok from OSM (Overpass), build time only.
// Decision D4: operational lines today (BTS, MRT Blue/Purple/Pink/Yellow, ARL, SRT Red, Gold), not
// lines under construction (OSM tags those `construction:railway=station`, without `railway=station`).
// Usage: node scripts/bake-stations.mjs
import { writeFile } from 'node:fs/promises';

const BBOX = '13.45,100.25,14.05,100.95';
const Q = `[out:json][timeout:150];(
  node["railway"="station"](${BBOX});
  nwr["railway"="platform"](${BBOX});
  nwr["public_transport"="platform"]["railway"!="platform"]["highway"!="bus_stop"]["bus"!="yes"](${BBOX});
);out tags geom;`;

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let data;
for (const url of ENDPOINTS) {
  for (let attempt = 0; attempt < 3 && !data; attempt++) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': 'plot-feasibility-bake/0.1 (static site build script)', Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: Q }),
      });
      if (!r.ok) throw new Error(String(r.status));
      data = await r.json();
    } catch (e) {
      console.warn(url, e.message);
      await new Promise((res) => setTimeout(res, 4000));
    }
  }
  if (data) break;
}
if (!data) throw new Error('Overpass unavailable');

const MASS = /BTS|MRT|ARL|Airport|Metropolitan|สายสีแดง|Red Line|Sukhumvit Line|Silom Line|Gold|Pink|Yellow|Purple|Blue/i;
const isMass = (t) => ['subway', 'light_rail', 'monorail'].includes(t.station) || MASS.test(`${t.network ?? ''} ${t.line ?? ''} ${t.operator ?? ''} ${t.name ?? ''}`);
const r6 = (n) => Math.round(n * 1e6) / 1e6;

const stations = [];
const srtOnly = [];
for (const e of data.elements) {
  if (e.type !== 'node' || e.tags?.railway !== 'station') continue;
  const s = { name: e.tags['name:en'] || e.tags.name || '', nameTh: e.tags.name || '', network: e.tags.network || '', pt: [r6(e.lon), r6(e.lat)] };
  (isMass(e.tags) ? stations : srtOnly).push(s);
}

// Platforms: polygons/lines; keep those whose nearest station (≤ 300 m) is mass transit.
const distM = (a, b) => Math.hypot((a[0] - b[0]) * 108000, (a[1] - b[1]) * 110600);
const platforms = [];
for (const e of data.elements) {
  if (e.type !== 'way' || !e.geometry) continue;
  const t = e.tags ?? {};
  if (t.railway !== 'platform' && t.public_transport !== 'platform') continue;
  const coords = e.geometry.map((g) => [r6(g.lon), r6(g.lat)]);
  const c = coords.reduce((acc, p) => [acc[0] + p[0] / coords.length, acc[1] + p[1] / coords.length], [0, 0]);
  let best = null, bestD = Infinity, bestMass = false;
  for (const s of stations) { const d = distM(c, s.pt); if (d < bestD) { bestD = d; best = s; bestMass = true; } }
  for (const s of srtOnly) { const d = distM(c, s.pt); if (d < bestD) { bestD = d; best = s; bestMass = false; } }
  if (!best || bestD > 300 || !(bestMass || isMass(t))) continue;
  platforms.push({ station: best.name, c: coords });
}

const out = {
  source: 'OpenStreetMap contributors (ODbL), via Overpass API',
  fetched: new Date().toISOString(),
  note: 'Operational mass-transit stations only (D4). Platforms matched to the nearest station within 300 m.',
  stations,
  platforms,
};
await writeFile('public/data/stations.json', JSON.stringify(out));
console.log(`${stations.length} stations, ${platforms.length} platform ways; skipped ${srtOnly.length} SRT intercity stations`);
