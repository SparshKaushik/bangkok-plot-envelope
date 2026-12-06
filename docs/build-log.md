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

## Block 2: roads, stations, rule engine (2026-12-05)

- **Road register baked into a 0.05° grid** (75 cells, 4.8 MB total, ~64 KB per cell): the app fetches only the 1–4 cells around the plot. 18,938 line parts from BMA ROAD_BMA layers 0–2.
- **OSM road geometry comes from the basemap tiles already on screen** (`querySourceFeatures` on OpenFreeMap's `transportation` layers), so there is no Overpass call at runtime and no extra download. OpenMapTiles carries no `lanes`, so the OSM fallback is a class default (primary 30 m, secondary 20 m, tertiary 16 m, minor 8 m, service 5 m), labelled "estimate".
- **Register sanitising deviates slightly from the spec:** dropping every row where right-of-way ≤ carriageway would drop most sois (e.g. 7 m / 7 m is plausible for a soi with no footpath). Only rows with ROW < carriageway, < 3 m or > 80 m are dropped.
- **Main Sukhumvit Rd (a DOH highway) is not in the BMA register**; it is picked up from OSM as a trunk/primary road and treated as public.
- **Public vs private (D9):** an edge is public if it matches a BMA register line, or an OSM motorway/trunk/primary/secondary/tertiary. Unmatched minor/service roads default to private; one checkbox flips it.
- **Edge matching:** 3 samples per edge, ≥ 2 must be within min(W/2 + 5, 25) m of a centreline, < 20° off parallel and on the outer side of the edge. Long BMA polylines have vertices ~250 m apart, so "nearby" is tested per segment, not per vertex (a bug found on Pridi Banomyong).
- **Stations baked from OSM** via Overpass at build time: 191 operational stations (BTS, MRT Blue/Purple/Pink/Yellow, ARL, SRT Red, Gold), 155 platform ways. Under-construction stations are tagged `construction:railway=station` in OSM and are excluded (D4). 28 SRT intercity stations excluded. Overpass needed an explicit User-Agent (406 without it).
- **Station distance** = plot boundary to nearest platform polygon; the station point is used only where no platform is mapped (it can understate eligibility by ~100 m).
- **Road continuity (ข้อ ๓๖)** can't be checked from data, so it is an assumption toggle, on by default and flagged "assumed — verify" on the use-gating rule. This is the one place the default isn't the strictest reading; turning it off makes every road-branch exception fail, which would misreport obvious cases like Sukhumvit.
- **Governing road for 2:1 (D6):** the public road nearest the building = smallest road setback; ties go to the narrower road (conservative). On a corner plot in regime C both setbacks are 6 m, so the narrower road governs unless the R1c toggle is on.
- **Private soi edges** take max(R3 for their width, 3 m neighbour-land setback), because a private soi is someone else's land.
- **Engine is pure TS with unit tests** (21 tests): R3 worked table, regime C setbacks, FAR bonus cap, condo/hotel/office gating incl. frontage length and continuity, R10 thresholds, B cap strictly < 10,000 m², 2:1 plane values, corner tie-break, no-frontage case, hotel parking scale, large-building parking, open-space max.

## Block 3: envelope geometry kernel (2026-12-05)

- **One kernel for footprint and height:** footprint = plot − ∪ round buffers of each edge (as an open path) by its setback (clipper2-ts `inflatePathsD`, precision 3 dp ≈ 1 mm, arc tolerance 5 cm), then a 2 m morphological opening to drop slivers nobody could build on.
- **Height = lower envelope of planes:** every 2:1 plane is z = 2·(distance to the far road boundary) and so is linear; the footprint is split into regions by half-plane clipping, one plane per region. Volume is exact (area × height at region centroid), with no voxels or sampling.
- **plate(z) = footprint ∩ {all planes ≥ z}**, the same half-plane clip, so the design generator and the 3D mesh read the same geometry.
- **Regime B caps at 23 m** as a flat plane in the same lower envelope; regime C has no cap (the 2:1 plane and FAR bind).
- **3D envelope mesh:** earcut-triangulated region tops + vertical walls along the outer boundary, translucent with crisp edges; B green, C purple, footprint dashed on the ground.
- **Arc approximation:** the L-plot test accepts ±1.5 m² against the analytic 752 m², because round buffers are polygonised.

## Block 4: concept designs (2026-12-05)

- **Three generators, all reading the envelope plates:** mid-rise block (fills envelope B, deck ≤ 22.9 m), tower on podium (regime C; parking podium at 3.0 m floors, slender tower strip at the back of the plot ≤ 54 m long), EIA-light block (stays under 80 units / 4,000 m² usable; not offered for office).
- **Every floor is clipped by the 2:1 plane at its top + 1.5 m parapet**, so stepped massing comes from the law, not a hand-picked setback.
- **Parking is a fixed point:** required bays depend on units/GFA, which depend on how much floor parking takes; solved by iteration (≤ 8 rounds, converges in 2–3). Parking fills from the bottom and never goes into a tower.
- **Area accounting reconciles by construction:** each floor stores main/parking/lobby areas; totals are sums of floors and unit tests assert floors → totals → FAR/OSR all agree.
- **Lobby scales with the type:** hotel 30% of the ground floor (200–1,200 m²), others 12% (100–450 m²). A flat 35% made a 1,000 m² office have no office space.
- **Partial top floors under 40% of a typical plate are dropped**, and caps (GFA, use gating, EIA) are taken off the top floors, not spread thin.
- **Checks are independent of the generator:** setback compliance is re-tested as a polygon difference against the footprint; 2:1 is checked at every vertex of every floor top; R10/fire road/roof pad (10 × 10 m → inradius ≥ 5 m) for regime C.

## Block 4b: fixes after first browser pass (2026-12-05)

- **Road candidates refresh on map `idle`:** computed before tiles loaded they were empty and never retried. Now re-queried on every idle, applied only if the candidate set changed (keyed by source + first vertex + length), so there's no render loop.
- **OSM fragments of one road are matched as one line:** vector tiles clip roads at tile seams, and a 50 m edge at a seam saw 2–4 vertex pieces none of which covered 2 of 3 samples (Sukhumvit at Bearing went undetected at zoom 17.6). Fragments are grouped by name + class.
- **Shareable URL state:** plot, type, toggles, edge overrides and selected design go into `#s=` (base64url JSON, validated on load). Hash rather than query so static hosting needs no rewrites.
- **Examples carry a real plot**, so one click shows a full result instead of an empty map.

## Block 5: polish (2026-12-05)

- **Road refresh no longer waits for `idle`:** in a software-GL browser the map rendered 4 frames in 7 s and never went idle, so Sukhumvit was never picked up after a fly-in. Candidates now refresh on basemap `sourcedata` (tile loaded) and `moveend`, throttled to 400 ms; a "Detecting roads…" note shows until the basemap source reports loaded.
- **One layout breakpoint at 1180 px:** wide screens get two side panels; narrower screens get a single panel with "Site & inputs" / "Envelope & designs" tabs; ≤ 720 px it becomes a bottom sheet (58% height) with the legend on top and compact attribution. `fitPlot` padding follows the same breakpoints.
- **Floating map legend** for everything drawn: mapped vs estimated context heights, envelope B/C (only those shown), and massing colours by use.
- **Building hover tooltip** shows the height, whether it is mapped or estimated, the basis ("default for class …") and the data source. The class-default table is defined once and drives both the style expression and the tooltip, so they can't drift.
- **Prettier added** (print width 140, single quotes) and run over all TS/TSX in one formatting-only commit.
- **Vendor code split** (rolldown `codeSplitting` groups): app 28 KB gz, react 68, geometry libs 66, three 132, maplibre 298. Vendor chunks load in parallel and stay cached across deploys.
- **Clipper work cut ~10× on many-vertex plots:** (1) a half-plane clip first tests all vertices: all inside → unchanged, all outside → empty (exact, the half-plane is convex), which skips most clipper calls in floor plates and regions; (2) region clipping goes in order of how much each other plane undercuts, so regions shrink fast; (3) runs of edges with the same setback buffer as one round-joined polyline, which is exactly the union of the segment buffers. 200-vertex curved plot: designs 1.8 s → 0.1 s, envelopes 95–185 → 36–87 ms.
- **Robustness tests** (12): tiny, sliver, collinear, duplicate vertices, no road, corner, island block, 10 ha, 200 vertices, comb-shaped, absurd road widths, water edge. The engine never throws or returns NaN, and an infeasible design always carries a reason.

## Block 6: robustness (2026-12-05)

- **Number inputs keep a draft while typing:** clamping on every keystroke turned "12" into "22" (the "1" clamped to the 2 m minimum). Valid values apply live; out-of-range ones are flagged and snapped to the range on blur or Enter.
- **Plot coordinates rounded to 7 dp before terra-draw:** it silently rejects features with more than 9 decimals, so a hand-edited or generated share link restored nothing.
- **Road search radius grows with the plot** (400 m + farthest vertex), so edges of a large plot aren't outside the search window. Plots > 5 ha get a note that they are treated as one plot.
- **Outside Bangkok** now says the plot is outside the 2013 plan map, rather than "No zone at this point".
- **Thai labels:** `name_int` dropped from the label fallback because it falls back to the Thai name, which the basemap fonts render as boxes.
- **Failure screens:** no WebGL 2 (checked before creating the map, plus constructor errors and context loss) and basemap style failing to load each show a plain-language card instead of a blank page. Tile errors after load are ignored (they are survivable).
- **Dead spike code removed** (the `?spike` orange prism and its helper).

## Hosting prep (2026-12-05)

- **Host: Cloudflare Pages; repo SparshKaushik/bangkok-plot-envelope; MIT** (the user's choices).
- **Overture buildings self-hosted for the ย.7 area:** `pmtiles extract` over each ย.7 polygon's bbox + 1.3 km (61 MB, z14), so the map keeps working after Overture drops the release (~2027-01-18). All of Bangkok would be 202 MB.
- **Static z14 tiles, not one archive:** first tried splitting the PMTiles archive into 20 MiB parts (Pages' 25 MiB file limit) behind a chunked byte-range source. It worked locally, but on deploy Cloudflare Pages answered `Range` requests with `200` and the whole 20 MB part. So the extract is unpacked into one gzip file per z14 tile (94 files, 59 MB, largest well under the limit) plus a manifest listing which tiles exist. A MapLibre `addProtocol` handler fetches a tile, decompresses it with `DecompressionStream`, and returns an empty tile without a request for anything outside the extract (no 404s, and Pages' SPA fallback can't send HTML as a tile). Falls back to streaming the Overture release when no manifest is deployed (e.g. a fresh clone).
- **Layer order kept** by awaiting the manifest before adding layers on `style.load`, so buildings still sit under the three.js layer (translucent envelopes must draw after the buildings behind them).
- **Edge labels were drifting right:** setting `className` on the marker element wiped MapLibre's `maplibregl-marker` class (`position: absolute`), so the labels flowed inline and each was shifted by the width of the ones before it. Now `classList` is used, and labels sit 5 m outside each edge midpoint.

## Spec gap pass (2026-12-05)

- **R14 front open space added:** with no public-road frontage, the widest private access road gets a 12 m front band (6 m applies only at ≤ 3 storeys; the mid-rise designs here are 4–7, so 12 m is the conservative default). A binding rule line explains it. A plot touching no road at all gets a "no road access" warning instead.
- **R4 corner splay added, and shown to never bind on a building:** the R3 setback for a 3–8 m road is ≥ 2 m. At a corner of angle θ the setback tip is 2/sin(θ/2) from the vertex and the 4 m splay's hypotenuse is 4·cos(θ/2) away, so the splay cuts deeper only if sin θ > 1. It is kept in the geometry (harmless), listed as a rule for the fence line, and a test pins the property.
- **Cancel drawing restores the previous plot:** Redraw used to wipe the plot immediately, and Esc only dropped the half-drawn polygon while the UI stayed in drawing mode. Now Esc or a Cancel button leaves drawing mode and puts the old plot back. The EIA check now reads definite ("EIA required" / "Close to the EIA threshold" / "No EIA needed") rather than a question.

## Independent review fixes (2026-12-05)

A separate review agent read the engine cold; its confirmed findings and what changed:

- **Governing road per regime:** the 2:1 plane was measured from the road with the smallest setback in regime B, then reused for C. In C every setback is 6 m, so the tie-break (narrowest public road) now picks the governing road per regime.
- **Corner relaxation (toggle) applies the wider road's width** only where the two roads meet at a plot corner and the narrower road's frontage is ≤ 60 m. Before, it changed nothing in the geometry.
- **Total floor area cap separate from counted GFA:** with "parking excluded from GFA" on, the mid-rise could exceed 10,000 m² of total floor area (the building-control threshold counts parking). The allocator now trims to both caps.
- **Parking fixed point no longer drops 15% of spaces:** it now falls back to a binary search on spaces placed when plain iteration oscillates under a cap. Space counts use one rounding everywhere: a 1,674.9999 m² parking area was 67 spaces in the solver and 66 in the totals, so a design could fail its own parking check.
- **R10 frontage respects the road-continuity toggle**, like use gating.
- **Planted half of the OSR checked for real:** in high-rise, the 6 m fire road (MR33 ข้อ3) must be paved, so planted area = open space outside the 6 m ring around the ground floor. The tower generator pulls its podium in until that covers half the OSR (secant search on the inset; bisection fallback). New toggle *grass-block fire road counts as planted*, default off, because the law doesn't say whether grass-block satisfies both. The fire-road check now tests that the 6 m ring stays inside the plot (it was always true).
- **Plot with no road edge** gets a failing "Road access" check on every design, not only a warning in the rules.
- **Share links validated:** toggles are whitelisted, and edge overrides are type-checked and clamped, so a hand-edited link can't inject odd values.
- **Speed:** `inradius` bisected from 60 m; deep insets of a 200-vertex outline are slow in clipper2 (~0.5 s). It now simplifies to 10 cm and searches only up to 2A/P (an upper bound). The 200-vertex plot computes designs in ~170 ms.
- **Not changed:** the roof-pad test uses the inradius of the top plate (≥ 5 m), which is necessary but not sufficient for a 10 × 10 m square. Kept as an approximation; the label says "≈".

## Dark Studio HUD, architectural 3D models, typologies & Street View AR (2026-12-05)

- **Drag-to-rotate fixed:** MapLibre 6.19 defaults `dragRotate` to `movement: 'circular'` (which reverses horizontal drag direction above vs. below screen center) and `bearingSnap: 7`. Switched to `dragRotate: { around: 'pointer' }` and `bearingSnap: 0` with `maxPitch: 85`.
- **Prototype A dark-mode Studio HUD:** replaced the dual 380 px / 400 px sidebars with a full-bleed dark glassmorphic HUD (top-left brand/zone/type pills, top-right layer/Street/Rules/Assumptions/Share bar, bottom-center Design Dock, on-map Edge Popover, and centered Breakdown/Rules/Assumptions modals). MapLibre controls now stay anchored 12 px from the viewport edges in all states.
- **Load-time optimizations:** (1) split the 30 ย.7 polygons into a 74 KB fast-path `bkk-y7-fast.geojson` loaded first while the 1.7 MB full Bangkok zoning file fetches in the background (`onFullZonesReady`); (2) bundled `buildings.json` statically via `import.meta.glob` to remove the serial manifest fetch waterfall; (3) added an in-memory 60-tile cache in the `bkk-bldg` protocol; (4) lazy-loaded `GoogleStreetViewAR` and removed the 90 ms artificial debounce on discrete plot loads.
- **Upgraded concept design typologies:** Mid-rise carves a single-ring U-shaped daylight courtyard (~15 m wings) on larger plots; Tower on Podium adds a top-floor crown setback while preserving the 10 × 10 m roof pad; EIA-light terraces its top floors; `Design.site` exports exact legal fire-road and planted OSR rings.
- **Arnis-inspired procedural architectural models:** cached canvas PBR facade textures (albedo, roughness, warm/cool lit evening windows) mapped in true world metres per building type and floor use, recessed glazing behind slab edges with vertical fins, rooftop parapets, mechanical overrun, condo/hotel sky-pool and timber deck, high-rise 10 × 10 m helipad marking, podium green roofs, and instanced low-poly trees on the legal planted OSR ground.
- **Google Street View + Three.js 3D AR overlay:** pixel-locked to Google's live WebGL camera matrix (`f = (W/2)·2^(zoom−1)`, zoom 0–4, vFov 15°–90°, heading-then-pitch, no roll) with synchronous same-frame redraw on `pov_changed`/`zoom_changed` (0.00 px drag/flick/zoom lag; 0.0–0.9 px median spin error across desktop & phone). Hides cleanly during Street View panorama fly-through moves and re-anchors once the new panorama tiles draw (zero bad frames across 22 moves). Near-side only, depth pre-pass opacity blending, 4-axis alignment nudge, session-memory-only BYOK input, and 1-click zero-key 3D Eye-Level fallback.
- **Orbit & touch controls overhaul:** switched `dragRotate` from `around: 'pointer'` (which raycast to distant ground and swung wildly when pitched) to `{ around: 'center', movement: 'linear' }`, added a capture-phase `Option/Alt + drag` / middle-drag controller ahead of TerraDraw, protected multi-touch pinch/twist/pitch from TerraDraw, and added `Q`/`E` turn shortcuts with a bottom-left camera hints pill.
- **Light/Dark theme, Street ▾ menu, Regime A/B/C labels & popup fix:** added optional Light/Dark theme switch (persisted in `localStorage`, restyling HUD, MapLibre Positron/Dark basemap, Overture buildings, and Three.js lighting without losing the plot); replaced 2-step Street button with a 1-click `Street ▾` dropdown (Google Street View AR / 3D Eye-Level View / Open in Google Maps); relabeled `Fits B`/`Fits C` to `Mid-rise (B)`/`High-rise (C)` with a plain-English Regime A/B/C explainer; clipped the visual Envelope C 2:1 prism smoothly above the active building with an open-sky rim; fixed `.hp-tag.map` CSS collision with `.map { position: absolute; inset: 0 }`.
- **Verified vacant ย.7 examples & animated building demolition:** replaced occupied Pridi/Ekkamai examples with two satellite- and Street-View-verified vacant lots inside ย.7 (`Chaloem Phrakiat R.9`, 2,561 m² on 24 m road; `Soi Sam Thahan`, 1,351 m² on 6 m soi) alongside `BTS Bearing`. Added Clipper2 collision detection for on-site & nearby (< 3 m) Overture buildings plus an animated 1.3 s 3D demolition simulation (seismic shake, staggered collapse, instanced tumbling rubble, billowing dust ring, and Restore undo).

## Hybrid satellite, layer-depth & trackpad orbit fixes, per-building demolition & Street View AR stability (2026-12-06)

- **Hybrid Satellite basemap mode:** added zero-key Esri World Imagery raster tiles under translucent Overture 2026-11-18 3D buildings and subtle white OSM road lines/labels (retaining `openmaptiles` so road detection still runs); 3-way Dark / Light / Satellite pill persisted in `localStorage`.
- **3D layers moved above bridge/road layers:** stopped inserting Overture extrusions and the Three.js custom layer below `firstSymbol` (which placed them under elevated road/bridge layers and clipped building roofs); layer stack now finishes with buildings → collision highlights → `three-layer`.
- **Custom linear right-drag orbit:** disabled MapLibre's `dragRotate` (whose two-finger press-drag reversed direction mid-sweep on Mac trackpads) and handled right-button drag past a 4 px threshold inside our capture-phase linear orbit controller, replaying short right-clicks (< 4 px) to TerraDraw so vertex deletion still works cleanly.
- **Per-building collision tracking, on-map highlights & left-of-dock Collision Card:** replaced boolean demolition with per-building `demolishedIds`/`demolishingIds` so expanding a plot keeps earlier demolitions and flags newly overlapped buildings as standing; added colour-coded 3D map highlights (amber on-site, gold nearby, rose/cyan hover) and a per-building Collision Card to the left of the bottom Design Dock with hover highlight and individual Demolish/Restore.
- **Randomized 3D demolition variations:** each building randomly plays one of three 3D animations: controlled implosion (~1.4 s), a mobile lattice wrecking-ball crane driving onto the nearest OSM road segment (~2.85 s), or 100 instanced yellow hammer-wielding minions dismantling it floor by floor (~3.0 s).
- **Auto-select best feasible variant on example switch / new plot:** selects the highest-GFA feasible design automatically until road detection settles (preserving explicit design index in shared URLs).
- **Chaloem Phrakiat R.9 Street View AR fix:** fixed building disappearing during look-around pauses and step transitions by ignoring duplicate `pov_changed` events while a pointer is down (`isMoveStep`), clearing pending click intents on move end or drag (`isClick`), keeping the start viewpoint stable across background road refreshes (`sameViewpoint`), cloning AR materials so opacity fades don't leak onto the map, and fixing instanced-tree depth pre-pass.
- **Satellite Hybrid context buildings:** reverted roof-photo draping (too visually busy/noisy) in favour of clean, solid sunlit architectural stone extrusions (`#d6d3cc` / `#c3c8d0`, 0.88 / 0.74 opacity) so surrounding 3D context reads crisply over Esri imagery while keeping the proposed design as the visual hero.
- **Large-plot multi-tower clusters & procedural architectural variety (`designs.ts`, `designMesh.ts`):** large high-rise programmes now split into staggered 2–4 tower clusters with ≥ 14 m daylight separation and a 45-floor realistic tower cap (replacing single 90-floor corner needles), with landscaped podium sky parks (walks, palms, resort pool, loungers, pergola), per-type architectural facades and illuminated crowns (Hotel bronze/gold + arrival canopy, Office curtain wall + solar/chillers + cyan rail, Condo balconies + pool canopy), boutique terracotta terrace planters on EIA-light, and courtyard gardens on U-shaped mid-rise blocks.
- **Z-fighting elimination (`designMesh.ts`):** stopped emitting `slab.cap` beneath exposed roofs, podium sky parks, and terraces, added `polygonOffset` and clean depth separation on pools/decks/ground OSR/fire roads, separated Condo balcony glass (`0.04 m`) from privacy fins (`0.18 m`), and removed the rigid 26×26 m podium checkerboard grid.
- **Bulk demolition & giant-plot scalability (`demolition.ts`, `collision.ts`, `CollisionBanner.tsx`, `designs.ts`, `designMesh.ts`):** bulk demolitions > 12 buildings pick up to 12 hero animations (≤ 3 cranes, ≤ 3 crews) and merge the remaining 100–400 buildings into one wave-collapse mesh + shared rubble/dust pool (250 buildings: 575 ms → ~25 ms setup, 6,978 → 67 draw calls, 47.8 s → 3.4 s); AABB pre-filtering cuts 2,083-building collision scans 3.5× (17–20 ms); Collision Card caps default DOM rows to 25 with `Show all`; giant 10–25 ha plots build clean phase-1 multi-tower clusters (up to 6 towers) in 10–62 ms with ≤ 66k building vertices and ≤ 56 ms mesh rebuilds.
- **Two additional Bangkok building types (`mixed` & `dorm`):** added **Condo over shops** (ground-floor street-facing retail at 4.5 m height, reconciled `retailArea`, proportional retail parking 1/60 m², ย.7 commercial + residential use gating, illuminated ground shopfronts with awnings) and **Serviced apartment / Dormitory** (22 m² rooms above MR55's 20 m² minimum, 2.85 m floor height, earlier 80-room EIA trigger, compact 5-bay studio facade with Juliet rails).
- **Switched all tooling to Bun (`bun.lock`, `bun:test`, `bun --bun`):** removed `package-lock.json` and `vitest` (which spawned 8 Node.js worker isolates), migrated all 8 test files (297 tests) to native `bun:test`, and updated `dev`, `build`, `lint`, `format`, `bake`, and `deploy` scripts to pure Bun.


