# Build log

One line per technical decision, with the reason. Raw material for the write-up.

## Block 1: scaffold, map, context, plot, zone (2026-12-05)

- **Versions pinned exactly, preferring releases ≥ 2 weeks old:** maplibre-gl 6.19.0 (not 6.21.0, 1 day old), vite 8.3.8, vitest 5.1.1, TypeScript 6.0.3 (not the 7.x Go port), three 0.187.0, terra-draw 1.40.0 + adapter 1.5.0, pmtiles 4.5.0, earcut 3.2.4. Exception: clipper2-ts 3.0.0 (3 days old) because the research PoC validated that version's API.
- **Spike A passed:** terra-draw 1.40 polygon + select mode (drag vertices, midpoints, delete) works on MapLibre 6.19, so no fallback to 5.24.1.
- **Spike B passed:** a three.js custom layer with `renderingMode: '3d'` shares MapLibre's depth buffer; real buildings in front correctly hide the envelope. Matrix = `defaultProjectionData.mainMatrix` × one model matrix at the plot origin; geometry built in local metres to avoid float32 jitter.
- **MapLibre 6 worker:** v6 is ESM-only and needs `setWorkerUrl()`; imported the worker with Vite's `?url` (the worker module is self-contained).
- **Basemap labels forced to Latin names:** OpenFreeMap fonts have no Thai glyphs, so Thai names rendered as boxes. Panel text still uses Thai (Noto Sans Thai web font).
- **Overture buildings streamed from the release PMTiles** (`2026-11-18.0`). The object carries `x-amz-expiration: 2027-01-18` (60-day retention), so it works for review but must be self-hosted for longevity.
- **Context heights:** `height` → `num_floors × 3.3 m` → class/subtype default (Bangkok-tuned: apartments 26 m, commercial 20 m, house 7 m, shophouse 13 m, unknown 8 m). Two layers so estimated heights are drawn paler (fill-extrusion opacity can't be data-driven). Footprint-area and neighbour-raising heuristics are not possible in a style expression; deferred.
- **Zoning baked at build time** (`scripts/bake-zones.mjs`): BMA GI-platform layer 1, 607 polygons, ArcGIS `maxAllowableOffset` ≈ 0.5 m, coordinates rounded to 6 dp: 1.7 MB raw, 448 KB gzipped, fetched lazily. Thai digits normalised to ASCII (`ย.๗` → `ย.7`). The app never calls the BMA server at runtime.
- **FAR/OSR from the statutory table in code, not GIS** (D12). GIS attributes kept in the file for reference only. Verified: all 30 ย.7 polygons carry 5 / 6.
- **Zone of a plot** = zone at an interior point (area centroid, or a scanline midpoint for concave plots where the centroid falls outside). Straddling is flagged by sampling vertices and edge midpoints pulled 3% inward, so plots whose edge sits on a zone line along a road don't false-alarm.
- **Local metric frame:** equirectangular tangent plane at the plot centroid (error ≪ 1 cm over 500 m). Never measure in web-mercator units (3% off at 13.7°N).
