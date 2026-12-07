# Plot Envelope · Bangkok

**Live: https://bangkok-plot-envelope.pages.dev**

![A plot on Sukhumvit Road near BTS Bearing: the mid-rise and high-rise envelopes and a tower-on-podium design among the surrounding buildings](public/og.jpg)

Draw a plot on a 3D map of Bangkok, choose a building type, and see:

- **the rules that apply**, with the clause each comes from,
- **the allowed 3D envelope** that follows the plot outline (mid-rise and high-rise regimes),
- **concept designs** whose floor areas reconcile line by line, each with a pass/fail checklist,

all among real buildings and roads, updating live as you drag corners.

Scope: zone **ย.7** (medium-density residential) of the **2013 Bangkok Comprehensive Plan**, for **condominium, condo over shops, serviced apartment / dormitory, hotel and office**. Plots in other zones show the statutory FAR/OSR for information and say they aren't supported.

> Not legal advice. Zoning comes from BMA GIS; confirm with an official zone certificate (หนังสือรับรองการใช้ประโยชน์ที่ดิน).

## Run it

```sh
bun install        # install dependencies from bun.lock
bun run dev        # http://localhost:5173
bun test           # unit tests (bun:test)
bun run lint       # type-check + Prettier check
bun run build      # type-check + production build into dist/
```

Needs Bun 1.2+ (tested on Bun 1.4). The site is static: `dist/` can be served by any static host.

Deploy (Cloudflare Pages): `bun run extract-buildings` once (needs the `pmtiles` CLI), then `bun run deploy` with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set.

## How it works

```
src/
  engine/      pure TypeScript, no DOM: the rules and geometry (unit-tested)
    analysis.ts    site analysis: FAR, use gating, setbacks, regime B/C, governing road, rule lines
    envelope.ts    the geometry kernel: setback footprint, 2:1 planes, plate(z), exact volume
    designs.ts     concept designs: floor stacks, parking fixed point, area accounting, checklists
    customSpec.ts  Zod schema & sanitiser for custom building concepts (test fixtures in customSpec.fixtures.ts)
    customDesign.ts deterministic ย.7 custom concept generator (reconciled areas + compliance)
    roads.ts       matching plot edges to road centrelines
  ai/          lazy-loaded browser-only agentic Vercel AI SDK client (Claude 5.5 & Gemini 4; memory-only BYOK)
  store/       Zustand localStorage store for Custom AI chats, active spec & model choice (never stores keys)
  components/ui/ shadcn/ui primitives (Radix Dialog, Popover, Tabs, Button, Input, Badge, Separator)
  geo/         local metric frame (equirectangular at the plot centroid), plot edges
  data/        loaders for the baked data, zone lookup, example sites
  map/         MapLibre map, Overture buildings, three.js custom layer, terra-draw plot editing, Street View AR
  ui/          React HUD, ArchitectBot, prompt-bar Custom AI popover & AI Keys dialog
scripts/       build-time data bakes (BMA zoning, BMA road register, OSM stations)
public/data/   baked data, served as static files
```

- **One geometry kernel.** The buildable footprint is the plot minus a round buffer of each edge by its setback (clipper2). Height is the lower envelope of linear planes (the 2:1 road planes, plus the 23 m cap in the mid-rise regime), so the floor plate at any height is the footprint clipped by half-planes. The 3D envelope, the design generator and the checks all read this same geometry.
- **Live updates.** The envelope recomputes on every drag frame (typically < 5 ms). Designs are debounced (90 ms) and take 15–50 ms on typical plots.
- **Roads.** Each plot edge is matched to the BMA road register (right-of-way widths) and to OSM roads read from the basemap tiles already on screen. Widths are labelled by source: *BMA register*, *class default · estimate*, or *your input*. Every edge can be corrected by hand.
- **Unclear law → conservative default + a visible toggle.** See the *Assumptions* tab: FAR bonus, parking excluded from GFA, corner-plot relaxation, station proximity, road continuity.
- **AI Custom Building Studio (`Custom`).** Describe or refine a custom building in plain English in a compact shadcn/ui prompt-bar popover (`ArchitectBot` avatar, live `thinking-orbs` shaping orb, live tool-call pills, popover model selector, dedicated AI Keys dialog) using your own **Claude** (`Opus 5.5` / `Sonnet 5.5`) or **Gemini 4** (`Neon` / `Carbon` / `Hydrogen`) API key via the Vercel AI SDK. The agent edits the 3D model live through tool calls (sculpting twist/taper/chamfer/tiers, boutique twin towers + sky-bridge, 8 facade patterns, custom materials, and 14 freeform 3D elements) while the deterministic ย.7 engine still enforces every setback, 2:1 plane, FAR, OSR, and parking rule. Chats, selected model, and custom building state persist locally in `localStorage` (`bkk-custom-ai-v1`) via Zustand; **API keys stay strictly in React memory and are never stored in `localStorage`, `sessionStorage`, cookies, or URLs**.

The reasoning behind each technical decision is in [`docs/build-log.md`](docs/build-log.md). The legal research and the build spec are in [`docs/research/`](docs/research/).

## Data

| Data | Source | How it is used |
| --- | --- | --- |
| Land-use zones (2013 plan) | BMA CPUD GI Platform | baked to `public/data/bkk-landuse-2556.geojson` (`scripts/bake-zones.mjs`) |
| Road register (right-of-way widths) | BMA GI Platform `ROAD_BMA` | baked into 0.05° cells under `public/data/roads/` (`scripts/bake-roads.mjs`) |
| Planned road widening | BMA GI Platform | baked to `public/data/widening-lines.geojson` |
| Mass-transit stations and platforms | OpenStreetMap via Overpass | baked to `public/data/stations.json` (`scripts/bake-stations.mjs`) |
| Buildings and heights | Overture Maps (PMTiles release `2026-11-18.0`) | the ย.7 area is extracted and self-hosted (`scripts/extract-buildings.mjs`); heights are mapped where the source has them, otherwise **estimated** from the building class and drawn paler |
| Basemap and road geometry | OpenFreeMap (OpenMapTiles schema, © OpenStreetMap contributors) | streamed (Dark & Light vector styles + road layer for Satellite Hybrid) |
| Satellite imagery | Esri World Imagery (© Esri, Maxar, Earthstar Geographics) | streamed in Satellite Hybrid mode |
| Street-level AR (optional) | Google Maps JavaScript API (Street View) | optional live 3D AR overlay (`VITE_GOOGLE_MAPS_KEY` or session-only BYOK); zero-key 3D Eye-Level View fallback included |

FAR and OSR come from the statutory table in the 2013 regulation, not from GIS attributes. Re-run the bakes with `bun run bake` (zones), `bun scripts/bake-roads.mjs` and `bun scripts/bake-stations.mjs`.

Overture keeps each release's PMTiles for only about 60 days (`2026-11-18.0` expires around 2027-01-18), so the deploy carries its own extract: every ย.7 polygon's bounding box plus a 1.3 km margin, unpacked into one gzip file per z14 tile (94 tiles, 59 MB) with a manifest of which tiles exist. Static tiles rather than one PMTiles archive because Cloudflare Pages caps files at 25 MiB and ignores HTTP Range requests. A MapLibre protocol handler (`resolveBuildingsSource` in `src/map/buildings.ts`) fetches and decompresses them. Without the extract (a fresh clone running `bun run dev`), it streams the Overture release instead. To build the extract, install the [`pmtiles` CLI](https://github.com/protomaps/go-pmtiles) and run `bun scripts/extract-buildings.mjs`.

## Known limits

- Zone ย.7 only. Built-in typologies cover condominium, condo over shops, serviced apartment / dormitory, hotel, and office, plus custom concepts derived from them.
- Most Bangkok buildings have no mapped height in the open data. Those heights are estimates and are marked as such (legend and hover).
- Road continuity to a wider road (ข้อ ๓๖) can't be checked from data; it is an assumption toggle, on by default and flagged on the rule.
- Under-construction transit stations are not counted.
- Context buildings are self-hosted for the ย.7 areas only; elsewhere the map shows roads but no buildings.
- Concept designs are massing studies: simple floor stacks and area splits, not architectural layouts.

## Licences

Code: [MIT](LICENSE). Data: BMA (Bangkok Metropolitan Administration), © OpenStreetMap contributors (ODbL), Overture Maps Foundation (ODbL / CDLA-Permissive per source), OpenFreeMap / OpenMapTiles.
