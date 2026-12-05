# 02: Building-control rules for the Bangkok envelope

Research date: 2026-12-05. This track covers the **geometric and building-type rules** under the Building Control Act B.E. 2522 (พ.ร.บ.ควบคุมอาคาร พ.ศ. 2522) as they apply in Bangkok:

- the ministerial regulations (กฎกระทรวง, "MR")
- the Bangkok building-control ordinance (ข้อบัญญัติกรุงเทพมหานคร เรื่อง ควบคุมอาคาร พ.ศ. 2544, "BMA 2544")
- parking, EIA and fire-access massing rules

The Comprehensive Plan (zones, FAR, OSR, use bans) is track 01. This doc points to it but does not repeat it.

Source status:

- **(verified)**: the number was read from the gazette text or an ASA/yotathai consolidation of it. Thai quotes are copied from those texts. ASA's PDFs drop some tone marks and vowels in extraction, so a few quotes were normalised.
- **(secondary)**: the number comes from a law firm, news or industry source.
- **(unverified)**: rule of thumb, or not confirmed in a primary text.

Source tags such as [S1] point to the **Sources** list at the end.

---

## TL;DR

- **Which law wins in Bangkok.** BMA 2544 was issued under BCA s.9 and s.10(1), so it adds to the MRs and does not replace them ([S4] gazette note: "มาตรา 9 และมาตรา 10(1)"). Both apply. **The tool should take the stricter value of the MR and the BMA rule for every check.** ASA's MR55↔BMA comparison [S5] shows which MR55 clauses BMA restates (ข้อ33, 34, 41, 44, 50 para 1).
- **Five rules shape the 3D envelope:**
  1. **Height plane (2:1).** At any point of the building, height ≤ 2 × the horizontal distance to the *far* boundary of the nearest public road (MR55 ข้อ44 / BMA ข้อ49). On a straight road with right-of-way W, a point x m behind the near road boundary can reach **H ≤ 2(W + x)**. Corner sites and sites between two roads may use the wider road (MR55 ข้อ45/46, ≤60 m limits). Roads ≥80 m wide within 100 m count too (BMA ข้อ49 para 2).
  2. **Road setback** (BMA ข้อ50 = MR55 ข้อ41). For buildings >2 storeys or >8 m, large buildings, commercial and shophouses:
     - road W < 10 m: 6 m from the road centreline (= 6 − W/2 m from the boundary)
     - W 10–20 m: W/10 from the boundary
     - W > 20 m: 2 m
     - any building on a road < 6 m: at least 3 m from the centreline
  3. **Side and rear distances to private land.**
     - Walls with openings or balconies: **2 m** (floors 1–2 / ≤9 m) and **3 m** (above 9 m) (BMA ข้อ54, MR55 ข้อ50).
     - Blank walls: **≥1 m** for buildings ≤15 m and **≥2 m** above 15 m (BMA ข้อ55).
     - Waterways: **3 / 6 / 12 m** (MR55 ข้อ42).
  4. **High-rise or extra-large building** (roof deck ≥ **23.00 m**, or ≥ **10,000 m²**). Every outer part, *including basements*, must be ≥ **6.00 m** from other land and from public roads. The site also needs:
     - a **6 m clear fire road around** the building
     - **≥12 m of frontage on a public road with right-of-way ≥10 m**, or ≥18 m if GFA > 30,000 m²
     - **FAR ≤ 10:1**
     - a **10 × 10 m** clear area on the roof deck (MR33)
  5. **Open space (coverage).**
     - Residential: open space ≥ **30 % of the land** (BMA ข้อ52, MR33 ข้อ6) and ≥ **30 % of the largest floor** (MR55 ข้อ33).
     - Non-residential: **10 %**.
     - The Comprehensive Plan OSR (track 01) usually governs over these.
- **Parking** (BMA ข้อ83–106 + MR7 / MR41 / MR64):
  - condo: 1 per unit, but only for units ≥ 60 m²
  - office: 1 per 60 m²
  - hotel: room-based scale
  - every "large building" (≥2,000 m², or ≥15 m high and >1,000 m²): at least **1 per 120 m²**
  - bay sizes: **2.40 × 5.00 m** (90°), with a **6.00 m** aisle; ramps ≤ **15 %**
- **Two design breakpoints:**
  - roof deck < 23 m and GFA < 10,000 m² avoids MR33
  - < 80 rooms *and* < 4,000 m² usable area avoids EIA for condos and hotels
- **Biggest uncertainties:**
  - whether parking floors count toward FAR (track 01's plan definition decides; MR33's own 10:1 does count them)
  - BMA ข้อ54's per-storey reading vs MR55 ข้อ50's per-building reading
  - balconies inside setbacks
  - which roads count as "public"
  - road-widening lines
  - aviation height surfaces (not verified)

---

## 1. Legal hierarchy and definitions that matter for geometry

### 1.1 Which text applies

| Instrument | Status in Bangkok | Notes |
|---|---|---|
| Building Control Act 2522 (amended up to No. 4, 2550) [S7] | Parent act | s.8 lets MRs regulate height, setbacks, open space and parking. s.9: once an MR covers a matter, local ordinances must follow it. s.10(1): ordinances may add non-conflicting detail. s.10(2): conflicting ordinances need committee and minister approval. |
| MR55 (2543), amended by MR58 (2546), MR61 (2550, replaced ข้อ48) and MR68 (2563) [S1][S2] | Applies nationwide, including Bangkok | Covers building dimensions, open space, setbacks, the height plane and openings. |
| BMA 2544 ordinance [S4] | Applies in Bangkok, on top of the MRs | Gazette เล่ม 118 ตอนพิเศษ 75 ง, 3 Aug 2544. I found no later amendment to the parts used here. ASA [S5] marks the MR55 clauses it restates: ข้อ33→BMA52(1)(2), ข้อ34→BMA52(3)–(5)/57, ข้อ41→BMA50, ข้อ44→BMA49, ข้อ50 para 1→BMA54. MR55 ข้อ19–25, 27, 42, 43, 45, 46, 47, 48, 49 and 50 para 2 have no BMA counterpart and apply directly. |
| MR33 (2535), amended by MR42, MR50 (2540) and MR69 (2564) [S6] | Nationwide; high-rise and extra-large buildings | Covers frontage, the fire road, the 6 m clearance, FAR 10 and fire systems. ข้อ1 ทวิ excludes mechanical parking buildings. |
| MR7 (2517), amended by MR41 (2537) and MR64 (2555) [S8] | Parking, in listed areas including Bangkok | Its rates match BMA ข้อ84. |
| BMA restricted-zone ordinances (ข้อบัญญัติ กำหนดบริเวณห้ามก่อสร้าง…) and area MRs [S14–S18] | Map-based overlays | Height caps near palaces, the river, old town, parks and some arterials. See §6. |
| Comprehensive Plan (ผังเมืองรวม กทม.) | Zoning | Track 01. FAR, OSR, use, and plan-specific setbacks. |

There is no MR73. MR71 (2566) amends wastewater rules (MR44). MR72 (2568) exempts rooftop solar from permits. Neither changes the envelope.

### 1.2 Definitions that change geometry

| Term | Definition (paraphrase), source | Why it matters |
|---|---|---|
| **ถนนสาธารณะ** (public road) | MR55 ข้อ1: "ถนนที่เปิดหรือยินยอมให้ประชาชนเข้าไปหรือใช้เป็นทางสัญจรได้". BMA def (23): "ทางสาธารณะที่ยวดยานผ่านได้". | MR55's definition is broad and includes private roads open to the public. BMA's is narrower. This decides which road drives the 2:1 plane. |
| **เขตทาง** (right-of-way) | BMA def (4): the width between the land boundaries on both sides of the road. | **"Road width" in every rule means the right-of-way, not the carriageway.** The exception is MR33 ข้อ3, which specifies a 6 m *paved* fire road. |
| **ความสูงของอาคาร** (building height) | BMA def (7): from road level to the highest part of the building. MR55 ข้อ44 para 2: from road level or ground level to the highest part; for gable or hip roofs, to the top of the wall of the top floor. MR68 adds a para to ข้อ44 excluding certain rooftop "other structures". | The 2:1 plane uses the *highest point*, including parapets and, conservatively, lift overruns. |
| **อาคารสูง** (high-rise) | MR33 and BMA def (110): ≥ **23.00 m**, "วัดจากระดับพื้นดินที่ก่อสร้างถึงพื้นดาดฟ้า" (for gable or hip roofs, to the top of the top-floor wall). | The **roof deck level** decides the class. The parapet and machine room do not count. |
| **อาคารขนาดใหญ่พิเศษ** (extra-large) | MR33 and BMA (102): ≥ **10,000 m²** total floor area, or on any one floor. | Triggers MR33 even for low-rise buildings. |
| **อาคารขนาดใหญ่** (large) | BMA (101): > 2,000 m², or ≥ 15 m high and > 1,000 m². MR55 is similar. | Triggers BMA50 setbacks and the 1-per-120 m² parking floor. |
| **อาคารอยู่อาศัยรวม** | A building for several households with separate units (BMA (113), which includes หอพัก). | Condos and apartments. |
| **ตึกแถว / บ้านแถว** | Shophouse: ≥ 2 units with party walls, mostly fire-resistant materials. Row house: a shophouse used as a dwelling, with front and rear yards. | Townhouse rules (§5.4). |
| **ที่ว่าง** (open space) | Area with no roof or structure over it. It may hold ponds, pools, septic tanks, refuse points and outdoor parking. Structures ≤ 1.20 m above ground with nothing above them also count. (MR55 ข้อ1, BMA (36), MR33/MR50) | Coverage. Podium decks above 1.20 m do not count as open space. |
| **พื้นที่อาคาร** (floor area) | MR33: the sum of all floors, including balconies, excluding the roof deck and stairs above the roof. BMA (62) includes balconies. | Balconies count in area. In MR33's FAR 10, parking floors count. |
| **แนวอาคาร** / **ผนังทึบ** (MR68) | Building line: the outermost wall, column or stair (open external fire stairs excluded). Blank wall: no doors, windows, vents or light openings. Glass block ≥ 9 cm thick is allowed if it sits ≥ 1.80 m above the floor and is ≤ 10 % of the wall per floor. | Decides which setback applies to each face. |

---

## 2. Master rule table

Legend for the **Envelope** column:

- **GEOM**: changes the solid (setback, plane or cap)
- **COV**: coverage or footprint-area limit
- **CHECK**: a pass/fail check on a concept design
- **DIM**: sizes inside the massing

| # | Rule (plain English) | Thai text with the numbers | Depends on | Envelope | Source |
|---|---|---|---|---|---|
| R1 | **Height plane.** At any point, height ≤ 2 × the horizontal distance from that point, measured perpendicular to the *far* boundary of the nearest public road. | BMA49: "ความสูงของอาคารไม่ว่าจากจุดหนึ่งจุดใด ต้องไม่เกิน 2 เท่าของระยะราบ วัดจากจุดนั้นไปตั้งฉากกับแนวถนนด้านตรงข้ามของถนนสาธารณะที่อยู่ใกล้อาคารนั้นที่สุด". MR55 ข้อ44 uses the same wording with "สองเท่า … แนวเขตด้านตรงข้าม". | Road right-of-way W; point position; road level | **GEOM**: sloped plane at 2:1 (63.4°) rising away from the far road boundary | [S4] ข้อ49; [S1] ข้อ44 (verified) |
| R1a | **Very wide road nearby.** A building on, or within 100 m of, a public road ≥ 80 m wide, with an access road ≥ 12 m wide to it, may measure R1 from that road. | BMA49 para 2: "…ถนนสาธารณะที่มีเขตทางกว้างตั้งแต่ 80 เมตรขึ้นไป … ภายในระยะ 100 เมตร … ทางเข้าออก … กว้างไม่น้อยกว่า 12 เมตร" (paraphrased) | Road ≥ 80 m within 100 m | GEOM (relaxes R1) | [S4] ข้อ49 (verified, wording paraphrased) |
| R1b | **Between two roads.** Roads of unequal width ≤ 60 m apart, and building frontage on the wider road ≤ 60 m: use the far boundary of the wider road. | MR55 ข้อ45: "…ระยะห่างกันไม่เกิน 60 เมตร … ด้านกว้างของอาคาร … ไม่เกิน 60 เมตร" | Two fronting roads; road spacing; building width | GEOM (relaxes R1) | [S1] ข้อ45 (verified) |
| R1c | **Corner of two roads of unequal width.** Use the far boundary of the wider road. The building length along the narrower road must be ≤ 60 m (≤ 15 m for shophouses). | MR55 ข้อ46: "…ความยาวของอาคารด้านถนนที่แคบกว่าไม่เกิน 60 เมตร" | Corner site; length along the narrow road | GEOM (relaxes R1, caps length) | [S1] ข้อ46 (verified) |
| R2 | **Road setback, small roads.** Any building on a road < 6 m wide sits ≥ 3 m from the road centreline. Nothing may be built in that strip except fences ≤ 2 m. | BMA50: "ถนนสาธารณะที่มีความกว้างน้อยกว่า 6 เมตร ให้ร่นแนวอาคารห่างจากกึ่งกลางถนนสาธารณะอย่างน้อย 3 เมตร" | W < 6 | **GEOM**: offset 3 − W/2 from the boundary | [S4] ข้อ50; [S1] ข้อ41 (verified) |
| R3 | **Road setback, larger buildings.** Applies to buildings > 2 storeys or > 8 m, large buildings, shophouses, commercial, factories, public buildings, warehouses and signs: (1) W < 10 m: 6 m from the centreline; (2) 10 ≤ W ≤ 20 m: ≥ W/10 from the boundary; (3) W > 20 m: ≥ 2 m from the boundary. Exempt: residential buildings ≤ 3 storeys or ≤ 10 m and ≤ 1,000 m². | "(1) … น้อยกว่า 10 เมตร ให้ร่นแนวอาคารห่างจากกึ่งกลางถนนสาธารณะอย่างน้อย 6 เมตร (2) … ตั้งแต่ 10 เมตรขึ้นไป แต่ไม่เกิน 20 เมตร ให้ร่นแนวอาคารห่างจากเขตถนนสาธารณะอย่างน้อย 1 ใน 10 ของความกว้างของถนนสาธารณะ (3) … เกิน 20 เมตร … อย่างน้อย 2 เมตร" | W; building class | **GEOM**: offset from the road edge | [S4] ข้อ50; [S1] ข้อ41 (verified) |
| R4 | **Corner splay.** At a corner of roads 3–8 m wide meeting at < 135°, cut the corner 4 m (for fences and buildings). | BMA51: "ปาดมุมรั้ว … ด้านละไม่น้อยกว่า 4 เมตร" (paraphrased) | Corner; W 3–8 m; angle | GEOM (triangle cut-out) | [S4] ข้อ51 (verified) |
| R5 | **Waterway setback.** Waterway < 10 m wide: ≥ 3 m from its boundary. ≥ 10 m wide: ≥ 6 m. Lakes, large ponds and the sea: ≥ 12 m. Exempt: bridges, piers, fences, drains, signs and open parking. | MR55 ข้อ42: "…น้อยกว่า 10 เมตร … ไม่น้อยกว่า 3 เมตร … ตั้งแต่ 10 เมตรขึ้นไป … ไม่น้อยกว่า 6 เมตร … บึง ทะเลสาบ หรือทะเล … ไม่น้อยกว่า 12 เมตร" | Waterway width and type | **GEOM** | [S1] ข้อ42 (verified) |
| R6 | **Openings toward private land.** Windows, doors, vents and balcony edges must be ≥ 2 m from the boundary for floors 1–2 or ≤ 9 m, and ≥ 3 m for floor 3 and up or above 9 m (BMA). MR55 uses whole-building height: ≤ 9 m → 2 m; 9–< 23 m → 3 m. | BMA54: "สำหรับชั้น 2 ลงมาหรือสูงไม่เกิน 9 เมตร … ไม่น้อยกว่า 2 เมตร และสำหรับชั้น 3 ขึ้นไปหรือสูงเกิน 9 เมตร … ไม่น้อยกว่า 3 เมตร". MR55 ข้อ50: "(1) อาคารที่มีความสูงไม่เกิน 9 เมตร … ไม่น้อยกว่า 2 เมตร (2) … เกิน 9 เมตร แต่ไม่ถึง 23 เมตร … ไม่น้อยกว่า 3 เมตร" | Facade type; storey or height; building height | **GEOM** (per face) | [S4] ข้อ54; [S1] ข้อ50 (verified) |
| R7 | **Blank walls and side clearance.** Building ≤ 15 m: open space all round ≥ 1 m. Building > 15 m: ≥ 2 m. This space may not be shared with another building, except a high-rise or extra-large one. Houses ≤ 300 m² may go closer (< 50 cm needs the neighbour's consent). MR55 ข้อ50 para 2 allows blank walls on the boundary up to 15 m with consent, but BMA55 is stricter in Bangkok. | BMA55: "…สูงไม่เกิน 15 เมตร ต้องมีที่ว่างโดยรอบอาคาร … ไม่น้อยกว่า 1 เมตร … สูงเกิน 15 เมตร … ไม่น้อยกว่า 2 เมตร" (paraphrased) | Building height | **GEOM**: minimum offset on all non-road edges | [S4] ข้อ55–56; [S1] ข้อ50 para 2 (verified) |
| R8 | **High-rise / extra-large clearance.** Every outer part of the building, above or below ground, must be ≥ 6.00 m from other people's land and from public roads. Foundations are excluded. | MR33 ข้อ4: "ส่วนที่เป็นขอบเขตนอกสุดของอาคาร … ไม่ว่าจะอยู่ในระดับเหนือพื้นดินหรือต่ำกว่าระดับพื้นดินต้องห่างจากเขตที่ดินของผู้อื่นหรือถนนสาธารณะไม่น้อยกว่า 6.00 เมตร" | Roof deck ≥ 23 m or GFA ≥ 10,000 m² | **GEOM**: a 6 m inset everywhere, including basements and podium | [S6] ข้อ4 (verified) |
| R9 | **Fire road.** Provide a road with a paved width ≥ 6.00 m and no cover, around the building. It may lie in the road-side no-build zone. Where a widening line exists, measure from that line. | MR33 ข้อ3: "ถนนที่มีผิวการจราจรกว้างไม่น้อยกว่า 6.00 เมตร ที่ปราศจากสิ่งปกคลุมโดยรอบอาคาร" | High-rise / extra-large | GEOM (in practice the R8 6 m band becomes the fire road) + CHECK | [S6] ข้อ3 (verified) |
| R10 | **Frontage.** For GFA ≤ 30,000 m²: one side of the plot ≥ 12.00 m long on a public road with right-of-way ≥ 10.00 m, and that road stays ≥ 10 m wide until it joins another ≥ 10 m road. For GFA > 30,000 m²: 12 m on a road ≥ 18.00 m, joining another ≥ 18 m road. If access is through a strip of land, the strip is ≥ 12 m wide all the way to the building. | MR33 ข้อ2: "…ยาวไม่น้อยกว่า 12.00 เมตร ติดถนนสาธารณะที่มีเขตทางกว้างไม่น้อยกว่า 10.00 เมตร ยาวต่อเนื่องกันโดยตลอดจนไปเชื่อมต่อกับถนนสาธารณะอื่นที่มีเขตทางกว้างไม่น้อยกว่า 10.00 เมตร" (≥ 18.00 m for > 30,000 m²) | Road right-of-way; frontage length; GFA | **CHECK / gating**: if it fails, the max roof deck is < 23 m and GFA < 10,000 m² | [S6] ข้อ2 (verified) |
| R11 | **FAR cap for high-rise and extra-large**, all buildings on the site: ≤ 10:1. | MR33 ข้อ5: "…อัตราส่วนพื้นที่อาคารรวมกันทุกชั้นของอาคารทุกหลังต่อพื้นที่ดิน … ไม่เกิน 10 ต่อ 1" | Class | COV (GFA cap; usually the plan FAR is lower) | [S6] ข้อ5 (verified) |
| R12 | **Open space by land area.** Residential (including condo): ≥ 30 % of land. Non-residential: ≥ 10 %. Mixed with residential: 30 %. | BMA52: "(1) อาคารอยู่อาศัย ต้องมีที่ว่างไม่น้อยกว่า 30 ใน 100 ส่วนของพื้นที่ที่ดิน (2) … ไม่น้อยกว่า 10 ใน 100 …". MR33 ข้อ6: "ร้อยละ 30 / ร้อยละ 10". | Type; land area | **COV**: footprint ≤ 70 % / 90 % of land | [S4] ข้อ52; [S6] ข้อ6 (verified) |
| R13 | **Open space by floor area.** Residential: ≥ 30 % of the largest floor's area. Others: 10 %. | MR55 ข้อ33: "ไม่น้อยกว่า 30 ใน 100 ส่วนของพื้นที่ชั้นใดชั้นหนึ่งที่มากที่สุดของอาคาร" | Largest floor plate | COV: open space ≥ 0.3 × max floor | [S1] ข้อ33 (verified; ASA says BMA52 supersedes. Keep it as a check because it is cheap and stricter when floors cantilever.) |
| R14 | **Front open space for buildings not on a public road.** Commercial or public buildings, and buildings > 2 storeys or > 8 m (except residential ≤ 3 storeys): front open space ≥ 6 m (≥ 12 m if > 3 storeys). It must be continuous along ≥ 1/6 of the outer perimeter and link to an internal road ≥ 6 m wide out to the public way. A drive under the building needs ≥ 5 m clear height. | BMA52(6): "…ให้มีที่ว่างด้านหน้ากว้างไม่น้อยกว่า 6 เมตร … ถ้าสูงเกิน 3 ชั้น ให้มีที่ว่างกว้างไม่น้อยกว่า 12 เมตร … ไม่น้อยกว่า 1 ใน 6 ของความยาวเส้นรอบรูปภายนอกอาคาร … ถนนภายในกว้างไม่น้อยกว่า 6 เมตร … ความสูงสุทธิของช่องลอดต้องไม่น้อยกว่า 5 เมตร" | No public-road frontage, or face > 20 m from the road (R15) | GEOM (12 m front band) + CHECK | [S4] ข้อ52(6) (verified) |
| R15 | **What counts as "on a public road".** The road-side building line must be longer than 1/8 of the building's outer perimeter and ≤ 20 m from the public way. Otherwise R14 applies. | BMA53: "…ความยาวมากกว่า 1 ใน 8 ส่วนของความยาวเส้นรอบรูปภายนอกของอาคาร และ … ห่างทางสาธารณะไม่เกิน 20 เมตร" (paraphrased) | Footprint perimeter; road-face distance | **GEOM/CHECK**: keep a road-facing face within 20 m | [S4] ข้อ53 (verified) |
| R16 | **Spacing between buildings on the same plot** (MR61 version of MR55 ข้อ48). Walls with openings facing each other: 4 m (≤ 9 m vs ≤ 9 m), 5 m (≤ 9 m vs 9–23 m), 6 m (9–23 m vs 9–23 m). Blank wall facing openings: 2–3.5 m. Blank vs blank (both 15–23 m): 1 m. | MR55 ข้อ48 (as amended by MR61), e.g. "…ไม่น้อยกว่า 6 เมตร" | Heights of both buildings; facade types | GEOM (multi-building options) | [S1] ข้อ48 (verified) |
| R17 | **Canopies and projections** over a road or waterway: lowest part ≥ 3.25 m above the footpath. | MR55 ข้อ43: "…ไม่น้อยกว่า 3.25 เมตร" | — | GEOM (projection zone) | [S1] ข้อ43 (verified) |
| R18 | **Rooftop towers, masts and tanks ≥ 10 m tall:** distance to the boundary ≥ 1/8 of their height, min 3 m, max 6 m. | MR68 new ข้อ51 | — | GEOM (minor) | [S2] (verified) |
| R19 | **Minimum floor-to-floor (vertical clearance, floor to floor).** Residential and hotel rooms 2.60 m. Office and restaurant 3.00 m. Retail, assembly and warehouse 3.50 m. Shophouse: ground floor 3.50 m, upper floors 3.00 m. Balcony 2.20 m. WC 2.00 m. Mezzanine only if floor-to-floor ≥ 5 m, ≤ 40 % of the room, with 2.40 m above and below. | MR55 ข้อ22: "ห้องนอน … 2.60 เมตร … สำนักงาน … 3.00 เมตร … ห้องขายสินค้า … 3.50 เมตร" (paraphrased) | Use | **DIM**: floors per height | [S1] ข้อ22 (verified) |
| R20 | **Unit and room minimums.** Condo unit ≥ 20 m². Bedroom ≥ 8 m², narrow side ≥ 2.50 m. Dormitory room ≥ 3 m wide and ≥ 12 m² (BMA). Corridors 1.50 m. Lift lobby 1.50 m. | MR55 ข้อ19: "ไม่น้อยกว่า 20 ตารางเมตร". ข้อ20, ข้อ21. BMA27, BMA30. | Type | DIM | [S1][S4] (verified) |
| R21 | **Stairs and egress.** Each floor's farthest point ≤ 40 m from a stair. Stair width 1.20 m (≤ 300 m² served above) or 1.50 m. Buildings ≥ 4 storeys and ≤ 23 m need a fire stair. Dead-end corridors ≤ 10 m. High-rise: ≥ 2 fire stairs, ≤ 60 m apart along the walkway. Basements ≥ 3 levels or ≥ 7 m deep: pressurised stairs and lifts. | MR55 ข้อ25: "ระยะห่างไม่เกิน 40 เมตร จากจุดที่ไกลสุดบนพื้นชั้นนั้น". MR33 ข้อ22: "ไม่เกิน 60 เมตร". BMA44. | Floor plate; height | **CHECK** (plate depth and length), DIM (core) | [S1][S4][S6] (verified) |
| R22 | **High-rise roof and firefighting access.** Roof deck clear area ≥ 10 × 10 m. Firefighter lobby ≥ 6 m², narrow side ≥ 2.50 m, on each floor. Fire-truck stand 3 × 10 m and ambulance bay 2.40 × 7.00 m with 2.85 m headroom, ≤ 60 m from the fire lift or exit. At least one fire lift. | MR33 ข้อ29, ข้อ28 (MR69), ข้อ29/1 (MR69), ข้อ44 | High-rise | CHECK (roof plate ≥ 10 × 10), DIM (core) | [S6] (verified) |
| R23 | **Fences** next to a road: ≤ 3 m high. | MR55 ข้อ47 | — | none (site) | [S1] (verified) |
| R24 | **Row and shophouse dimensions.** Unit width ≥ 4 m (column c/c). Depth 4–24 m. Ground floor ≥ 30 m² (shophouse) or ≥ 24 m² (row house). If depth > 16 m: an open court between 12 and 16 m deep, ≥ 10 % (shophouse) or ≥ 20 % (row house) of the ground floor. Rows ≤ 10 units and ≤ 40 m long. Gaps between rows ≥ 4 m. Fire wall every ≤ 5 units. | MR55 ข้อ2–4: "…ไม่น้อยกว่า 4 เมตร … ไม่เกิน 24 เมตร … ไม่เกินสิบคูหา … ไม่เกิน 40 เมตร". BMA57: "กว้างไม่น้อยกว่า 4 เมตร". BMA28: "ทุกระยะไม่เกินห้าคูหา". | Townhouse type | **GEOM** (unit grid, row breaks) | [S1] ข้อ2–4; [S4] ข้อ28, 57 (verified) |
| R25 | **Row house yards.** Front yard ≥ 3 m and rear yard ≥ 2 m between the fence/boundary and the wall (MR55). Side ≥ 2 m to another's land (BMA48). A row not on a public road needs a shared front road ≥ 6 m wide (BMA47). Shophouses: rear ≥ 3 m (6 m back-to-back), side ≥ 2 m. Shophouses not on a public road: front ≥ 6 m (≥ 12 m if > 3 storeys). | MR55 ข้อ36: "…ด้านหน้า … ไม่น้อยกว่า 3 เมตร … ด้านหลัง … ไม่น้อยกว่า 2 เมตร". BMA48, BMA52(3)–(5). | Townhouse type | **GEOM** | [S1] ข้อ36; [S4] ข้อ47–48, 52 (verified) |
| R26 | **Parking required for:** hotels; condos with units ≥ 60 m²; offices with ≥ 300 m² of office space; large buildings; shophouses and others. Row houses are not listed. | BMA83 | Type, size | CHECK + area | [S4] ข้อ83 (verified) |
| R27 | **Parking rates.** Condo: "1 คันต่อ 1 ห้องชุด" (units ≥ 60 m² only). Office: 1 per 60 m². Hotel: ≤ 100 rooms → 10 cars for the first 30 rooms + 1 per 5 rooms after; > 100 rooms → that for the first 100 + 1 per 10 rooms. Halls: 1 per 10 m². Commercial: 1 per 60 m². Shophouse: 1 per unit (> 240 m²: 1 per 120 m²). **Large building: the greater of the sum by use and 1 per 120 m² of floor area.** Round up each use. | BMA84(2),(3),(6),(11),(16)–(18); BMA85. MR7 (Bangkok): "…เศษของ 120 ตารางเมตร ให้คิดเป็น 120 ตารางเมตร". | Units, areas, rooms | **CHECK + area → podium/basement size** | [S4] ข้อ84–85; [S8] (verified) |
| R28 | **Bay sizes.** 90°: 2.40 × 5.00 m. Parallel or < 30°: 2.40 × 6.00 m. Other angles ≥ 30°: 2.40 × 5.50 m. | BMA86: "กว้างไม่น้อยกว่า 2.40 เมตร ยาวไม่น้อยกว่า 5.00 เมตร" | Layout | DIM | [S4] ข้อ86 (verified). MR41's own table was scanned and unreadable. |
| R29 | **Aisles and drives.** Two-way drive 6.00 m, one-way 3.50 m. Aisle width: < 30° → 3.50 m; 30–60° → 5.50 m; > 60° (incl. 90°) → 6.00 m. | BMA88 | Layout | DIM (90° module = 5 + 6 + 5 = 16 m) | [S4] ข้อ88 (verified) |
| R30 | **Parking entrance location.** Entrance centreline ≥ 20 m from where the intersection curve starts. ≥ 50 m from the foot of a bridge ramp. ≥ 15 cars: the exit must reach a public way ≥ 6 m wide. Off-site parking ≤ 200 m away. | BMA87, 89–91 | Road network | CHECK (frontage position) | [S4] (verified) |
| R31 | **Ramps.** Straight ≤ 15 %; curved ≤ 12 % with inner radius ≥ 6 m. Ramp start ≥ 6 m inside the entrance. Parking floor slope ≤ 5 %. One stair per 2,000 m² of parking floor. Car lifts: ≥ 2, 1 per 30 cars, max 90 cars with no ramp. | BMA99, 100, 106 | Layout | DIM (ramp footprint ≈ 6 × 30–40 m) | [S4] (verified) |
| R32 | **Open-sided parking.** Openings ≥ 20 % of the floor area and ≥ 3 m from neighbouring land or buildings; otherwise mechanical ventilation. Parking walls < 3 m from another's boundary: fire walls with no openings. | BMA95–97 | Podium facade | GEOM-lite: open podium faces need a 3 m setback; otherwise use blank walls | [S4] (verified) |
| R33 | **EIA.** Hotel or อาคารอยู่อาศัยรวม with "ห้องพักตั้งแต่ 80 ห้องขึ้นไป หรือมีพื้นที่ใช้สอยตั้งแต่ 4,000 ตารางเมตรขึ้นไป" needs an EIA at the building-permit stage. Item 27: high-rise or extra-large next to a listed river (the Chao Phraya is listed), the coast, a lake or a national park also needs one. Since 1 Aug 2025: retail, department store and mixed office + retail buildings ≥ 10,000 m² or ≥ 23 m. | MNRE notification 2561 items 30–31 and 27; 2566 re-issue keeps 80 / 4,000; (ฉบับที่ 2) 2568 | Units, usable area, location, class | **CHECK** (a design breakpoint, not geometry) | [S9][S10] (verified); [S12][S13] (secondary) |
| R34 | **Height-control overlays.** Map-based caps, e.g. Bang Sue/Dusit riverside 16 / 23 m, Dusit–Chitralada 12 / 20 m, Wat Sam Phraya area 16–37 m, Rattanakosin about 16 m, Benjakitti zone 1 ≤ 23 m. | §6 | Plot location | **GEOM**: flat cap | [S14–S18] (verified unless noted) |
| R35 | **Condominium Act.** Foreign ownership ≤ 49 % of total unit area. A juristic person manages the common property. | — | — | none | (secondary; not re-verified, and it does not affect geometry) |

---

## 3. How each rule shapes the 3D envelope (implementation spec)

Work in a local metric frame (see track 03 §5.2: per-edge buffers with clipper2, then triangulate with earcut). Heights are metres above **road level**. Default: plot grade = road level, with a user field to change it.

### 3.1 Inputs

```
plot: Polygon (CCW, metres)
edges[i].kind ∈ {ROAD, PRIVATE, WATERWAY}
  ROAD:      roadId, rowWidth W (right-of-way, m), isPublic, farBoundary (polyline; default = edge offset outward by W)
  WATERWAY:  width, isLargeWaterBody
buildingType ∈ {CONDO, OFFICE, HOTEL, TOWNHOUSE_RESIDENTIAL, SHOPHOUSE}
zone → FAR, OSR, plan-specific rules (from track 01)
overlays → heightCap (from §6 map layers, may be null)
```

### 3.2 Pick the regime first, because rules depend on the result

Height and GFA decide the building class, and the class decides the setbacks. So **compute one envelope per regime** and let the concept designer choose:

| Regime | Condition | Effect |
|---|---|---|
| **A. Low-rise, not large** | ≤ 3 storeys and ≤ 10 m, residential ≤ 1,000 m² | Only R2 applies at the road (R3 exempt). |
| **B. Mid-rise** | Roof deck < 23.00 m **and** GFA < 10,000 m² | R3, R6 and R7 apply; MR33 does not. A condo of about 7–8 storeys, with the roof deck at most 22.99 m above grade. |
| **C. High-rise / extra-large** | Roof deck ≥ 23 m **or** GFA ≥ 10,000 m² | Adds R8–R11 and R22. Only allowed if **R10 frontage passes**: ≥ 12 m on a road with right-of-way ≥ 10 m (≥ 18 m if GFA > 30,000 m²). |

If R10 fails (for example, a plot on a 6–8 m soi), regime C is **not available**. Cap the roof deck at < 23 m and GFA at < 10,000 m², and tell the user why.

### 3.3 Footprint (horizontal) constraints: per-edge offsets

For each edge, compute an offset distance `s(edge, regime, facade)`. Buildable area = `plot − ∪ buffer(edge, s)` (track 03 §5.2).

**ROAD edge** (W = right-of-way in m):
```
sRoad(W, cls) =
  if cls == A (exempt small residential):  W < 6 ? 3 - W/2 : 0
  else:                                    W < 10 ? 6 - W/2        // R3(1), includes W<6
                                           : W <= 20 ? W/10         // R3(2)
                                           : 2                      // R3(3)
  if cls == C: max(sRoad, 6)                                        // R8 (MR33 ข้อ4)
```
Worked values:

| Road right-of-way W | Regime B setback | Regime C setback |
|---|---|---|
| 4 m soi | 4.0 m (6 − 2) | 6 m |
| 6 m | 3.0 m | 6 m |
| 8 m | 2.0 m | 6 m |
| 12 m | 1.2 m | 6 m |
| 16 m | 1.6 m | 6 m |
| 30 m | 2.0 m | 6 m |

Regime C on a 4, 6 or 8 m soi is usually excluded by R10 anyway.

**PRIVATE edge** (neighbour land):
```
H = building height class (highest point, m)
sOpen  = (H <= 9) ? 2 : 3          // R6, MR55 whole-building reading (conservative)
sBlank = (H <= 15) ? 1 : 2         // R7 (BMA55)
if cls == C: sOpen = sBlank = 6    // R8, also applies to BASEMENTS
```
The envelope (the "max possible" solid) uses **sOpen**, because a concept design does not yet know which faces will be blank. Offer "blank side wall" as a design option that relaxes that edge to sBlank. That edge then gets a blank-wall flag in the checklist, plus the 1.80 m blank roof parapet that MR55 ข้อ48/50 require.

Optional per-storey variant (BMA54's wording): floors 1–2 at 2 m, floors 3+ at 3 m. Use it only if the user chooses "BMA per-storey reading" (see D2).

**WATERWAY edge:** `s = width < 10 ? 3 : 6`, or 12 for บึง / ทะเลสาบ / ทะเล (R5). For regime C, take `max(s, 6)` if the waterway is public land.

**Corner splay (R4):** if two ROAD edges meet at < 135° and either W is 3–8 m, subtract a triangle with 4 m legs at the corner.

**Basements:** regime C uses the same 6 m inset (R8). Regimes A and B have no MR basement setback, but the BMA "ที่ว่าง" rules count area under structures as covered only if it rises > 1.20 m above grade. **Decision:** inset basements by the same offsets as the tower in C. In A and B, allow basements up to 1 m from the boundary (rule of thumb for shoring; unverified).

### 3.4 Vertical constraint: the 2:1 height plane (R1)

For the governing road `g`, with far-boundary polyline `F_g`:

```
Hmax(P) = zRoad_g + 2 · dist(P, F_g)        // dist = perpendicular distance to the far boundary line
```

- **Straight road:** `F_g` is a line. The constraint is a single half-space `z ≤ 2·(n·P − c)`, a plane at 63.4° from horizontal facing away from the road. At the near road boundary (x = 0), Hmax = 2W. At the building line x = s, Hmax = 2(W + s). Each further 1 m of height needs another **0.5 m** of setback.
- **Curved or polyline road:** use the true distance to the polyline (the minimum over segments). That is the conservative reading of "ตั้งฉากกับแนวถนน".
- **Which road is `g`:**
  1. The default is the public road nearest to the building ("ถนนสาธารณะที่อยู่ใกล้อาคารนั้นที่สุด"). The text says nearest to the *building*, not to each point, so one road governs the whole building.
  2. **Corner** (two ROAD edges, adjacent, unequal W): `g` = the wider road, if the building length along the narrower road is ≤ 60 m (≤ 15 m for shophouses). Otherwise `g` = the narrower road.
  3. **Two roads ≤ 60 m apart** (opposite edges): `g` = the wider road, if the building's frontage along it is ≤ 60 m.
  4. **Road ≥ 80 m wide within 100 m**, with access ≥ 12 m: may use that road (BMA49 para 2). This is rare; offer it as a manual override.
  5. **Conservative fallback** when the user is unsure: `Hmax(P) = min_g(2·dist(P, F_g))` over all fronting public roads.
- **No public-road frontage** (private soi only): `g` is the nearest public road, wherever it is. This is not a meaningful limit, and regime C is impossible anyway (R10). Flag it, and ask the user whether the private soi is "open to the public" (MR55's broad definition), in which case it can be `g`.

Worked examples (regime B, height at the building face = 2(W + s)):

| W | s (B) | H at face | Roof deck 22.9 m + 1.5 m parapet = 24.4 m needs x ≥ | Regime C (s = 6): H at face |
|---|---|---|---|---|
| 6 m | 3.0 | 18.0 m | 6.2 m | (blocked by R10) |
| 8 m | 2.0 | 20.0 m | 4.2 m | (blocked by R10) |
| 10 m | 1.0 | 22.0 m | 2.2 m | 32 m |
| 12 m | 1.2 | 26.4 m | (already fits) | 36 m |
| 16 m | 1.6 | 35.2 m | — | 44 m |
| 20 m | 2.0 | 44.0 m | — | 52 m |
| 30 m | 2.0 | 64.0 m | — | 72 m |
| 40 m | 2.0 | 84.0 m | — | 92 m |

The plane rises with distance from the road, so on deep plots the 2:1 rule is not binding at the rear. There, height is capped by FAR, OSR (track 01) and overlays, not by MR geometry.

### 3.5 Flat caps

```
Hcap = min(
  overlayCap (§6, if plot is inside a controlled zone),
  regime B ? 23.00 (roof deck, strictly <) : +∞,
  aviation surface (UNVERIFIED, see D8),
  plan-specific height rules (track 01)
)
```
**Measure the regime B cap to the roof deck, and the 2:1 plane to the highest point.** In code, keep `roofDeckZ` and `topZ = roofDeckZ + parapet/overrun` as separate values.

### 3.6 Area constraints (coverage and FAR); these limit the design, not the solid

```
landA = area(plot)
coveredA = area of footprint of everything > 1.20 m above grade (podium included)
openA = landA − coveredA
require openA ≥ 0.30·landA   (residential/mixed)  | 0.10·landA (non-res)      // R12
require openA ≥ 0.30·maxFloorA (res) | 0.10·maxFloorA                         // R13
require openA ≥ OSR_plan × GFA  (track 01)                                     // usually governs
require GFA ≤ FAR_plan × landA (track 01); regime C also GFA ≤ 10 × landA      // R11
```
Pools, outdoor parking and septic tanks may sit in the open space. Podium roofs above 1.20 m may not.

### 3.7 Checks run on each concept design (pass/fail)

| Check | Rule | How |
|---|---|---|
| Frontage ≥ 12 m on right-of-way ≥ 10 m (≥ 18 m if GFA > 30k) | R10 | Length of ROAD edges that qualify. The "road continues at ≥ 10 m to another ≥ 10 m road" part is a user checkbox. |
| Fire road | R9 | The 6 m band around the tower footprint stays inside the plot and is free of structures (no roof over it). |
| Roof 10 × 10 | R22 | Roof-deck polygon contains a 10 × 10 m square. |
| Road-face rule | R15 | A road-facing face ≤ 20 m from the public road, longer than 1/8 of the perimeter. Otherwise apply R14 (a 12 m front band). |
| Plate egress | R21 | Every point of the plate ≤ 40 m from a stair (MR55). High-rise: 2 stairs ≤ 60 m apart. Dead ends ≤ 10 m. |
| Storey heights | R19 | Floor-to-floor ≥ 2.60 m (residential/hotel), ≥ 3.00 m (office), ≥ 3.50 m (retail). |
| Unit size | R20 | Condo unit ≥ 20 m². |
| Parking count and area | R26–R31 | §5.5 |
| EIA | R33 | Rooms ≥ 80 or usable area ≥ 4,000 m² → "EIA required" (a warning, not a fail). |
| Overlay | R34 | Plot inside a controlled zone → cap and use bans. |
| Building-to-building | R16 | If the concept has more than one block. |
| Corner length | R1c | When the corner relaxation is used: length along the narrow road ≤ 60 m. |

---

## 4. Conflicts, superseded clauses and choices made

| Topic | MR text | BMA text | Engineering choice |
|---|---|---|---|
| Open space base | MR55 ข้อ33: % of the **largest floor** | BMA52 and MR33: % of the **land** | Check both (R12 + R13). Land-based usually governs. |
| Openings to boundary | MR55 ข้อ50: by **whole-building** height (> 9 m → 3 m everywhere) | BMA54: by **storey** (floors ≤ 2 → 2 m, floors ≥ 3 → 3 m) | Default to the whole-building reading (stricter). Per-storey is a toggle (D2). |
| Blank wall on the boundary | MR55 ข้อ50 para 2: allowed up to 15 m with consent; otherwise ≥ 50 cm | BMA55: open space all round ≥ 1 m (≤ 15 m) / ≥ 2 m (> 15 m) | BMA wins in Bangkok (stricter). Only houses ≤ 300 m² may build closer. |
| Balconies | MR68 "แนวอาคาร" = walls, columns, stairs (balconies not named) | BMA54 explicitly includes "ระเบียง" | **Balconies stay inside the opening setback.** |
| Road setback | MR55 ข้อ41 | BMA50 (same numbers, plus the 1,000 m² exemption and the ≤ 2 m fence rule) | Use BMA50. |
| Height plane | MR55 ข้อ44 (with the MR68 rooftop-structure exclusion) | BMA49 (adds the 80 m-road rule; no rooftop exclusion; height measured to the highest part) | Use the highest point, including machine rooms, unless the user chooses the MR68 reading (D13). |
| Road "public" | MR55: any road open to the public | BMA: public way for vehicles | Ask the user; default to BMA (narrower). |
| Superseded | MR55 ข้อ48 (old text) was replaced by MR61 in 2550. MR33 ข้อ28/29/1 come from MR69 in 2564. Benjakitti zones 2–6 were repealed in 2557. | — | Use the current versions only. |

---

## 5. Building-type notes

### 5.1 Condo (อาคารอยู่อาศัยรวม)

- **Rules:** 30 % open space (R12/R13); unit ≥ 20 m²; corridor ≥ 1.50 m; floor-to-floor ≥ 2.60 m.
- **Parking:** 1 per unit ≥ 60 m². Smaller units only count through the large-building floor (1 per 120 m²).
- **EIA:** ≥ 80 units or ≥ 4,000 m².
- **Typical Bangkok parameters** (KKBS study of 60 high-rise / extra-large Bangkok-area condos [S20]; source-backed but a sample):

| Storeys | 11–20 | 21–30 | 31–40 | 41+ |
|---|---|---|---|---|
| Efficiency (saleable / CFA) | 52.97 % | 55.10 % | 56.59 % | 53.77 % |
| Parking share of CFA | 18.4 % | 18.6 % | 17.8 % | 18.0 % |
| Corridor, core and club share | 26.1 % | 24.0 % | 23.2 % | 26.1 % |
| CFA per floor (m²) | 877 | 1,222 | 1,436 | 1,259 |
| Units per floor | 14 | 17 | 20 | 16 |
| Average unit (m²) | 41.6 | 44.6 | 50.4 | 63.9 |
| Cars per unit | 0.58 | 0.56 | 0.64 | 0.86 |
| Units per lift | ~119 | ~153 | ~164 | ~139 |

  Other figures from the same study:
  - green area is about 5–6 %
  - parking takes about 25–28 m² per car including aisles
  - regression: saleable area ≈ 38.997·cars + 14.334·units + 139.021·floors

  Foreign-buyer average unit in 2025: 41.3 m² [S22] (secondary).
- **Rules of thumb (unverified):**
  - residential floor-to-floor 2.9–3.2 m
  - parking podium floor-to-floor 2.8–3.0 m
  - lobby 4.5–6 m
  - double-loaded slab depth about 18–22 m (2 × 8–10 m units + a 1.5–2 m corridor)
  - point tower plate 800–1,400 m²
  - ≥ 2 stairs plus a firefighting lift lobby in the core for high-rises

### 5.2 Office

- Floor-to-floor ≥ 3.00 m (practice 3.8–4.2 m; unverified).
- Open space 10 % of land (R12), but if any residential is included, 30 %.
- Parking 1 per 60 m² of office area (excluding toilets, lifts, vaults and storage), with a minimum of 1 per 120 m² if it is a large building.
- EIA: no MR33-style trigger for a pure private office in Bangkok, apart from item 27 near listed rivers. Mixed office + retail ≥ 10,000 m² or ≥ 23 m needs one since 1 Aug 2025 [S13].

### 5.3 Hotel

- Floor-to-floor ≥ 2.60 m for guest rooms; retail and assembly floors 3.50 m.
- Parking by room scale (R27), plus halls at 1 per 10 m² and commercial at 1 per 20 m² (MR7 Bangkok), with a minimum of 1 per 120 m².
- EIA at ≥ 80 rooms or ≥ 4,000 m².
- Hotel Act ministerial regulations (room sizes etc.) were **not researched** (D14).

### 5.4 Townhouse (บ้านแถว) / shophouse (ตึกแถว)

- Unit grid: width ≥ 4 m c/c, depth 4–24 m, ≤ 10 units / ≤ 40 m per row, fire wall every ≤ 5 units, rows ≥ 4 m apart.
- Row house yards: front 3 m, rear 2 m, side 2 m. Shared front road 6 m if not on a public road.
- Shophouse: rear 3 m (6 m back-to-back), side 2 m, front 6 m / 12 m if not on a public road. Ground floor 3.50 m, upper floors 3.00 m. Corner length ≤ 15 m along the narrow road (R1c).
- Parking: shophouse 1 per unit. Row houses are not in BMA83 (verify against the plan).
- Building ≤ 3 storeys and ≤ 10 m, residential ≤ 1,000 m²: exempt from the R3 road setback (still subject to R2 on roads < 6 m).
- **Envelope generator:** sweep a strip parallel to the road edge, then cut it into 4–6 m units with breaks every ≤ 10 units / 40 m.

### 5.5 Parking: quantity → area → massing

```
required = sum_by_use(ceil(rate_i))           // R27, per use
if largeBuilding: required = max(required, ceil(GFA_base / 120))
GFA_base: DECISION = floor area excluding parking (see D3)
areaPerCar = 25–30 m² incl. aisles & ramps (KKBS 25–28; rule of thumb)
           = 19.2 m² net bay+half-aisle on a perfect 90° module (2.40 × (5.00 + 6.00/2))
parkingArea = required × areaPerCar
```
- **Massing options:** basement levels (regime C: inside the 6 m inset; floor-to-floor about 3.0–3.3 m), podium levels (floor-to-floor about 2.8–3.0 m), or mechanical parking (exempt from MR33 if it is a separate mechanical parking building; car lifts per R31).
- **Podium facades** that are open for ventilation must be ≥ 3 m from neighbouring land (R32). Closer faces must be blank fire walls.
- **Ramp footprint:** at 15 % slope a 3.0 m storey needs a 20 m ramp, plus transitions. Plan a 6.0 m (two-way) × ~30–40 m strip, or a helical ramp of inner radius ≥ 6 m.
- **FAR:** see D1.

---

## 6. Height-controlled and special areas (map overlays)

These are **plot-specific**. Load them as polygons (BMA's CPUD ArcGIS also publishes a "building-control ordinance zones" layer with 147 polygons; see track 03 §3.1) and apply them as a flat cap plus use bans. Verified texts:

| Area | Instrument | Key numbers |
|---|---|---|
| Chao Phraya riverside, Bang Sue and Dusit | MR (2560), เล่ม 134 ตอนที่ 25 ก, 28 Feb 2560 [S14] | Within 3 m of the river: nothing. 3–15 m: no shophouses and ≤ 8 m, 2 m from the boundary or 4 m between buildings. Zone 1: beyond 15 m, ≤ 16 m. Zone 2: 15–45 m ≤ 16 m; beyond 45 m ≤ 23 m. |
| Dusit / Chitralada / Phra Nakhon (palace area) | BMA ordinance 2526, amended ฉบับที่ 3 2565 [S16] | Zone caps of 12 m and 20 m. |
| Wat Sam Phraya / Pom Prap / Samphanthawong | BMA ordinance 2542, amended (ฉบับที่ 2) 2565 [S17] | 16 / 20 / 37 m by zone. |
| Thonburi opposite Rattanakosin | BMA ordinance 2535, amended 2563 | Caps by zone (not extracted in detail). |
| Rattanakosin (inner and outer) | Restricted zone | About 16 m **(secondary only)**. |
| Benjakitti Park | BMA ordinance 2547; zones 2–6 repealed by ฉบับที่ 2 2557 [S18] | Zone 1 ≤ 23 m. Zone 1 is essentially the park and tobacco-factory land. |
| Suan Luang Rama 9 | BMA ordinance 2532, amended 2547 and 2559 | Caps around the park (not extracted). |
| Rama VIII bridge area | BMA ordinance 2547 | Caps (not extracted). |
| Retail control | BMA ordinance 2548 [S15] | Retail/wholesale ≥ 300 m² limited by zone. Zone 2: 300–2,000 m² only on roads ≥ 20 m; front setback 30 m; side and rear 6 m; 30 % open space; ≥ 500 m from temples, schools and hospitals. |
| Arterial-road restricted zones | Ratchaphruek, Kalpaphruek, Utthayan, Luang Phaeng, the Sathu Pradit–Rama 3 link, Industrial Ring Road | Use bans and setbacks along these roads (not extracted). |
| Airports (Don Mueang, Suvarnabhumi) | Aviation height-control MR | **Unverified**: the ASA copy is a scan and could not be read without OCR. |

For a **generic Sukhumvit, Silom, Sathorn or Asok plot, none of the BMA overlays above apply**. The binding constraints are the Comprehensive Plan, the MR and BMA geometry, and possibly the aviation surfaces (D8).

---

## 7. Decisions / open questions

Each item states the decision taken for the MVP.

- **D1. Do parking floors count toward FAR?**
  - MR33's own 10:1 uses "พื้นที่อาคาร" (all floors including balconies), so parking counts there.
  - For the plan FAR, track 01 must check the Comprehensive Plan's definition.
  - **MVP:** count parking toward FAR (conservative) unless track 01 finds an exclusion. Expose it as a setting.
- **D2. BMA54 per-storey vs MR55 ข้อ50 per-building reading.** **MVP:** whole-building (if > 9 m, all opening faces at 3 m), with a toggle. Sarasatr 2024 [S21] notes that setbacks are the most disputed item between the two laws.
- **D3. Base for the 1-per-120 m² large-building parking floor.** It is not stated whether parking area is excluded from the base. **MVP:** exclude parking (avoids circularity). Flag it **(unverified)**.
- **D4. Balconies.** **MVP:** inside the opening setbacks (BMA54 says "ระเบียง"). They count in GFA.
- **D5. Cantilevers over setbacks and canopies.** Canopies over the road setback need ≥ 3.25 m clearance (MR55 ข้อ43). Whether a cantilevered upper floor may project into a side setback is not settled in the text. **MVP:** no projections into side or rear setbacks.
- **D6. Which road governs the 2:1 plane.**
  - Nearest *to the building*, with corner and two-road relaxations.
  - Distance measured to the true far-boundary polyline.
  - The far boundary defaults to the near edge offset by W, because cadastral data is unavailable (track 03).
  - **MVP:** the user can switch to "min over all roads" (conservative).
- **D7. Road-widening lines** (แนวขยายถนน under the Comprehensive Plan or expropriation decrees). MR33 ข้อ3 says to measure from the widening line, and setbacks are probably measured from it too. **MVP:** not modelled. The user can enter an "effective right-of-way" and a shifted boundary. **(unverified)**
- **D8. Aviation height limits.** Not verified (the source is scanned). **MVP:** show a warning in the airport approach areas only.
- **D9. Rattanakosin and other overlays.** Only secondary sources give the 16 m. **MVP:** load the overlays when track 03's ArcGIS layer has them; otherwise warn.
- **D10. Fire road vs podium.** MR33 ข้อ3 requires the 6 m road to be "ปราศจากสิ่งปกคลุม" around the building. MR69 ข้อ29/1 adds a 2.85 m headroom for the ambulance bay, which suggests covered drop-offs exist in practice. **MVP:** the 6 m inset ring is left uncovered. A porte-cochère over it is flagged "needs review".
- **D11. Accessible parking** (MR on facilities for persons with disabilities, 2548 / 2564). Not researched. **MVP:** add 1 accessible bay per 50 bays (rule of thumb, unverified).
- **D12. "พื้นที่ใช้สอย" (usable area) for the EIA 4,000 m².** No definition was found in the notification. **MVP:** use GFA excluding parking. Warn when within ±10 %.
- **D13. Rooftop machine rooms in the 2:1 height.** MR68 excludes certain rooftop structures from MR55 ข้อ44, but BMA49 and BMA def (7) say "highest part". **MVP:** include them (conservative).
- **D14. Not researched:** Hotel Act room rules; Condominium Act details (49 % foreign quota not re-verified); public-park / green-ratio rules in the plan (track 01); the BMA "bonus FAR" rules (track 01); EIA "riverside" distance threshold for item 27.
- **D15. Private sois.** Is a private road open to the public a "ถนนสาธารณะ"? It matters for R1, R3 and R10. **MVP:** a checkbox per ROAD edge. Default to *public* only for BMA-register roads (track 03 §2.2).
- **D16. Tower-to-tower spacing for multiple high-rises on one plot.** MR55 ข้อ48 stops at 23 m, and I found no explicit MR33 number. **MVP:** 12 m (two 6 m fire-road bands). **(unverified)**
- **D17. Basement setback in regimes A and B.** No MR rule was found. **MVP:** 1 m. **(unverified)**

---

## Sources

Primary texts (verified, read 2026-12-05):

- [S1] MR55 (2543), consolidated with MR58, MR61 and MR68. ASA: https://download.asa.or.th/03media/04law/cba/mr/mr43-55-upd68.pdf . Yotathai consolidation: https://www.yotathai.com/yotanews/rule55-buildinglaw . Gazette เล่ม 117 ตอนที่ 75 ก, 7 Aug 2543; MR61 เล่ม 124 ตอนที่ 17 ก, 26 Mar 2550.
- [S2] MR68 (2563), amending MR55: https://download.asa.or.th/03media/04law/cba/mr/mr63-68.pdf (เล่ม 137 ตอนที่ 98 ก, 3 Dec 2563).
- [S3] MR69 (2564), amending MR33: https://download.asa.or.th/03media/04law/cba/mr/mr64-69.pdf (เล่ม 138 ตอนที่ 38 ก, 4 Jun 2564).
- [S4] BMA ordinance ควบคุมอาคาร 2544: https://download.asa.or.th/03media/04law/cba/bb/bb44-03.pdf (เล่ม 118 ตอนพิเศษ 75 ง, 3 Aug 2544).
- [S5] ASA MR55 ↔ BMA 2544 comparison: https://download.asa.or.th/03media/04law/cba/mr55-bma.pdf
- [S6] MR33 (2535), consolidated to MR69: https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf (MR33 เล่ม 109 ตอนที่ 11, 17 Feb 2535; MR50 เล่ม 114 ตอนที่ 67 ก, 11 Nov 2540).
- [S7] Building Control Act 2522, consolidated: https://download.asa.or.th/03media/04law/cba/cba22-upd60.pdf
- [S8] MR7 (2517), consolidated with MR41 and MR64: https://download.asa.or.th/03media/04law/cba/mr/mr17-07-upd64.pdf
- [S9] MNRE EIA notification 2561: https://download.asa.or.th/03media/04law/eqa/ma62.pdf
- [S10] MNRE EIA notification, 20 Dec 2566 (ONEP): https://www.onep.go.th/wp-content/uploads/2024/01/2567-01-05-p240-mnre-announcement.pdf . The text is garbled; only the digits were decoded.
- [S11] ONEP EIA handbook rev5: https://www.onep.go.th/wp-content/uploads/2025/09/eia-people-handbook-rev5.pdf
- [S14] MR 2560, Bang Sue / Dusit riverside (REIC copy): https://reic.or.th/Upload/25_353_1540363439_85809.PDF
- [S15] BMA retail-control ordinance 2548: https://download.asa.or.th/03media/04law/cba/bb/bb48-bma.pdf
- [S16] BMA Dusit / Chitralada restricted zone, consolidated: https://download.asa.or.th/03media/04law/cba/bb/bb26-upd(03).pdf
- [S17] BMA Wat Sam Phraya / Pom Prap / Samphanthawong, consolidated: https://download.asa.or.th/03media/04law/cba/bb/bb42-upd(02).pdf
- [S18] BMA Benjakitti 2547 and No. 2 2557: https://download.asa.or.th/03media/04law/cba/bb/bb47-04r.pdf , https://download.asa.or.th/03media/04law/cba/bb/bb57-02.pdf
- ASA law index for the other restricted-zone ordinances: https://download.asa.or.th/?prefix=03media/04law/
- MR71 (2566): https://data.yotathai.org/d/ttverp.pdf

Secondary:

- [S12] ONEP news on EIA amendment No. 2 (2568): https://www.onep.go.th/?p=105132
- [S13] Baker McKenzie, Aug 2025, "Thailand: certain types of commercial projects now require environmental impact assessment": https://www.bakermckenzie.com/en/insight/publications/alerts/2025/08/thailand-certain-types-of-commercial-projects-now-require-environmental
- [S19] C9 Hotelworks on the origin of the 80-room / 4,000 m² threshold (2009): https://www.c9hotelworks.com/news/new-eia-development-guidelines-in-december
- [S20] KKBS Journal, condo efficiency study (60 projects): https://so04.tci-thaijo.org/index.php/kkbsjournal/article/download/247752/175680/968808
- [S21] Sarasatr 2024 on reading the MRs and the BMA ordinance together: https://so05.tci-thaijo.org/index.php/sarasatr/article/view/272771
- [S22] Nation Thailand, foreign-buyer unit sizes in 2025: https://www.nationthailand.com/business/property/40065053
- Thansettakij, 31 Jan 2024, on the postponed MR33 land-locked-plot draft: https://www.thansettakij.com/real-estate/587238
- Tilleke & Gibbins on MR72 rooftop solar: https://www.tilleke.com/insights/thailand-eases-rules-for-solar-rooftop-installations/15/
