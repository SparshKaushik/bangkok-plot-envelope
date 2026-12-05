// Bake the BMA 2013 Comprehensive Plan land-use layer (GI_Platform/BMAGI_Planing layer 1)
// into a small static GeoJSON. Run at build time only; the app never calls the BMA server.
// Usage: node scripts/bake-zones.mjs
import { writeFile } from 'node:fs/promises';

const BASE = 'https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1/query';
const params = new URLSearchParams({
  where: '1=1',
  outFields: 'LUP_ZONE,LUP_SUBZON,LUP_FAR,LUP_OSR,LUP_COLOUR',
  returnGeometry: 'true',
  outSR: '4326',
  maxAllowableOffset: '0.000005', // ~0.5 m generalisation, in output SR units (degrees)
  f: 'geojson',
});

const round = (c) => (typeof c[0] === 'number' ? [+c[0].toFixed(6), +c[1].toFixed(6)] : c.map(round));

const res = await fetch(`${BASE}?${params}`);
if (!res.ok) throw new Error(`BMA query failed: ${res.status}`);
const fc = await res.json();
if (!fc.features?.length) throw new Error('No features returned');

// Thai digits -> ASCII so the app can parse codes like "ย.๗-๑".
const thaiDigits = (s) => (s ?? '').replace(/[๐-๙]/g, (d) => String('๐๑๒๓๔๕๖๗๘๙'.indexOf(d)));

const out = {
  type: 'FeatureCollection',
  metadata: {
    source: 'BMA CPUD GI Platform, BMAGI_Planing/MapServer/1 (2013 Bangkok Comprehensive Plan land-use zones)',
    fetched: new Date().toISOString(),
    note: 'GIS FAR/OSR kept for reference only; the app uses the statutory 2013 table (decision D12).',
  },
  features: fc.features.map((f) => ({
    type: 'Feature',
    properties: {
      zone: thaiDigits(f.properties.LUP_ZONE).trim(),
      subzone: thaiDigits(f.properties.LUP_SUBZON).trim(),
      gisFar: f.properties.LUP_FAR,
      gisOsr: f.properties.LUP_OSR,
      colour: f.properties.LUP_COLOUR,
    },
    geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) },
  })),
};
await writeFile('public/data/bkk-landuse-2556.geojson', JSON.stringify(out));
const zones = {};
for (const f of out.features) zones[f.properties.zone] = (zones[f.properties.zone] ?? 0) + 1;
console.log(`${out.features.length} features`, zones);
