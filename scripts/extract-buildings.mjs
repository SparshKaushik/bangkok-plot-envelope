// Self-host Overture buildings for the supported area: extract the ย.7 zones (bbox of each polygon plus
// a ~1.3 km margin) from the Overture release PMTiles, then split the archive into < 25 MiB parts
// (Cloudflare Pages' per-file limit). The app reads the parts through a chunked PMTiles source.
// Build time only. Needs the `pmtiles` CLI (github.com/protomaps/go-pmtiles) on PATH or in $PMTILES_BIN.
// Usage: node scripts/extract-buildings.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, openSync, readSync, closeSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const RELEASE = '2026-11-18.0';
const SRC = `https://tiles.overturemaps.org/${RELEASE}/buildings.pmtiles`;
const PART = 20 * 1024 * 1024;
const MARGIN = 0.012; // degrees, ~1.3 km
const OUT = 'public/tiles';
const TMP = 'data-raw';
const bin = process.env.PMTILES_BIN || 'pmtiles';

const zones = JSON.parse(readFileSync('public/data/bkk-landuse-2556.geojson', 'utf8'));
const boxes = zones.features
  .filter((f) => f.properties.zone === 'ย.7')
  .map((f) => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    const walk = (c) =>
      typeof c[0] === 'number' ? ((b[0] = Math.min(b[0], c[0])), (b[1] = Math.min(b[1], c[1])), (b[2] = Math.max(b[2], c[0])), (b[3] = Math.max(b[3], c[1]))) : c.forEach(walk);
    walk(f.geometry.coordinates);
    const [x0, y0, x1, y1] = [b[0] - MARGIN, b[1] - MARGIN, b[2] + MARGIN, b[3] + MARGIN];
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } };
  });
mkdirSync(TMP, { recursive: true });
const region = join(TMP, 'y7-region.geojson');
writeFileSync(region, JSON.stringify({ type: 'FeatureCollection', features: boxes }));
const archive = join(TMP, 'buildings-y7.pmtiles');
console.log(`extracting ${boxes.length} ย.7 boxes from ${SRC}`);
execFileSync(bin, ['extract', SRC, archive, `--region=${region}`, '--minzoom=14'], { stdio: 'inherit' });

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const size = statSync(archive).size;
const fd = openSync(archive, 'r');
const parts = [];
for (let off = 0, i = 0; off < size; off += PART, i++) {
  const len = Math.min(PART, size - off);
  const buf = Buffer.alloc(len);
  readSync(fd, buf, 0, len, off);
  const name = `buildings-${RELEASE}.part${String(i).padStart(2, '0')}.bin`;
  writeFileSync(join(OUT, name), buf);
  parts.push({ path: name, size: len });
}
closeSync(fd);
writeFileSync(join(OUT, 'buildings.json'), JSON.stringify({ release: RELEASE, bytes: size, parts }, null, 2) + '\n');
console.log(`${(size / 1e6).toFixed(1)} MB in ${parts.length} parts:`, readdirSync(OUT).join(', '));
