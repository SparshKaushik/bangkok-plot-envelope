# Build spec: Bangkok plot feasibility tool (zone ย.7)

This combines research tracks [01 Comprehensive Plan](01-bangkok-comprehensive-plan.md), [02 Building Control rules](02-building-control-rules.md) and [03 Site data and stack](03-site-data-and-stack.md). Rule IDs (R1…) refer to the master table in 02. Written 2026-12-05 11:20 UTC; the deadline is 2026-12-07 10:37 UTC.

## 1. What the tool answers

A developer draws a plot on a map of Bangkok, sets the road(s) it faces and picks a building type. The tool shows:

1. **Rules that apply**, with each value, its legal source (Thai clause and English) and whether it binds.
2. **The allowed envelope** in 3D: the largest volume all the geometric rules permit, following the real plot outline.
3. **At least 2 concept designs** that fit, each with floor areas that add up and a pass/fail checklist.
4. All of it **in 3D among the real buildings and roads**, updating live with no reload.

## 2. Scope calls

| # | Decision | Why |
|---|---|---|
| S1 | Model the **2013 Bangkok Comprehensive Plan** (in force, extended by statute; amended 2026 only for factories and state medical uses). Don't model the draft 4th revision. | The draft is not law, still faces about 5,000 objections and a lawsuit, and renumbers zones (draft ย.7 ≠ 2013 ย.7). Mention it only as a note. |
| S2 | **Single zone: ย.7** (orange, medium-density residential, FAR 5, OSR 6%). | Common in inner and transit-belt Bangkok where condos get built. Its rules turn on road width and station distance, so the road input really changes the answer. |
| S3 | **Building types: Condominium (อาคารอยู่อาศัยรวม), Hotel, Office.** Deferred candidates, to add only if time is left **and only after the user approves each one**: condo over shops (~2 h), serviced apartment/dormitory (~1 h), townhouse/shophouse (~6–8 h, needs a second generator). | They differ on every axis: open space 30% vs 10%, use gating (condo > 10,000 m² needs a 30 m road or a station; hotel > 50 rooms needs a 16 m road or a station; office > 10,000 m² is banned), and parking ratios. Townhouses need a different geometry generator, so they are out. |
| S4 | A plot outside ย.7 is detected from the BMA zone layer and shown as **"outside the supported zone"**, with FAR/OSR from the **statutory 2013 table** (not the GIS attributes, which carry at least one error) marked *informational*, plus a "jump to a ย.7 example" button. Nothing else is computed. | "One zone, done properly." Better to refuse clearly than give half-right answers. (Revised after second opinion.) **User: revisit supporting more zones if time is left at the end.** |
| S5 | Where the law is unclear, **default to the conservative reading and show a toggle**, labelled with the clause. | A developer would rather be told less is allowed than be surprised later. Toggles make each judgement call visible and testable. |

## 3. Rules for ย.7 (computation order)

W = right-of-way (เขตทาง) of a road, plot boundary to plot boundary, not the carriageway (02 §definitions). GFA counts all enclosed floor area (S5; see D1).

### 3.1 Intensity (Comprehensive Plan)
- **FAR ≤ 5.0** → GFA_max = 5 × site area. Bonuses (ข้อ ๕๒ affordable housing, ๕๕ rainwater retention, ๕๖ green certification) together ≤ +20%, i.e. FAR ≤ 6.0. **Shown as toggles, off by default** (each needs a commitment the tool can't verify).
- **OSR ≥ 6%** of the GFA actually built must be open space (unroofed, or a structure ≤ 1.20 m with nothing above). **At least half of it must be permeable and planted.**
- Use gating:
  - Condo GFA > 10,000 m² is allowed only if (a) on a public road with W ≥ 30 m, or (b) within 500 m of a mass-transit station. Per project, not per building (D3).
  - Hotel > 50 rooms needs W ≥ 16 m or a station within 500 m.
  - Office > 1,000 m² needs W ≥ 16 m or a station; office > 10,000 m² is banned.
- **Road branch of the exceptions (ข้อ ๓๖):**
  - **30 m road:** the plot needs **≥ 30 m of frontage** on it, the road must run continuously to another public road ≥ 16 m, and the plot must lie within 500 m of the road edge.
  - **16 m road:** ≥ 16 m of frontage, continuous to a road ≥ 12 m, plot within 300 m.
  - Frontage length is measured from the drawn plot's road edges. The station branch has no frontage test.

### 3.2 Coverage (Building Control)
- Open space ≥ **30% of land** for residential (R12) and **10%** for hotel and office. Also ≥ 30% of the largest floor for residential (R13).
- Required open space = max(OSR × GFA, R12 land share, R13).

### 3.3 Building regime: set by height and size, and it changes every setback

| Regime | Trigger | Road setback | Side / rear | Extra |
|---|---|---|---|---|
| A low-rise | Residential ≤ 3 storeys, ≤ 10 m and ≤ 1,000 m² | R2 only (W < 6: 3 m from centreline) | R6/R7 | None |
| B mid-rise | Roof deck < 23.00 m **and** GFA < 10,000 m² | R3: W < 10 → 6 m from centreline; 10 ≤ W ≤ 20 → W/10; W > 20 → 2 m | Openings 2 m (≤ 9 m tall) / 3 m (> 9 m); blank walls 1 m / 2 m (> 15 m) | None |
| C high-rise / extra-large | Roof deck ≥ 23.00 m **or** GFA ≥ 10,000 m² | max(R3, **6 m**) | **6 m everywhere, basements included** (R8) | 6 m uncovered fire road around the building (R9); frontage ≥ 12 m on W ≥ 10 m (≥ 18 m if GFA > 30,000) (R10); roof clear area ≥ 10 × 10 m **only if ≥ 23 m** (MR33 ข้อ29) |

**Key point: there is no single envelope.** Crossing 23 m or 10,000 m² pushes the 6 m setback onto the whole building, including its lowest floors. The tool therefore computes **two envelopes**:
- **Envelope B:** the mid-rise volume, capped at 22.99 m, with small setbacks.
- **Envelope C:** the high-rise volume, with 6 m insets and no height cap other than the 2:1 plane. It is only available if the R10 frontage test passes.

The user sees both, each design names which envelope it fits, and the UI explains the trade-off.

### 3.4 Height
- **2:1 road plane (R1):** at any point, H ≤ 2 × the horizontal distance to the **far** boundary of the public road **nearest to the building** (ที่อยู่ใกล้อาคารนั้นที่สุด). The road is chosen once per building; the distance is measured per point. On a straight road this is H ≤ 2(W + x), where x is the distance in from the near boundary.
- Corner relaxation (R1c): use the wider road if the building's length along the narrower road is ≤ 60 m. **Toggle, off by default.**
- No city-plan height cap in ย.7. Airport and Rattanakosin overlays are not modelled; a warning shows if the plot lies inside a known overlay.

### 3.5 Parking (shown in design KPIs, sized into the podium or basement)
- Condo: 1 space per unit ≥ 60 m². Large buildings (> 2,000 m², **or ≥ 15 m tall and > 1,000 m²**): at least 1 per 120 m², with parking excluded from the base (D-02-3).
- Check that a parking floor fits: a two-sided bay module needs about 16 m clear width (5 + 6 + 5). Narrow plots fail this and must use basements or mechanical parking.
- Office: 1 per 60 m². Hotel: by room-count bands (02 §R-parking).
- About 28 m² per car including aisles (2.40 × 5.00 bays, 6.00 m aisles).

### 3.6 Flags (not pass/fail rules, but a developer must know)
- **EIA:** condo or hotel with ≥ 80 units/rooms or ≥ 4,000 m² of usable area (taken as GFA excluding parking). A warning shows within ±10%.
- **High-rise threshold:** shows how far the design is from 23 m and from 10,000 m².
- **Office EIA:** MNRE Notification (No. 2) B.E. 2568 (effective 1 Aug 2025) reportedly extends EIA to high-rise or extra-large commercial/office buildings. Its existence is confirmed but the exact item 27 thresholds are unverified, so this is a warning for office designs ≥ 23 m or ≥ 10,000 m².
- **Building Energy Code:** applies to new buildings ≥ 2,000 m². Informational.
- **Basements vs planted open space:** the planted half of the OSR must be on natural ground, so basements may not extend under it.

### 3.7 Other geometric rules (in the engine, usually not binding on an inner-city plot)
- Waterway setback (R5): 3 / 6 / 12 m, applied when the user marks an edge as a canal.
- Corner splay (R4): 4 m cut where two roads 3–8 m wide meet at < 135°.
- Front open space when the face is > 20 m from the road or the plot has no public frontage (R14/R15): 6 m, or 12 m if > 3 storeys.

## 4. Inputs and where the data comes from

| Input | Source | Override |
|---|---|---|
| Plot polygon | User draws or edits on the map (terra-draw); any shape, concave allowed | Vertex editing; area and perimeter shown live |
| Zone | Point-in-polygon against a snapshot of BMA GI-platform layer 1 (static GeoJSON at build time). Warns if the plot straddles zones. | No: zone is fact. Outside ย.7 → S4. |
| Facing road(s) and W | Auto: plot edges roughly parallel to a road centreline, within W/2 + 5 m of it (capped at 25 m). W comes from: the 2013 plan's annex road list (legal), then a sanitised snapshot of the BMA road register (drop rows where right-of-way ≤ carriageway or < 3 m or > 80 m), then OSM lanes × 3.25 m + 2 m, then a class default. Badge shows the source. | Per edge: road/not road, public/private, W in m |
| Station distance | OSM stations and platforms (BTS, MRT, ARL, SRT Red, monorails), **operational only** (D4), baked at build time. Measured from the plot boundary to the nearest platform polygon, else the station point. A station point sits up to about 100 m from the platform end, so it understates the eligible area. | Override "within 500 m of a station" |
| Road-widening lines | BMA GI-platform layer 4 (136 planned lines), baked. Warns if one crosses the plot. | Effective W |
| Surrounding buildings | Overture buildings PMTiles (z14 range reads, self-hosted extract before the demo). Heights: mapped `height` → levels × 3.3 m → type/footprint table → raised toward tagged wall-sharing neighbours (Arnis method, 03 addendum). Estimated heights are styled differently. | None |
| Basemap and roads | OpenFreeMap vector tiles (no key) | None |
| Building type | Condo / Hotel / Office | None |

## 5. Computing the envelope

1. Project the plot to a **local metric frame** (tangent plane at the plot centroid; web-mercator metres are about 3% off at 13.7°N).
2. For each edge, compute its setback for the regime (road edges from W and class; others from the side/rear rule). Buildable footprint = plot − ⋃ edge buffers (Clipper2, mitre joins, so reflex corners stay square).
3. Height field over the footprint = min(regime cap, 2:1 plane per nearest road). Split the footprint where a different plane governs, triangulate (earcut), build walls and sloped roof faces into one three.js mesh.
4. Volume and the area at each storey come from slicing the same field, so **the floor areas of a design and of the envelope come from one geometry kernel**.
5. Target under 5 ms per recompute (Clipper measured 0.43 ms on an L-shaped plot), so dragging a vertex updates everything every frame.

## 6. Concept designs (at least 2, generated per plot and type)

Each is a parametric massing placed inside one envelope, then checked:

1. **Mid-rise block (Envelope B):** a slab or perimeter block filling the B footprint up to 22.99 m, with open space on the ground. Avoids MR33 entirely. Usually stays under 10,000 m², so no road or station gating applies.
2. **Tower on podium (Envelope C, if eligible):**
   - a parking and lobby podium of about 4–5 storeys inside the 6 m ring
   - a tower of about 25 m depth, slender, set inside the 2:1 plane
   - floors added until FAR, the plane or use gating binds
   - if the plot isn't eligible, this design is shown as failing with the reason (e.g. "frontage road W = 8 m < 10 m")
3. **(Stretch) EIA-light:** under 80 units and under 4,000 m², for a developer who wants to avoid a 6–12 month EIA.

**Floor areas add up:**
- GFA = Σ floor plates, broken down as residential/hotel/office, parking, and core and circulation.
- Saleable area = net-to-gross × residential area (condo default 0.75).
- Units = saleable area ÷ average unit size (condo default 35 m²).
- Parking demand is recomputed from units → the parking floors needed feed back into the podium.
- Iterate to a fixed point (usually 2–3 passes).

**Checklist per design**, each line pass/fail with value vs limit and clause:
- FAR
- OSR and the planted half
- land open space
- every setback
- 2:1 plane
- regime triggers
- R10 frontage
- fire road
- use gating
- parking supplied vs required
- unit minimum (≥ 20 m²)
- roof 10 × 10 clear area (C)
- EIA flag

## 7. Decision log (open questions from the three tracks, resolved)

| # | Question | Decision | Source of the doubt |
|---|---|---|---|
| D1 | Does parking count toward FAR? | **Yes, by default** (2013 plan has no exclusion; MR33's own FAR counts it). Toggle "exclude parking from GFA". | 01 Q1, 02 D1 |
| D2 | Openings setback: BMA per-storey vs MR55 per-building | Whole-building reading (stricter): a building over 9 m sets all opening faces at 3 m | 02 D2 |
| D3 | 10,000 m² condo cap: per building or per project? | Per project (2013 text is silent; the draft says per building) | 01 Q3 |
| D4 | Which stations count? | Operational lines today, including post-2013 lines. Not under construction. Override available. | 01 Q4 |
| D5 | 30 m road not in the plan's annex road list | The user's W counts, with a warning that the annex list may be required. **Plus the ข้อ ๓๖ frontage test** (≥ 30 m / ≥ 16 m), computed from the plot. | 01 Q5; revised after second opinion |
| D6 | Which road governs the 2:1 plane | **The public road nearest to the building** (the statute's wording), distance per point; corner relaxation is a toggle | 02 D6; revised after second opinion |
| D7 | Road-widening lines | Warn when a BMA planned widening line crosses the plot; the user can enter an effective W. Not subtracted from site area automatically. | 01 Q2, 02 D7; revised after second opinion |
| D8 | Balconies and cantilevers in setbacks | Not allowed; balconies count toward GFA | 02 D4/D5 |
| D9 | Private sois | Public only if in the BMA register; checkbox per edge | 02 D15 |
| D10 | Rooftop plant in the 2:1 height | Included (conservative) | 02 D13 |
| D11 | Multiple towers on one plot | **Out of scope:** each concept design is one building, so no tower-to-tower spacing is needed. If added later: MR55 ข้อ48 4–6 m below 23 m. | 02 D16; revised after second opinion |
| D12 | FAR/OSR source when GIS and statute disagree | Statute table wins; GIS used only to find the zone | Second opinion (ย.9-4 polygon carries 6/5.0 vs statutory 7/4.5) |

## 8. Corrections found while checking the research (for the write-up)

- **BMA zone layer's setback and height fields** were reported as "all zero". Checked directly: zero for the urban zones (ย.3–ย.10, พ.), but **non-zero for ก., ย.1 and ย.2** (e.g. ย.2: 2/1/2 m setbacks, 12 m height cap). This doesn't change ย.7, but the claim was wrong.
- **ย.7 FAR 5 / OSR 6%** confirmed in all 30 ย.7 polygons of the BMA layer.
- I first read ย.9's two FAR values as legal variants. The second opinion showed it is **one polygon (ย.9-4) disagreeing with the statute** (30 of 31 are 7/4.5), most likely a GIS error. I re-checked and agree. พ.3 has a similar 2-of-44 outlier. So FAR comes from the statute table, not the GIS (D12).
- **Second opinion (Gemini 4 Neon, [04](04-second-opinion.md)) caught**:
  - ข้อ ๓๖ frontage rules, which track 01 had found but this spec dropped
  - the 2:1 rule's "nearest to the building" wording
  - a 3 m road-detection tolerance that would miss every road wider than 6 m
  - the second trigger for "large building"
  - the roof pad applying only to ≥ 23 m buildings
  - the 2025 EIA notice
  - basements under the planted open space

  All of these are fixed above.
- **Draft-plan zone codes are not the 2013 codes**, a trap for anyone mixing sources.
- **"One envelope" doesn't exist** (see 3.3). The high-rise regime is all-or-nothing for the whole building.
- **Still to check:** BMA register lists Asok Montri Road at W = 13.5 m (looks low); compare against the plan's annex road list and imagery.

## 9. Stack

- Vite + React + TypeScript; **MapLibre GL JS** with a **three.js** custom layer for envelopes and designs.
- Native fill-extrusion for context buildings (Overture via `pmtiles`); **terra-draw** for the plot; **clipper2-ts** and **earcut** for geometry.
- Static hosting (Cloudflare Pages / Vercel); all data baked or range-read, no backend.
- Versions are in 03 §Recommended stack. Spikes first: terra-draw on MapLibre 6 (fallback MapLibre 5.24.1), and three.js custom layer depth against fill-extrusions.

## 10. Build plan (about 47 h left)

| Block | Goal | Done when |
|---|---|---|
| 1 (now → +4 h) | Scaffold, map, Overture context buildings, draw plot, zone lookup | Draw a plot on Sukhumvit 71 and see "ย.7, FAR 5" |
| 2 (+4 → +10 h) | Road detection and override, station distance, rule engine (pure TS, unit-tested) | Rules panel live and correct on 3 test plots |
| 3 (+10 → +18 h) | Envelope B and C geometry and 3D mesh, live | Dragging a vertex reshapes both envelopes smoothly |
| 4 (+18 → +28 h) | Concept designs, area accounting, checklists | 2 designs per plot, floor areas reconcile |
| 5 (+28 → +36 h) | Polish: client-ready UI, legend, explanations, shareable URL state, performance | Runs at 60 fps on a laptop; the hand-off looks finished |
| 6 (+36 → +44 h) | Try to break it (odd plots, slivers, corner lots, no road), fix; deploy; the user writes the doc | Live link and public repo work |
| Buffer | 3 h | Submit before 2026-12-07 08:00 UTC |

## 11. Decisions made during the build (2026-12-05 → 07)

From `docs/build-log.md`, the engine code and the commit history. These change or extend sections 3–7.

**Changed from the spec**

| # | Was | Now | Why |
|---|---|---|---|
| B1 | D6: 2:1 plane from the public road nearest the building | **Lower envelope of 2:1 planes from all abutting public roads**, each at its own width. The corner relaxation (MR55 ข้อ46) still lifts it at a plot corner if the narrower road's frontage is ≤ 60 m. | Fix after an independent Claude Fable 5.2 review. This is the stricter option the Gemini second opinion also offered. |
| B2 | §3.6: office EIA is only a warning | **Hard rule:** a private office ≥ 23 m or ≥ 10,000 m² needs an EIA (MNRE B.E. 2566, amended No. 2 B.E. 2568, item 27.3). | Thresholds verified during the Fable review. |
| B3 | S3: condo, hotel and office only | **Condo over shops** and **Serviced apartment / dormitory** added | The deferred types, added in the build session. Condo over shops: 4.5 m retail ground floor, retail parking 1/60 m², commercial and residential gating. Dormitory: 22 m² rooms, 2.85 m floors, 80-room EIA trigger. |
| B4 | D11: one building per design | Large high-rise programmes split into **2–4 towers** at least **14 m** apart, towers capped at **45 floors** | A single 90-floor tower on a huge plot looked unrealistic. The 14 m is wider than both the 12 m conservative figure and MR55 ข้อ48. |
| B5 | §4: drop register rows where right-of-way ≤ carriageway | Drop only rows with right-of-way **<** carriageway, < 3 m or > 80 m | "≤" would drop most sois, because 7 m / 7 m is normal for a soi with no footpath. |

**New calls the spec didn't cover**

- **Sukhumvit Road isn't in the BMA register** (it's a national highway, DOH). It's taken from OSM and treated as public.
- **Public vs private road:** a road is public if it's in the BMA register or is an OSM primary/secondary/tertiary/trunk road. Unmatched minor and service roads default to private, with one checkbox to flip it.
- **Private soi edges** get max(road setback for the soi's width, 3 m), because a private soi is someone else's land.
- **Road continuity (ข้อ ๓๖)** can't be checked from data. It's an assumption toggle, **on by default** and flagged "assumed: verify". This is the only default that isn't the strictest reading: turning it off would fail obvious cases like Sukhumvit.
- **Tie-break for the governing road:** the narrower road, chosen per regime, because in regime C every setback is 6 m.
- **Stations:** 191 operational (BTS, MRT Blue/Purple/Pink/Yellow, ARL, SRT Red, Gold). Under-construction stations and 28 SRT intercity stations are excluded.
- **Two floor-area caps:** with "exclude parking from GFA" on, the plan's FAR uses counted GFA, but the 10,000 m² building-control threshold still counts parking. Designs are trimmed to both.
- **Planted half of the OSR:** in high-rise the 6 m fire road must be paved, so planted area = open space outside the 6 m ring. New toggle "grass-block fire road counts as planted", **default off** (the law is silent).
- **R14 front band** for plots with no public frontage: 12 m by default (6 m only applies at ≤ 3 storeys).
- **R4 corner splay** is proven never to bind on a building (the R3 setback always cuts deeper). It's kept for the fence line.
- **Roof pad:** tested as the top plate's inradius ≥ 5 m. That's necessary but not sufficient for a 10 × 10 m square, so it's labelled "≈".
- **Context heights:** Bangkok-tuned defaults (apartments 26 m, commercial 20 m, shophouse 13 m, house 7 m, unknown 8 m). The Arnis neighbour-raising idea was dropped because it can't be done in a map style expression.
- **Example plots** were replaced with lots inside ย.7 confirmed vacant on satellite and Street View: Chaloem Phrakiat R.9 (2,561 m², 24 m road), Soi Sam Thahan (1,351 m², 6 m soi), plus BTS Bearing.
- **Hosting:** Cloudflare Pages; public repo `SparshKaushik/bangkok-plot-envelope`, MIT. The Overture buildings for the ย.7 area are self-hosted as static z14 tiles, because Pages ignores Range requests and the Overture release expires around 2027-01-18.

**Features beyond the brief (product calls, not legal ones):** Google Street View AR overlay, satellite basemap, collision and demolition view of existing buildings, and a bring-your-own-key AI studio for custom designs. It's checked against the same ย.7 engine, and keys are held in memory only.
