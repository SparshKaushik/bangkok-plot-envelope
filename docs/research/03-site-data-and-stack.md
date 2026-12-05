# 03: Site data and web stack

Research date: 2026-12-05. This track covers site data (buildings, roads, zoning map, parcels), the browser 3D stack, geometry libraries and prior art. The zoning rules themselves are another track's job. Where this doc touches rule values (FAR, OSR), it only reports what the data sources contain.

All numbers below come from live queries made today, unless a line is marked **(unverified)**. The test boxes are about 500 m x 500 m:

| Box | Centre | bbox (S,W,N,E) |
|---|---|---|
| Asok (Sukhumvit 21 x Sukhumvit) | 13.7375, 100.5605 | 13.7352,100.5582,13.7398,100.5628 |
| Ari | 13.7795, 100.5445 | 13.7772,100.5422,13.7818,100.5468 |
| Silom | 13.7270, 100.5300 | 13.7247,100.5277,13.7293,100.5323 |

---

## TL;DR

- **Context buildings:** stream the **Overture Maps buildings PMTiles** straight from `tiles.overturemaps.org`. It needs no key, sends `Access-Control-Allow-Origin: *` and supports range requests. It merges OSM with Google and Microsoft footprints, which adds about 20–40% more footprints than OSM alone. Heights come only from OSM tags. Coverage is thin: 7–22% of buildings by count and 14–38% by footprint area have `height` or `num_floors`. Missing heights must be estimated from class and footprint, and shown as estimated.
- **Road width:** the best source by far is the **BMA road register on BMA's public ArcGIS server** (`cpudgiapp.bangkok.go.th/.../ROAD/ROAD_BMA/FeatureServer`). It has `ROAD_WIDTH` (right-of-way width), `SURFACE_WIDTH` and `ROAD_LANE` for 11,100 roads, with CORS enabled. OSM has **0%** `width` tags in all three boxes. Plan for auto-detecting the road plus a user override (validated below). Private sois and `service` roads are not in the BMA data.
- **Zoning map:** BMA publishes the **current comprehensive-plan land-use layer** as an ArcGIS MapServer that accepts GeoJSON queries and allows CORS. It has 607 polygons with `LUP_ZONE`, `LUP_FAR` and `LUP_OSR`. The whole layer is 4.3 MB of GeoJSON (1.07 MB gzipped). The **draft 4th-revision plan** and the **building-control ordinance zones** (147 polygons) are on the same server.
- **Parcels:** none are usable. LandsMaps (Department of Lands) needs ThaiD login since 2023 and timed out from our server. The BMA parcel and tax-map folders publish no public services. **The user draws the plot.**
- **Stack:** **MapLibre GL JS 6 + a three.js custom layer** for envelope and massing meshes. Context buildings use native `fill-extrusion`, drawing uses **terra-draw** and the basemap is **OpenFreeMap**, with Vite + React and a static deploy.
- **Geometry:** work in a local metric frame. Compute the buildable area as *plot minus the union of per-edge buffers* with **clipper2-ts**. This is robust for concave plots, and one run took 0.43 ms in testing. Split the area into regions where each height plane governs, lift the vertices and triangulate with **earcut**. Avoid straight-skeleton libraries for the MVP: they are unweighted and the CGAL-based ones have GPL licensing issues.

---

## 1. Building footprints and heights

### 1.1 OpenStreetMap (Overpass, live counts)

Query: `way/relation["building"]` plus `way["highway"]` in each bbox, `out tags center` (overpass-api.de, 2026-12-05).

| Box | Buildings | `height` | `building:levels` | either | `min_height` | max levels | median levels |
|---|---:|---:|---:|---:|---:|---:|---:|
| Asok | 261 | 2 (0.8%) | 122 (46.7%) | 123 (47.1%) | 0 | 50 | 4 |
| Ari | 330 | 2 (0.6%) | 72 (21.8%) | 72 (21.8%) | 0 | 39 | 3 |
| Silom | 391 | 1 (0.3%) | 134 (34.3%) | 134 (34.3%) | 0 | 20 | 6 |

The `building` values are mostly `yes`, `commercial` and `house`, with a few `apartments`, `hotel` and `terrace`. So: **`height` is essentially never tagged, and `building:levels` covers 22–47%** of buildings in the core. The public Overpass instance returned *502 "at capacity"* on the first attempt. The kumi and private.coffee mirrors returned runtime errors, and the main instance succeeded after a retry. **Do not call Overpass from the client at runtime.**

### 1.2 Overture Maps buildings (release `2026-11-18.0`)

**GeoParquet query (DuckDB 2.0.1, S3, same 3 bboxes, footprints fully inside each bbox):**

| Box | Total | from OSM | from Google Open Buildings | from Microsoft ML | `height` | `num_floors` |
|---|---:|---:|---:|---:|---:|---:|
| Asok | 296 | 218 | 68 | 10 | 1 | 102 |
| Ari | 316 | 270 | 41 | 5 | 2 | 55 |
| Silom | 357 | 327 | 26 | 4 | 0 | 124 |

Every height and floor count comes from OSM. Google and Microsoft footprints contribute none. The first cold query took 97 s and later ones about 12 s, so **DuckDB on remote GeoParquet is too slow to use in the browser**. Use it only for build-time extraction.

**PMTiles (what the browser would actually load):** `https://tiles.overturemaps.org/2026-11-18.0/buildings.pmtiles` is 181 GB with maxzoom 14. It answers range requests with HTTP 206, `access-control-allow-origin: *` and exposed `Content-Range`. The tiles keep the full attribute set: `height`, `num_floors`, `min_height`, `min_floor`, `roof_shape`, `roof_height`, `class`, `subtype`, `@geometry_source` and `@height_source`, plus a separate `building_part` layer. Results for one z14 tile (about 2.4 km square) around each site:

| z14 tile | Buildings | with height/floors | area-weighted | footprints > 1,000 m² with height/floors | Source mix (OSM / Google / MS) | Tile size (decoded) |
|---|---:|---:|---:|---:|---|---:|
| Asok 12768/7560 | 6,878 | 1,322 (19.2%) | 37.5% | 257 / 470 (55%) | 4,175 / 2,173 / 530 | 2.0 MB |
| Ari 12767/7558 | 9,655 | 724 (7.5%) | 14.3% | 61 / 317 (19%) | 6,016 / 2,911 / 728 | 2.7 MB |
| Silom 12767/7561 | 9,666 | 2,110 (21.8%) | 27.4% | 146 / 403 (36%) | 7,514 / 1,808 / 344 | 3.0 MB |

So in a typical neighbourhood, **about 40–80% of large buildings have no height at all**. The fallback heuristic matters, and the UI must show which heights are estimated.

### 1.3 Other sources

| Source | Heights for Bangkok? | Format / access | Verdict |
|---|---|---|---|
| **Google Open Buildings 2.5D Temporal v1** | Yes, but as a *raster* `building_height` band, **clamped to 0–100 m**, 4 m effective resolution from Sentinel-2, annual 2016–2023. Thailand is in the listed coverage. No published height accuracy. | Earth Engine `GOOGLE/Research/open-buildings-temporal/v1`, or a GCS download via Colab. CC-BY 4.0 / ODbL. | Possible **build-time** enrichment: zonal median per footprint as a third fallback. Not usable directly in the browser. Towers over 100 m get capped. |
| **Google Open Buildings v3 polygons** | No heights | Already merged into Overture | Get it through Overture. |
| **Microsoft Global ML Building Footprints** | Thailand is present (142 quadkey files). The quadkey covering Bangkok (`132203311`, 103.8 MB gz) has **1,318,422 footprints, 0 with height** (all `-1`). Microsoft's height releases cover US and Europe. | `.csv.gz` GeoJSONL per quadkey | Get it through Overture. No height value. |
| **OpenFreeMap / OpenMapTiles `building` layer** | `render_height`, `render_min_height` derived from OSM (default when untagged) | Vector tiles, already in the basemap style (`building-3d` layer in "liberty") | Zero-effort fallback context, but OSM footprints only. |
| **BMA 3D / digital twin** | BMA's 2023 annual report mentions a digital twin with 3D buildings, and LiDAR in some areas. The `BMA3D` folder on `cpudgiapp.bangkok.go.th` lists **no public services**. | Not public | **Unavailable.** Could be requested from BMA CPUD. |
| **GISTDA** | 3D Tiles at 3d.gistda.or.th for specific projects. A 2019 ACRS paper studied a LiDAR-based 3D city model for the Chao Phraya basin. No open Bangkok building-height dataset was found. | n/a | **Unavailable (unverified beyond search).** |
| **METI / PASCO "3D city model master plan for Thailand"** (final report Feb 2026) | Future PLATEAU-style 3D models | Report only | Watch for a later release. |

### 1.4 Recommendation for buildings

- **Primary:** Overture buildings PMTiles, loaded through the `pmtiles` protocol in MapLibre and rendered with `fill-extrusion`. It has the best footprint completeness and carries every OSM height and level tag.
- **Height resolution order** (one MapLibre `coalesce`/`case` expression, mirrored in JS for the inspector):
  1. `height` (metres)
  2. `num_floors * 3.3 m` (assume about 3.0 m residential and 3.5–4 m office or retail. A single 3.3 m is good enough for context.)
  3. Class or subtype default: `house`/`detached` 2 floors (7 m); `terrace`/shophouse 4 floors (14 m); `apartments`/`residential` 8 floors; `commercial`/`office`/`retail` 6 floors; `industrial`/`warehouse` 10 m
  4. Footprint-area heuristic for `yes`/unknown: under 150 m² gives 2 floors, 150–1,000 m² gives 4 floors, over 1,000 m² gives 8 floors.
  5. Optional build-time step: Google 2.5D median, which must never override (1) or (2).
- Show estimated heights in a lighter or hatched colour, with a legend entry such as "height estimated". Clients will notice a 40-storey tower drawn at 8 floors, so be explicit.
- **Risk:** Overture deletes old releases from S3 after a while (**unverified** retention period), so a pinned release URL can 404 months later. Mitigations: (a) make the URL a config value and bump it monthly, or (b) at build time, `pmtiles extract` a Bangkok bbox to your own PMTiles on Cloudflare R2 or similar. Cloudflare Pages has a 25 MiB per-file limit, and a Bangkok extract is likely larger (**size unverified**).

---

## 2. Roads and road widths

### 2.1 OSM tag coverage (same Overpass pulls)

Vehicular ways exclude footway, path, steps, pedestrian, cycleway, track, construction and proposed.

| Box | Vehicular ways | `width` | `lanes` | named | `area:highway` polygons | Class breakdown (lanes-tagged) |
|---|---:|---:|---:|---:|---:|---|
| Asok | 153 | **0 (0%)** | 38 (24.8%) | 39 | 0 | service 99 (0), primary 29 (29), residential 19 (4), primary_link 6 (5) |
| Ari | 150 | **0 (0%)** | 12 (8.0%) | 15 | 0 | service 116 (3), residential 27 (8), primary 4 (0) |
| Silom | 137 | **0 (0%)** | 23 (16.8%) | 54 | 0 | service 95 (2), residential 21 (3), secondary 19 (18) |

OSM cannot give road widths in Bangkok. `lanes` exists mostly on primary and secondary roads, which are the ones that matter least for typical sites. About 65–77% of vehicular ways are `highway=service` (private sois and driveways).

### 2.2 BMA road register (public ArcGIS, CORS OK)

The road register is at `https://cpudgiapp.bangkok.go.th/arcgis/rest/services/ROAD/ROAD_BMA/FeatureServer`. It runs ArcGIS 11.5, answers queries in JSON, GeoJSON and PBF, and reflects any `Origin` in `Access-Control-Allow-Origin`.

| Layer | Content | Features |
|---|---|---:|
| 0 | ถนน สำนักการโยธา: main roads maintained by the Public Works Dept | 834 |
| 1 | ถนน สำนักงานเขต: district roads and sois | 10,195 (**6,927 = 68% with `ROAD_WIDTH` > 0**) |
| 2 | ถนน หน่วยงานอื่น: roads run by other agencies | 71 |

Key fields: `ROAD_NAME`, `ROAD_WIDTH` (ความกว้างเขตถนน, **right-of-way width, m**), `SURFACE_WIDTH` (carriageway width), `ROAD_LANE`, `PAVEMENT_LEFT/RIGHT` (footpath widths), `ROAD_TYPE_1`, `DISTRICT_NAME`.

Samples:

- Asok box: 13 BMA roads intersect, 11 with width. Sukhumvit gives ROAD_WIDTH 31 m, surface 22.1 m, 6 lanes. Sukhumvit 21 (Asok) gives 13.5 m, which looks low and is probably carriageway only, so treat it with suspicion. Soi Sukhumvit 15 is 8 m and Soi 14 is 6 m.
- Ari box: 11 roads, 8 with width. Phahonyothin is 24–32 m and Soi Ari 1 is 10 m. Soi Ari main (Phahonyothin 7) has **no width**.
- Silom box: 18 roads, 14 with width.

Data quality: across 1,000 district roads, width ranges from 0.047 to 240 m (median 6 m), so clamp outliers. Some records have `ROAD_WIDTH` < `SURFACE_WIDTH`, which is inconsistent. The geometry is whole-road polylines (one feature per road or soi), not OSM-style segments. The data licence is **not stated** (data.go.th lists a related dataset as "License not specified"). Note: the FeatureServer advertises `Create,Update,Delete` capabilities. We must only ever read.

The draft 4th-revision plan service (Plan4BKK, see §3) also has a layer *ถนนผังเมืองรวมกรุงเทพฯ (จำแนกตามขนาดเขตทาง)*: planned road reserves by right-of-way width. These are planned widenings, not current widths. It returned nothing within 50 m of Asok.

### 2.3 Inferring width when BMA has none

- `lanes × 3.25 m` gives **carriageway** width. Thai building rules generally reference **right-of-way** width (เขตทาง), which includes footpaths, so lanes × lane width underestimates. If using it, add 2 × 1.5–2 m for footpaths and label it "estimated". (The zoning track should confirm which width definition each rule uses.)
- Class defaults when nothing else exists: primary 30 m, secondary 20 m, tertiary 16 m, residential/soi 6–8 m, service/private soi 4–6 m. These are rough, so always mark them as estimates.
- `area:highway` polygons: there are **none** in any box. Not viable.
- A measure tool: the user clicks the two sides of the road on the map or satellite view, giving a quick and transparent override.

### 2.4 Recommended UX for "road the plot faces" (the guess is validated, with tweaks)

1. After the polygon is drawn, score each plot edge against nearby roads. Use the BMA and OSM road lines (fetched for a bbox around the plot, or prebaked) and score each edge–road pair by distance (≤ 25 m) and parallelism (bearing difference < 20°). The best-scoring edge becomes the default **frontage edge**. It is highlighted, and the user can click a different edge.
2. Match that road to a BMA feature by distance and name, and take `ROAD_WIDTH`. If there is none, fall back to OSM `lanes` and then the class default. Show the source in a chip: "BMA register: 12 m", "estimated from lanes" or "default for soi".
3. The user can always override the width with a numeric input or the measure tool. The override is stored in URL state.
4. Support multiple frontages (corner plots), because rules may use the widest or each road separately (zoning track).
5. Private sois (`service`) are not in BMA, so expect frequent overrides in residential areas.

---

## 3. Zoning map data and parcels

### 3.1 BMA City Planning (CPUD) ArcGIS server: works, CORS OK

Root: `https://cpudgiapp.bangkok.go.th/arcgis/rest/services?f=pjson`. It runs ArcGIS 11.5 with folders including `GI_Platform`, `Plan4BKK`, `ROAD`, `Basemap_Service`, `BMA3D`, `BMA_Parcel`, `DOL` and `Taxmap`. The last four list no public services. Every endpoint tested returned `Access-Control-Allow-Origin: <request origin>` with credentials, so browser `fetch` works from any static host.

| Service | Layer | Notes |
|---|---|---|
| `GI_Platform/BMAGI_Planing/MapServer` ("กฎหมายผังเมือง") | **1: แผนผังข้อกำหนดการใช้ประโยชน์ที่ดิน** (land-use zones) | **607 polygons**, native EPSG:32647. Fields: `LUP_ZONE` (e.g. `พ.๕`), `LUP_SUBZON` (`พ.๕-๓`), `LUP_USE`, `LUP_FAR`, `LUP_OSR`, `LUP_F/S/R_SETB`, `LUP_MIN_LO`, `LUP_MAX_HE`, `LUP_COLOUR`, `LUP_DEST`, plus `LAW_URL` and `TABLE_URL` (Google Drive PDFs). `f=geojson` + `outSR=4326` works. maxRecordCount 1000, so **one request returns the whole layer** (4.3 MB raw, 1.07 MB gzipped, about 4.5 s). The zone codes (ย.1–10, พ.1–5, อ.1–3, ก.1–5, ศ.1–2, ส., ทหาร) match the **2013 (B.E. 2556) plan, which is currently in force**. |
| same | **2: ข้อบัญญัติควบคุมการก่อสร้างอาคาร** (BMA building-control ordinance zones) | 147 polygons, e.g. Rattanakosin restrictions and retail/wholesale building controls. All three test points fall in 2 ordinance polygons (e.g. "ข้อบัญญัติฯอาคารพาณิชยกรรมประเภทค้าปลีกค้าส่ง พ.ศ. ๒๕๔8"). Relevant overlays for the zoning track. |
| same | 4/5 transport projects, 7/8 open space, 10–12 utilities | Planned road reserves and open-space strips matter for setbacks. |
| `GI_Platform/BMAGI_Planing_2024/MapServer` | 1: land use | Same attributes and values as above at Asok. Looks like a republish of the same plan. |
| `Plan4BKK/ร่างผังเมืองรวมกรุงเทพมหานคร_ปิดประกาศ90วัน_20260818/MapServer` | 7: draft land-use zones; 13–15 open-space types (ลน./ลถ./ลม.); 24 planned roads by right-of-way width; 99 conservation areas | **Draft 4th revision** (90-day public posting from 2026-08-18). At Asok: `พ.8-8`, FAR 10, OSR 3.5. Press reports say it takes effect around late 2027. Not law yet. Useful as a "what if the new plan passes" toggle. |
| `Plan4BKK/Comprehensiveplan4_15day`, `Plan4BKK/ร่างฉบับความเห็นกรมโยธาฯ` | Earlier drafts | |

Point-query results from layer 1 (current plan):

| Site | Zone | Sub-zone | Colour | FAR | OSR | setbacks / max height fields |
|---|---|---|---|---:|---:|---|
| Asok | พ.๕ commercial | พ.๕-๓ | red | 10.0 | 3.0 | all 0 (not populated) |
| Ari | ย.๑๐ very-high-density residential | ย.๑๐-๒ | brown | 8.0 | 4.0 | all 0 |
| Silom | พ.๕ commercial | พ.๕-๖ | red | 10.0 | 3.0 | all 0 |

**Caveats for the zoning track:** `LUP_F_SETB`, `LUP_S_SETB`, `LUP_R_SETB`, `LUP_MIN_LO` and `LUP_MAX_HE` are zeros, so they are unusable. Setbacks and heights must come from the rule engine. The FAR and OSR values should be cross-checked against the gazetted 2013 plan tables (`TABLE_URL`). Licence and terms are not stated.

**Recommendation:** prebake layer 1 (and the draft layer 7 and ordinance layer 2) at build time into `public/data/*.geojson` or one small PMTiles file. A mapshaper simplification at 1 m tolerance should get it to a few hundred KB (**unverified**). Use point-in-polygon on the plot centroid (and flag plots straddling two zones). Keep a live-query fallback against the REST endpoint. Baking in the data removes runtime dependence on a government server that may be slow or down, and makes the tool reproducible.

### 3.2 data.go.th

`data.go.th` returned **HTTP 403 Access Denied** to our server (likely bot or geo filtering). `dev.data.go.th` failed TLS verification. A search snippet shows the dev portal indexing the BMA REST layer above ("BDCTL_POLYGON", published 2022-08-31, UTM 47N, "License not specified"). No separate GeoJSON or shapefile download of the comprehensive plan was found. **Unverified from a Thai IP.**

### 3.3 Cadastral / parcels: not accessible

- **LandsMaps (Department of Lands):** about 33 M parcels nationwide. Since 2023-06-01 the new app and web need **ThaiD / ทางรัฐ identity verification** "to prevent misuse", and the website has bot protection. `landsmaps.dol.go.th` and `dolwms.dol.go.th` **timed out on TCP connect** from our (non-Thai) server, so there may be geo-blocking. No public API or licence for reuse. **Do not build on it.**
- **BMA `BMA_Parcel`, `Taxmap`, `DOL` folders** on cpudgiapp: no public services listed (probably secured).
- **Consequence:** the user draws the plot, optionally tracing over satellite imagery or the LandsMaps app on their phone. Offer "paste coordinates" (from a survey or title-deed corner coordinates in UTM 47N) as a power-user input. EPSG:32647 matches BMA and Thai surveying practice. Older deeds use Indian 1975 / UTM 47N (EPSG:24047), which needs a datum shift via proj4 if supported.

---

## 4. Map and 3D rendering stack

### 4.1 Comparison

| Criterion | **MapLibre GL JS 6 + three.js custom layer** | **deck.gl 9.4 (on MapLibre via `MapboxOverlay`)** | **CesiumJS 1.148** | **Plain three.js + tile basemap** |
|---|---|---|---|---|
| Arbitrary meshes (stepped or sloped envelope, massing) | Full three.js: BufferGeometry, transparent materials, `EdgesGeometry` outlines, shadows, labels | `SimpleMeshLayer` with a custom mesh in `METER_OFFSETS` works. `SolidPolygonLayer`/`PolygonLayer` only do flat-top extrusions. Fewer material and edge options | Full (Primitives, glTF, CZML) | Full |
| Context buildings | Native `fill-extrusion` from vector tiles or PMTiles with data-driven height. Very fast, no code | `MVTLayer` with extruded polygons, or keep MapLibre's | OSM Buildings 3D Tiles need a **Cesium ion token**. Otherwise build your own | Must build it: fetch, triangulate, LOD |
| Depth sharing (envelope hidden behind real towers) | Yes, a custom layer with `renderingMode: '3d'` shares the depth buffer | Yes, in interleaved mode | Yes | Yes |
| Polygon drawing / editing | **terra-draw** (MIT) + maplibre adapter. `@mapbox/mapbox-gl-draw` also works | `@deck.gl-community/editable-layers` 9.4.10 | Hand-rolled or plugins | Hand-rolled |
| Free key-less basemap | OpenFreeMap (verified), self-hosted Protomaps PMTiles | Same, through MapLibre | Imagery and terrain default to ion (token). Key-less options are limited | Raster XYZ only, and you build labels yourself |
| Bundle / laptop perf | maplibre-gl about 800 KB min plus three, tree-shaken. Smooth on integrated GPUs | +deck core, layers and mesh-layers (several hundred KB gz) | Heavy (several MB), globe-first, high GPU and memory | Light, but you write the map |
| Integration effort | About 100–150 lines for the custom layer (matrix from `defaultProjectionData.mainMatrix` × model matrix at the plot origin). Official MapLibre examples exist ("add-3d-model", globe, shadow, 3D Tiles with three.js) | Declarative layers, easy picking and transitions | High | Very high |
| Static-site friendly | Yes | Yes | Yes | Yes |

Notes:

- **MapLibre 6.0.0 shipped 2026-07-22**, and it releases about weekly (6.21.0 came out 2026-12-04). The breaking changes: **ESM only**, **WebGL2 required** (the constructor throws `GPUInitializationError` without it), `map.transform` removed, `#pragma maplibre`, and `setWorkerUrl()` needed with bundlers. Custom layers now get `getProjectionData` and better matrix types.
- **terra-draw adapter compatibility with MapLibre 6 is unverified.** The README says "MapLibre v4/5". The peer dependency is `maplibre-gl >=4`. A scan of the adapter's dist found it uses only public `map.*` methods (`addSource`, `addLayer`, `project`, `unproject`, `getCanvas` and similar), with no `map.transform` and no maplibre import. Risk looks low, but do a 30-minute spike first. The fallback is `maplibre-gl@5.24.1`.
- Avoid `threebox-plugin` (last release 2022) and `@dvt3d/maplibre-three-plugin` (pins `three@^0.178`). Write the thin custom layer ourselves.
- terra-draw features: polygon mode with `snapping` (`toCoordinate`, `toLine`, `toCustom`) and `validation: ValidateNotSelfIntersecting`. Select mode supports `coordinates.draggable`, `midpoints`, `deletable` and `snappable`, plus `resizable`. That covers the live plot editing we need.

### 4.2 Basemaps (no API key)

| Option | Key? | Limits / terms | Verdict |
|---|---|---|---|
| **OpenFreeMap** (`https://tiles.openfreemap.org/styles/{liberty,positron,bright,dark,fiord}`) | No | No view limits, commercial use OK, attribution "OpenFreeMap © OpenMapTiles Data from OpenStreetMap". **No SLA**, donation-funded. CORS `*` verified. `liberty` already has a `building-3d` fill-extrusion on `render_height`. | **Primary.** Use positron or a custom muted style, which looks client-ready. Hide its building layer when the Overture layer is on. |
| **Protomaps basemap** (self-hosted PMTiles extract + `@protomaps/basemaps` 5.7.2 styles) | No (self-host) | Daily planet builds; `pmtiles extract --bbox` for Bangkok. Needs a host with range requests (R2, S3, GitHub Pages) | **Fallback / hardening** if OpenFreeMap is slow or down |
| **CARTO** positron / dark-matter GL styles | **Yes, an API key is now required** (raster without a key shows a watermark). Free up to 1 M tile requests a month commercial, 5 M non-commercial | Style JSON still returns 200 | Not key-less, skip |
| **MapTiler** free tier | Yes | Free tier with limits (**unverified** current numbers) | Only if satellite imagery is needed |
| Satellite imagery | — | Esri World Imagery tiles are commonly used but have terms (**unverified** for this use case) | Nice-to-have for tracing plots. Decide with the client. |

### 4.3 Recommendation: MapLibre + three.js

- MapLibre gives the map, labels, camera, pitch and bearing. Context buildings use `fill-extrusion` (Overture PMTiles via the `pmtiles` protocol). Zoning overlays and road highlighting are vector layers, and drawing uses terra-draw. All of this is native, fast and needs little code.
- One **three.js custom layer** renders the envelope (translucent with crisp edges), the concept massings (solid, floor lines) and the setback lines on the ground. Using three.js gives full control over materials, outlines and optional shadows, which is what makes it look client-ready.
- Keep **deck.gl** as plan B if the team prefers declarative React layers and built-in picking. `SimpleMeshLayer` with our own geometry covers envelopes, but with weaker transparency and edge rendering.
- **Skip Cesium.** It is too heavy, ion-centric and globe-oriented for a 1 km scene.
- **Skip bare three.js.** We would have to rebuild map UX, labels and drawing.

---

## 5. Geometry libraries and approach

### 5.1 Library comparison

| Library | Version | Licence | Offset (buffer) | Booleans | Per-edge offsets | Notes |
|---|---|---|---|---|---|---|
| **clipper2-ts** | 3.0.0 (2026-12-02) | BSL-1.0 | Yes: `inflatePaths`, Join Round/Miter/Square, **open-path offsetting** (EndType Butt/Square/Round) | Yes, robust (integer core) | Not as one call; **compose per-edge open-path buffers** (below) | Actively maintained TS port tracking PolyClipping/Clipper2. ESM-only. Scale metres to integer mm. |
| clipper2-js | 1.2.4 (2024-01) | BSL | yes | yes | — | Stale. Prefer clipper2-ts. |
| clipper-lib (Clipper1) | 6.4.2 (2022) | BSL | yes | yes | — | Legacy |
| @turf/turf | 7.5.1 | MIT | `buffer` (via JSTS internally, geodesic-ish) | via polyclip | no | Good for lng/lat utilities (centroid, nearest point on line, bearing). Not for metric envelope maths. |
| polyclip-ts / polygon-clipping | 0.16.8 / 0.15.7 | MIT | no | yes | — | Fine booleans, no offset |
| martinez-polygon-clipping | 0.9.1 | MIT | no | yes | — | Older algorithm, edge cases |
| jsts | 2.12.1 (2024-11) | EPL/EDL | yes (`buffer` with cap/join styles, `BufferOp`) | yes | via composition | Heavy (about 500 KB). Port of JTS. Fallback if clipper misbehaves. |
| earcut | 3.2.4 | ISC | — | — | — | Triangulation of the roof and floor faces (with holes) |
| straight-skeleton (StrandedKitty) | 3.0.0 | MIT wrapper, **CGAL inside** | Skeleton → offsets | — | **Unweighted only** | CGAL's Straight_skeleton_2 is GPL-3 / commercial, so **licence risk** for client work (**unverified** whether the wrapper's MIT label is sound) |
| @matthewjacobson/str8 | 0.5.0 (2026-06) | MIT wrapper, CGAL 6.1 inside | Skeleton + offset contours | — | Unweighted | Same GPL concern. Young package. |
| manifold-3d | 3.5.5 | Apache-2.0 | 3D | **Robust 3D booleans** | — | Option B for envelope = intersection of 3D half-space solids. WASM, about 2.8 MB unpacked. |
| three-bvh-csg | 0.0.19 | MIT | 3D | 3D CSG on three meshes | — | Pre-1.0, less robust than manifold |
| proj4 | 2.23.0 | MIT | — | — | — | EPSG:4326 ↔ 32647 (UTM 47N), and 24047 for old deeds |

### 5.2 Recommended envelope algorithm

These steps were validated with a scratch proof-of-concept in Node: clipper2-ts 3.0.0 + earcut 3.2.4.

1. **Local metric frame.** Project the plot to metres around its centroid. Either use UTM 47N (EPSG:32647) via proj4, which matches BMA data, or a local tangent-plane / equirectangular projection (`x = R·Δλ·cos φ0`, `y = R·Δφ`). The error is far below 1 cm over a 300 m plot. **Never measure in Web-Mercator units:** at 13.7°N the scale factor is about 1.029, a **3% error**. When placing meshes in MapLibre use `MercatorCoordinate.fromLngLat(origin)` and `meterInMercatorCoordinateUnits()`.
2. **Sanitise.** Make the ring counter-clockwise, drop duplicate and collinear vertices, and reject self-intersections. Use terra-draw `ValidateNotSelfIntersecting` while drawing, plus `union([poly], NonZero)` as a repair pass (verified: a bow-tie splits into 2 valid parts). Snap vertices to 1 mm integers for Clipper.
3. **Per-edge setbacks.** buildable = plot − ⋃ᵢ buffer(edgeᵢ, dᵢ). Each edge is an *open path* inflated by its own dᵢ (road edge vs side/rear), then the buffers are unioned and subtracted from the plot. This gives exactly the set of points at least dᵢ from edge i, it handles concave and reflex corners, and it naturally produces MultiPolygons when a setback splits the plot. The naive alternative, intersecting inward-shifted half-planes, is **wrong for concave plots**.
   - PoC: an L-shaped 1,000 m² plot with a 6 m road setback and 2 m on the other edges gave 572.86 m² buildable in **0.43 ms per run**, so live updates on every vertex drag are trivial.
   - **Corner semantics decision:** `EndType.Round` gives true Euclidean distance, which adds arcs at reflex corners. `Butt` or `Square` give the perpendicular-only reading architects often draw. Make it a rule-engine parameter and confirm with the zoning track.
   - Remove slivers with an opening step: inflate by −w/2 then +w/2 (e.g. w = 2–3 m minimum buildable width). Drop parts under a minimum area.
4. **Height field as a minimum of planes.** Each height rule is a plane over the plan: a flat cap (`z = Hmax`) or a slope from a line (e.g. `z = k · distance to the far side of the road`, a linear function for an infinite line). The envelope roof is the **lower envelope** of these planes. Compute the region where plane j governs by clipping the buildable polygon against the half-planes `plane_j ≤ plane_k` for all k. Each half-plane is a big rectangle in Clipper. Every region is then planar, so lift its vertices with plane j's z, triangulate with earcut, and build walls by extruding each boundary edge from z = 0 to the lifted top. PoC: one region where the road slope governs (z 36–60 m) and one capped region, meeting exactly at z = 60. Distance to a *segment* (cone near segment ends) can be approximated by densified planes, or ignored if the rule says "line".
5. **Stepped envelopes** (different setbacks above a podium height, extra setbacks above 23 m and so on) are *stacked tiers*: compute a buildable polygon per tier with its own dᵢ, and take each tier's top from step 4 clipped to its height range.
6. **Concept massings** sit inside the envelope: e.g. podium = tier-0 polygon with the coverage limit, and tower = inset polygon or a rectangle fitted in the upper tier. Floors are slices at floor-to-floor spacing (`z = n·h`). KPIs come from the polygon area per floor.
7. **Option B (if rules become many and irregular):** build each constraint as a 3D solid (an extruded plot prism, sloped half-space slabs, cap boxes), then intersect them with **manifold-3d**. It is robust and simpler to reason about, but costs about 1 MB of WASM. Evaluate it after the MVP.
8. **Rendering pitfalls:**
   - Float32 jitter: build geometry in local metres around the plot origin and apply one model matrix.
   - Transparency: envelope with `transparent: true`, `depthWrite: false`, drawn after opaque massing, plus `EdgesGeometry` lines.
   - Avoid z-fighting with the ground and `fill-extrusion` by offsetting the setback lines a few cm.
   - Call `renderer.resetState()` every frame in the custom layer.

**Straight skeleton** is only needed for "every edge slopes inward" (hip-roof-like) envelopes. Thai rules appear to be front-road-driven (zoning track to confirm), and the minimum-of-planes method covers several roads. If a skeleton is ever needed with different slopes per edge, that is a *weighted* skeleton, which neither JS package supports. Use the minimum-of-planes or manifold approach instead.

---

## 6. Prior art and UX patterns

These are based on vendor sites and reviews, not hands-on trials.

| Tool | What it shows | Worth copying |
|---|---|---|
| **TestFit** (US) | Site solver: draw or import a site, pick a building typology (podium, wrap, tower and so on). Instantly shows units, parking, FAR and a pro forma, with side-by-side scheme comparison. | **Live KPI panel** that recalculates as you drag. Typology picker. Scheme compare. |
| **Archistar** (AU) | Site search, then zoning, setbacks, overlays and risk (flood, heritage). Generates "code-aware 3D concept schemes" across 10+ building types with yield, GFA and site coverage. Sun and overshadowing analysis. | **Rule lookup plus generated concepts** in one flow. Many concepts ranked by yield. |
| **Giraffe** (AU) | One map with parcels, zoning and contours. A "deal panel" with site area, zoned FSR, GFA and margin. Parametric massing with live area schedules, 3D views and reports. | **Deal/KPI panel pinned beside the map.** Parametric sliders. Exportable report. |
| **Autodesk Forma** (Site Design; Building Design launched 2026-04-07) | Auto-imports site context (buildings, terrain, roads). Zoning-like limits. Sun, daylight, wind and noise analyses. Compares proposals. | **Automatic context** on load. Analysis overlays. Proposal comparison. |
| **Deepblocks** (US) | Zoning-driven maximum envelope plus feasibility (**current status unverified**) | Max-envelope vs proposed-massing split |
| **BMA CPUD GIS portal** (cpudgiapp) | Web map of plan layers (zone colours, FAR, OSR, ordinances, draft plan) | Data source. Zone colours are familiar to Thai users (reuse the official palette from `LUP_COLOUR`). |
| **LandsMaps** (DOL app) | Parcel lookup by deed number, with parcel shape, area and appraisal price. ThaiD login required. | Thai developers already trace plots from it. Accept pasted UTM corner coordinates. |

**UX patterns to adopt:**

1. **Rule checklist** in the side panel. Each rule (zone permitted use, FAR, OSR, front setback, side/rear setback, road-width rules, height plane, ordinance overlays) shows its source (law and clause), the input value and pass, warning or binding status. Highlight the **binding constraint** in both the checklist and the 3D view (e.g. tint the plane that limits height).
2. **KPI panel:** site area, zone and colour, FAR, so max GFA; OSR, so minimum open space; max footprint; max height; envelope volume; then for the selected concept: GFA, floors, coverage, efficiency, rough unit count.
3. **Envelope / Massing / Both toggle.** The translucent envelope with edges over a solid concept is the standard look in Forma and Archistar.
4. **Edge labelling on the plot:** each edge gets a chip such as "Road · 6.0 m" or "Side · 2.0 m". Click to change the role or override. The frontage-road chip shows the width and its data source.
5. **Data-confidence cues:** estimated building heights hatched or paler; road width source badge; "draft plan" toggle clearly labelled as not in force.
6. **Shareable state in the URL hash** (plot coordinates, road, type, overrides). This suits a static site: no backend, and a link reproduces the scene for clients.
7. Camera presets (street-level from the road, 45° aerial, top view) and a one-click "screenshot / PDF summary".

---

## 7. Recommended stack

Versions are from the npm registry on 2026-12-05. Pin exact versions, and prefer versions at least about 2 weeks old.

| Purpose | Package | Version |
|---|---|---|
| Build | `vite` | 8.4.x |
| UI | `react`, `react-dom` | 19.3.x |
| Map | `maplibre-gl` | **6.20.x** (6.21.0 is 1 day old). Fallback `5.24.1` if terra-draw has v6 issues. |
| React map wrapper (optional) | `@vis.gl/react-maplibre` | 8.1.3 (peer `maplibre-gl >=4`) |
| PMTiles protocol | `pmtiles` | 4.5.0 |
| 3D | `three` | 0.187.0 (custom MapLibre layer, WebGLRenderer sharing the map's WebGL2 context) |
| Drawing | `terra-draw` + `terra-draw-maplibre-gl-adapter` | 1.40.0 + 1.5.0 |
| Clipping / offset | `clipper2-ts` | 3.0.0 |
| Triangulation | `earcut` | 3.2.4 |
| Geo utilities | `@turf/turf` (or individual `@turf/*` modules) | 7.5.1 |
| Projections | `proj4` | 2.23.0 |
| Optional 3D booleans (plan B) | `manifold-3d` | 3.5.5 |
| Alternative 3D layer (plan B) | `@deck.gl/core`, `@deck.gl/layers`, `@deck.gl/mesh-layers`, `@deck.gl/mapbox` | 9.4.2 |
| Alternative drawing (with deck) | `@deck.gl-community/editable-layers` | 9.4.10 |

**Data at runtime (all CORS-verified):**

- Basemap: `https://tiles.openfreemap.org/styles/positron` (or `liberty`)
- Buildings: `pmtiles://https://tiles.overturemaps.org/2026-11-18.0/buildings.pmtiles`, layers `building` and `building_part`
- Zoning: prebaked `public/data/bkk-landuse-2556.geojson` (from BMAGI_Planing/1), `bkk-ordinances.geojson` (/2) and `bkk-landuse-draft4.geojson` (Plan4BKK/7). Live fallback: `cpudgiapp.bangkok.go.th/.../query?f=geojson`
- Roads: prebaked BMA ROAD layers 0–2 (about 11k lines, roughly 10 MB GeoJSON, so convert to FlatGeobuf or PMTiles) or live bbox queries. Road geometry and class come from the Overture/OSM transportation layer or the OpenFreeMap `transportation` layer.

**Hosting:** any static host. Use Cloudflare Pages or GitHub Pages for the app. Put large PMTiles (if self-hosted) on Cloudflare R2 or similar. Cloudflare Pages caps files at 25 MiB. A build script (Node or DuckDB) refreshes the prebaked GeoJSON and checks the Overture release URL.

---

## 8. Decisions / open questions

**Proposed decisions**

1. Stack: MapLibre 6 + three.js custom layer + terra-draw + OpenFreeMap. deck.gl is plan B.
2. Buildings: Overture PMTiles at runtime with the height fallback chain and "estimated" styling. No Overpass at runtime.
3. Roads: auto-detect the frontage edge and road; width from the BMA register, then OSM lanes, then class default; always user-overridable, with the source badge.
4. Zoning: prebake the BMA current-plan land-use layer, the ordinance layer and the draft-plan layer. Centroid lookup plus a straddle warning.
5. Geometry: local metric frame; Clipper2 per-edge buffer difference; minimum-of-planes height field; earcut. No straight skeleton.

**Open questions**

- **Zoning track:** which road width do the rules use (right-of-way vs carriageway)? How are setbacks measured at reflex corners (round vs square)? Exact sloped-plane definitions (from which line, what ratio)? Are the BMA layer's FAR and OSR values (พ.5 = 10 / 3.0, ย.10 = 8 / 4.0) the gazetted 2013 figures, since some summaries quote different numbers?
- Should the tool offer the **draft 4th-revision plan** as a toggle (posted 2026-08-18, expected in force around late 2027)?
- **Licences:** BMA ArcGIS data has no stated licence, so ask CPUD or attribute clearly. Overture is ODbL for OSM-derived and CDLA/CC-BY for other parts; attribution is needed in the map footer. CGAL-based skeleton packages are GPL, so avoid them.
- **Overture release retention:** how long does `2026-11-18.0` stay online? Self-host an extract before the client demo.
- **terra-draw + MapLibre 6:** confirm in a spike.
- Satellite imagery for tracing plots: which provider and terms? Esri, MapTiler and Google each have terms or keys.
- Should build-time Google 2.5D height enrichment be done? It means work in Earth Engine or GCS, the 0–100 m clamp, and 2023 vintage.
- BMA 3D / LiDAR building data: worth a formal data request to CPUD if heights matter for the client.

**Could not verify**

- data.go.th (HTTP 403) and LandsMaps (TCP timeout) from our server; they may work from a Thai IP.
- Size of a Bangkok-only Overture buildings or Protomaps extract.
- Accuracy of Google 2.5D heights in Bangkok.
- Deepblocks' current product; MapTiler free-tier numbers; Esri imagery terms.
- Whether `straight-skeleton`'s MIT label is compatible with CGAL's GPL.

---

## Sources

Live endpoints tested (2026-12-05):

- Overpass API: https://overpass-api.de/api/interpreter
- Overture STAC catalog: https://stac.overturemaps.org/catalog.json · buildings PMTiles: https://tiles.overturemaps.org/2026-11-18.0/buildings.pmtiles · GeoParquet `s3://overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/*`
- BMA CPUD ArcGIS: https://cpudgiapp.bangkok.go.th/arcgis/rest/services · land use https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer/1 · roads https://cpudgiapp.bangkok.go.th/arcgis/rest/services/ROAD/ROAD_BMA/FeatureServer · draft plan folder https://cpudgiapp.bangkok.go.th/arcgis/rest/services/Plan4BKK
- Microsoft footprints index: https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv
- OpenFreeMap styles: https://tiles.openfreemap.org/styles/liberty · CARTO GL styles: https://basemaps.cartocdn.com/gl/positron-gl-style/style.json
- npm registry (`npm view <pkg> version`) for all versions listed

Documentation and articles:

- Google Open Buildings 2.5D Temporal (EE catalog): https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1 · project page: https://sites.research.google/gr/open-buildings/temporal
- Microsoft Global ML Building Footprints: https://github.com/microsoft/GlobalMLBuildingFootprints
- Overture buildings guide: https://docs.overturemaps.org/guides/buildings · schema: https://docs.overturemaps.org/schema/reference/buildings/building/ · PMTiles: https://docs.overturemaps.org/examples/overture-tiles/ · release notes 2026-08-19: https://docs.overturemaps.org/blog/2026/08/19/release-notes/
- MapLibre v5→v6 migration guide: https://maplibre.org/maplibre-gl-js/docs/guides/v5-to-v6-migration-guide/ · three.js examples: https://maplibre.org/maplibre-gl-js/docs/examples/add-3d-model/ , https://maplibre.org/maplibre-gl-js/docs/examples/add-3d-tiles-using-threejs/ · v6.0.0 release: https://newreleases.io/project/github/maplibre/maplibre-gl-js/release/v6.0.0
- terra-draw: https://github.com/JamesLMilner/terra-draw · modes guide: https://github.com/JamesLMilner/terra-draw/blob/main/guides/4.MODES.md
- OpenFreeMap terms: https://openfreemap.org/ · CARTO basemap terms: https://github.com/CartoDB/basemap-styles
- clipper2-ts: https://github.com/countertype/clipper2-ts · straight-skeleton: https://github.com/StrandedKitty/straight-skeleton · str8: https://www.npmjs.com/package/@matthewjacobson/str8 · CGAL Straight_skeleton_2: https://doc.cgal.org/latest/Straight_skeleton_2/index.html
- data.go.th BDCTL_POLYGON record: https://dev.data.go.th/en/dataset/bdctl_polygon
- LandsMaps ThaiD requirement (news): https://www.khaosod.co.th/monitor-news/news_6354780 , https://www.thansettakij.com/business/economy/566932 · guide: https://yotathai.com/landsmaps-guide
- BMA digital twin / LiDAR mention: https://pr-bangkok.com/insite/07-PRFLIP/files/basic-html/page143.html · GISTDA 3D city model study: https://acrs-aars.org/proceeding/ACRS2019/ThB1-1.pdf · METI/PASCO report: https://www.meti.go.jp/policy/external_economy/cooperation/oda/eukarya_pasco.pdf
- Bangkok plan revision timeline: https://www.nationthailand.com/news/general/40062056 · https://en.wikipedia.org/wiki/Bangkok_Comprehensive_Plan
- Prior art: https://www.archistar.ai/ · https://www.giraffe.build/ · https://www.testfit.io/testfit · https://www.aecplustech.com/tools/compare/testfit,autodesk-forma,giraffe-technology · https://resources.rework.com/tools/ai-tools/best-ai-tools-for-architects-2026

## Addendum: what Arnis (louis-e/arnis) uses, and what applies to Bangkok

Checked 2026-12-05 against commit `85c8285` (Apache-2.0). Arnis builds Minecraft worlds from real map data. `src/building_sources.rs` merges its building sources in this order, each filling only what the earlier ones left open:

| Source | Endpoint in Arnis | Covers Bangkok? | Use for us |
|---|---|---|---|
| OpenStreetMap | `overpass-api.de/api/interpreter`, or its own baked z13 archive `tiles.arnisproject.com/v1` (custom AOT format, built from Geofabrik extracts by `louis-e/arnis-tiles`) | Yes, same OSM data we measured | Roads, plus footprints and levels where tagged. The AOT archive is a custom binary format, not usable on the web. |
| Overture buildings | `overturemaps-extras-us-west-2…/tiles/<release>/buildings.pmtiles` (z14 range reads), GeoParquet as fallback | Yes | Same as our primary pick. Arnis also uses Overture's `sources[].record_id` to put Overture heights and levels back onto OSM buildings that lack them. It never overwrites a tag OSM already has. |
| Laser scans (LiDAR heights and roof shapes) | NRW, Bavaria, Netherlands (AHN), Switzerland, France, Luxembourg, Latvia, Estonia, USGS 3DEP, Canada | **No.** No Asian source. | None |
| Elevation | AWS Terrarium tiles, Mapterhorn | Yes (global) | Not needed. Bangkok is flat, about 0–2 m. |
| Land cover / tree canopy height | ESA WorldCover 2021, Meta/WRI canopy height | Yes (global) | Optional: trees or greenery in the site scene |
| Mapillary street imagery (facades) | `graph.mapillary.com` (needs a token) | Partial | No |

**Takeaway:** for Bangkok, Arnis has no data source we don't already have. It ends up with OSM plus Overture too. The one thing worth borrowing is **its approach to missing heights** (`infer_building_height` and `tagged_neighbour_heights` in `src/element_processing/buildings.rs`):
1. Use a mapped `height` or `building:levels`, from OSM or filled in from Overture, when there is one.
2. Otherwise pick floors from a table per building type and footprint size (e.g. apartments 3–6 floors, office over 1,000 m² 4–8 floors, unknown large footprint 3–4 floors or a hall).
3. Raise an untagged building halfway towards the heights of tagged buildings it shares a wall with. They measured that this cut height error in all five areas they checked against LiDAR, while copying the neighbour's height outright made some areas worse.

Their tables were tuned for Europe. Bangkok's inner districts have far more mid- and high-rise buildings, so we would raise the defaults for large footprints and mark every estimated height in the UI. Apache-2.0 lets us adapt the method with attribution.
