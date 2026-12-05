// Self-host Overture buildings for the supported area. Build time only.
//  1. `pmtiles extract` the ย.7 zones (each polygon's bbox plus a ~1.3 km margin) from the Overture
//     release archive (Overture keeps a release for ~60 days).
//  2. Unpack it into one gzip file per z14 tile plus a manifest listing which tiles exist.
// Static tiles because Cloudflare Pages caps files at 25 MiB and ignores HTTP Range requests, so a
// single PMTiles archive can't be served from it. The app reads the tiles with a protocol handler.
// Needs the `pmtiles` CLI (github.com/protomaps/go-pmtiles) on PATH or in $PMTILES_BIN.
// Usage: node scripts/extract-buildings.mjs
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PMTiles } from 'pmtiles';

const RELEASE = '2026-11-18.0';
const SRC = `https://tiles.overturemaps.org/${RELEASE}/buildings.pmtiles`;
const Z = 14;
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
      typeof c[0] === 'number'
        ? ((b[0] = Math.min(b[0], c[0])), (b[1] = Math.min(b[1], c[1])), (b[2] = Math.max(b[2], c[0])), (b[3] = Math.max(b[3], c[1])))
        : c.forEach(walk);
    walk(f.geometry.coordinates);
    return [b[0] - MARGIN, b[1] - MARGIN, b[2] + MARGIN, b[3] + MARGIN];
  });
const ring = ([x0, y0, x1, y1]) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
mkdirSync(TMP, { recursive: true });
const region = join(TMP, 'y7-region.geojson');
writeFileSync(
  region,
  JSON.stringify({ type: 'FeatureCollection', features: boxes.map((b) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: ring(b) } })) }),
);
const archive = join(TMP, 'buildings-y7.pmtiles');
console.log(`extracting ${boxes.length} ย.7 boxes from ${SRC}`);
execFileSync(bin, ['extract', SRC, archive, `--region=${region}`, `--minzoom=${Z}`], { stdio: 'inherit' });

class FileSource {
  constructor(path) {
    this.path = path;
    this.fd = openSync(path, 'r');
  }
  getKey() {
    return this.path;
  }
  async getBytes(offset, length) {
    const buf = Buffer.alloc(length);
    readSync(this.fd, buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
  }
}
const src = new FileSource(archive);
const pm = new PMTiles(src);
const header = await pm.getHeader();
if (header.maxZoom !== Z) throw new Error(`expected z${Z} tiles, archive has z${header.minZoom}-${header.maxZoom}`);

const tx = (lng) => Math.floor(((lng + 180) / 360) * 2 ** Z);
const ty = (lat) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
const wanted = new Set();
for (const [x0, y0, x1, y1] of boxes) for (let x = tx(x0); x <= tx(x1); x++) for (let y = ty(y1); y <= ty(y0); y++) wanted.add(`${x}/${y}`);

rmSync(OUT, { recursive: true, force: true });
const tiles = [];
let bytes = 0;
for (const key of [...wanted].sort()) {
  const [x, y] = key.split('/').map(Number);
  const t = await pm.getZxy(Z, x, y);
  if (!t || !t.data.byteLength) continue;
  const gz = gzipSync(Buffer.from(t.data), { level: 9 });
  mkdirSync(join(OUT, String(Z), String(x)), { recursive: true });
  writeFileSync(join(OUT, String(Z), String(x), `${y}.mvt.gz.bin`), gz);
  tiles.push(key);
  bytes += gz.length;
}
closeSync(src.fd);
const bounds = [header.minLon, header.minLat, header.maxLon, header.maxLat];
writeFileSync(join(OUT, 'buildings.json'), JSON.stringify({ release: RELEASE, z: Z, bounds, tiles }) + '\n');
console.log(`${tiles.length} tiles, ${(bytes / 1e6).toFixed(1)} MB gzip, bounds ${bounds.join(',')}`);
