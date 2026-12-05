# 01: Bangkok Comprehensive Plan (ผังเมืองรวมกรุงเทพมหานคร): zoning layer

Research date: **2026-12-05**. Scope: the city-plan layer only, meaning zones, FAR, OSR, permitted uses, road-width and station conditions, and FAR bonuses. Setbacks, height versus road width, high-rise rules and parking come from the national Building Control Act ministerial regulations, which are covered in a separate note. This note touches them only where the city plan sets something itself.

Source keys such as `[S1]` point to the list at the end. Thai quotations come from the primary text. The translations are mine. Labels used in this note:

- **UNVERIFIED**: could not be confirmed against a primary source.
- **CONFLICT**: sources disagree.
- **JUDGEMENT**: an interpretation I made that the tool depends on.

---

## 1. Which plan is legally in force on 2026-12-05

**Answer: the 2013 plan (กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๕๖), as amended by a BMA ordinance of 2026 that does not touch FAR or housing.** The 4th-revision draft is **not** in force.

| Item | Detail | Source |
|---|---|---|
| Instrument | กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๕๖ (Ministerial Regulation) | [S1] [S2] |
| Gazette | ราชกิจจานุเบกษา เล่ม ๑๓๐ ตอนที่ ๔๑ ก, ๑๖ พฤษภาคม ๒๕๕๖ (16 May 2013). Signed 9 May 2013 by the Interior Minister. | [S1] [S2] |
| Effective | 16 May 2013 | [S2] [S19] |
| Original life | ข้อ ๑: "ใช้บังคับได้มีกำหนดห้าปี" ("in force for five years"). The nominal expiry was 15 May 2018. | [S2] [S3] |
| Why still in force (1) | พ.ร.บ.การผังเมือง (ฉบับที่ ๔) พ.ศ. ๒๕๕๘, มาตรา ๑๔: "บรรดากฎกระทรวงให้ใช้บังคับผังเมืองรวมที่ใช้บังคับอยู่ในวันก่อนวันที่พระราชบัญญัตินี้ใช้บังคับ ให้คงใช้บังคับต่อไปได้จนกว่าจะมีกฎกระทรวงให้ใช้บังคับผังเมืองรวมที่ออกตาม…" ("All comprehensive-plan ministerial regulations in force on the day before this Act shall continue in force until a [new] regulation is issued…") | [S5] |
| Why still in force (2) | พ.ร.บ.การผังเมือง พ.ศ. ๒๕๖๒, มาตรา ๑๑๑: "บรรดากฎกระทรวงให้ใช้บังคับผังเมืองรวมที่ยังมีผลใช้บังคับอยู่ในวันก่อนวันที่พระราชบัญญัตินี้ใช้บังคับ ให้มีผลใช้บังคับได้ต่อไปจนกว่าจะมีประกาศกระทรวงมหาดไทยหรือข้อบัญญัติท้องถิ่นให้ใช้บังคับผังเมืองรวมใช้บังคับในพื้นที่เดียวกัน" ("…remain in force until an Interior Ministry notification or local ordinance bringing a comprehensive plan into force for the same area"). Paragraph 2 allows partial amendment by local ordinance. | [S4] |
| 2026 amendment | ข้อบัญญัติกรุงเทพมหานคร เรื่อง ให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๖๙. Gazette เล่ม ๑๔๓ ตอนพิเศษ ๖๖ ง, 13 Mar 2026. Signed 18 Feb 2026 by the Bangkok Governor under PBA 2562 ม.33 and ม.111 วรรคสอง. **Content:** it widens the factory exceptions (state waterworks, factory type 90, and state rail/electric-train depots, type 76(1)). It also adds ข้อ ๓๓/๑, which exempts state medical and public-health uses from ข้อ ๘–๓๒. **It does not change FAR, OSR or condo rules.** | [S6] |
| 4th revision (draft) | The Bangkok Provincial Planning Committee approved it on 9 Apr 2026. The 90-day public display ran 10 Aug – 9 Nov 2026. About 5,000 petitions were filed. The process is at about stage 11 of 18. Enforcement is expected in about **late 2027**. | [S20] [S21] [S22] [S7] |
| Litigation | Residents sued BMA and DPT in the administrative court over the draft process (June 2026). | [S23] |

**CONFLICT:** Wikipedia [S24] dates the 90-day display to "June 2026". The official site plan4bangkok.com [S7] and the Nov 2026 press [S20] [S21] give 10 Aug – 9 Nov 2026. I follow the official dates. A Bangkok Post headline, "Bangkok rolls out first city plan since 2013", appears in search results, but the page was blocked to me (HTTP 451). From context it refers to the draft's public display, not to enforcement. **UNVERIFIED**.

**Tool implication:** compute against the **2013 plan**. Show a "draft 4th revision (not in force; expected ~2027)" comparison as secondary, clearly labelled.

---

## 2. Zone categories, colours, FAR and OSR

### 2.1 2013 plan (in force)

FAR = อัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดิน (x : 1). OSR = อัตราส่วนของที่ว่างต่อพื้นที่อาคารรวม (minimum %). Values come from the zone clauses ข้อ ๘ onward [S2]. They are cross-checked against the attributes in BMA's own GIS layer (`LUP_FAR`, `LUP_OSR`) [S12] and against BaanScope's open data [S16].

| Zone | Thai name | Colour | FAR | OSR % | Notes |
|---|---|---|---|---|---|
| ย.1 | ที่อยู่อาศัยหนาแน่นน้อย | yellow | 1 | 40 | height ≤12 m; 2 m open space all round |
| ย.2 | ที่อยู่อาศัยหนาแน่นน้อย | yellow | 1.5 | 20 | height ≤12 m |
| ย.3 | ที่อยู่อาศัยหนาแน่นน้อย | yellow | 2.5 | 12.5 | |
| ย.4 | ที่อยู่อาศัยหนาแน่นน้อย | yellow | 3 | 10 | in the mass-transit service area |
| ย.5 | ที่อยู่อาศัยหนาแน่นปานกลาง | orange | 4 | 7.5 | |
| ย.6 | ที่อยู่อาศัยหนาแน่นปานกลาง | orange | 4.5 | 6.5 | |
| **ย.7** | **ที่อยู่อาศัยหนาแน่นปานกลาง** | **orange** | **5** | **6** | **in the mass-transit service area** |
| ย.8 | ที่อยู่อาศัยหนาแน่นมาก | brown | 6 | 5 | |
| ย.9 | ที่อยู่อาศัยหนาแน่นมาก | brown | 7 | 4.5 | in the mass-transit service area |
| ย.10 | ที่อยู่อาศัยหนาแน่นมาก | brown | 8 | 4 | |
| พ.1 | พาณิชยกรรม | red | 5 | 6 | |
| พ.2 | พาณิชยกรรม | red | 6 | 5 | |
| พ.3 | พาณิชยกรรม | red | 7 | 4.5 | |
| พ.4 | พาณิชยกรรม | red | 8 | 4 | in the mass-transit service area |
| พ.5 | พาณิชยกรรม (CBD) | red | 10 | 3 | |
| อ.1 | อุตสาหกรรม | purple | 2 | 15 | |
| อ.2 | คลังสินค้า | purple | 1.5 | 20 | |
| อ.3 | อุตสาหกรรมเฉพาะกิจ | เม็ดมะปราง (dark purple) | 1 | 40 | |
| ก.1 | อนุรักษ์ชนบทและเกษตรกรรม | white with green frame and diagonals | 0.5 | 100 | |
| ก.2 | ชนบทและเกษตรกรรม | white with green frame and diagonals | 1 | 40 | |
| ก.3 | อนุรักษ์ชนบทและเกษตรกรรม | white with green frame and diagonals | 0.5 | 100 | |
| ก.4 | ชนบทและเกษตรกรรม | green | 1 | 40 | |
| ก.5 | ชนบทและเกษตรกรรม | green | 1 | 40 | |
| ศ.1 | อนุรักษ์เพื่อส่งเสริมเอกลักษณ์ศิลปวัฒนธรรมไทย | light brown (olive) | 3 | 10 | Rattanakosin |
| ศ.2 | อนุรักษ์เพื่อส่งเสริมเอกลักษณ์ศิลปวัฒนธรรมไทย | light brown (olive) | 4 | 7.5 | |
| ส. | สถาบันราชการ สาธารณูปโภค | blue | — | — | government |

The GIS layer holds 607 polygons, including 30 ย.7 sub-blocks (ย.7-1 … ย.7-30). All 30 carry `LUP_FAR = 5` and `LUP_OSR = 6` [S12]. The layer also has polygons labelled "ขาว" and "ทหาร" (military), which are not zones in the regulation text. Treat them as "not covered".

### 2.2 Draft 4th revision (NOT in force)

The draft uses finer bands: ย.1–ย.15, พ.1–พ.8, a new อก. category, and only two ก zones. Source: the draft regulation and summary table on plan4bangkok.com [S7] [S8].

| Zone | Colour | FAR | OSR % |
|---|---|---|---|
| ย.1 | yellow | 1 | 50 |
| ย.2 | yellow | 1.5 | 25 |
| ย.3 | yellow | 2 | 20 |
| ย.4 | yellow | 2.5 | 15 |
| ย.5 | yellow | 3 | 12.5 |
| ย.6 | orange | 3.5 | 10 |
| ย.7 | orange | 4 | 9 |
| ย.8 | orange | 4.5 | 8.5 |
| ย.9 | orange | 5 | 8 |
| ย.10 | orange | 5.5 | 7.5 |
| ย.11 | brown | 6 | 7 |
| ย.12 | brown | 6.5 | 6.5 |
| ย.13 | brown | 7 | 6 |
| ย.14 | brown | 7.5 | 5.5 |
| ย.15 | brown | 8 | 5 |
| พ.1 | red | 3 | 12.5 |
| พ.2 | red | 4 | 10 |
| พ.3 | red | 5 | 7.5 |
| พ.4 | red | 6 | 6.5 |
| พ.5 | red | 7 | 5.5 |
| พ.6 | red | 7 | 5.5 |
| พ.7 | red | 8 | 4.5 |
| พ.8 | red | 10 | 3.5 |
| อ.1 | purple | 2 | 20 |
| อ.2 | purple | 1.5 | 25 |
| อ.3 | เม็ดมะปราง | 1 | 50 |
| ก.1 | green | 1 | 50 |
| ก.2 | green | 1.5 | 40 |
| อก. | white with green frame and diagonals | 0.5 | 125 |
| ส. | blue | — | — |

**Important:** draft "ย.7" (FAR 4) is **not** the same zone as 2013 "ย.7" (FAR 5). The codes are renumbered. In the draft, the orange FAR-5 band is ย.9.

---

## 3. FAR and OSR: exact definitions and computation

### 3.1 2013 definitions (ข้อ ๔) [S2]

> “อัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดิน” หมายความว่า อัตราส่วนพื้นที่อาคารรวมทุกชั้นของอาคารทุกหลังต่อพื้นที่ดินที่ใช้เป็นที่ตั้งอาคาร

FAR = the total floor area of **all floors of all buildings**, divided by the area of the land on which the buildings stand.

> “อัตราส่วนของที่ว่างต่อพื้นที่อาคารรวม” หมายความว่า อัตราส่วนของที่ว่างอันปราศจากสิ่งปกคลุมของพื้นที่ดินที่ใช้เป็นที่ตั้งอาคารต่อพื้นที่อาคารรวมทุกชั้นของอาคารทุกหลัง

OSR = the **uncovered open space** of the plot, divided by the **total floor area of all floors of all buildings**.

The plan also defines “พื้นที่รับน้ำ”: a pond, well or part of a building used to retain rainwater. This matters for the retention bonus.

### 3.2 How the ย.7 clause applies them (ข้อ ๑๔ วรรคสอง) [S2]

> (๑) มีอัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินไม่เกิน ๕ : ๑ ทั้งนี้ ที่ดินแปลงใดที่ได้ใช้ประโยชน์แล้ว หากมีการแบ่งแยกหรือแบ่งโอนไม่ว่าจะกี่ครั้งก็ตาม อัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินของที่ดินแปลงที่เกิดจากการแบ่งแยกหรือแบ่งโอนทั้งหมดรวมกันต้องไม่เกิน ๕ : ๑

Translation: FAR shall not exceed 5:1. If a plot that has already been used is later subdivided or partly transferred, however many times, the resulting plots **taken together** must still not exceed 5:1. This is the anti-subdivision rule.

> (๒) มีอัตราส่วนของที่ว่างต่อพื้นที่อาคารรวมไม่น้อยกว่าร้อยละหก แต่อัตราส่วนของที่ว่างต้องไม่ต่ำกว่าเกณฑ์ขั้นต่ำของที่ว่างอันปราศจากสิ่งปกคลุมตามกฎหมายว่าด้วยการควบคุมอาคาร … และให้มีพื้นที่น้ำซึมผ่านได้เพื่อปลูกต้นไม้ไม่น้อยกว่าร้อยละห้าสิบของพื้นที่ว่าง

Translation: OSR shall be at least 6%. The open space must also be no less than the Building Control Act's minimum uncovered open space. At least 50% of the open space must be water-permeable area for planting trees. The same anti-subdivision wording applies.

### 3.3 Formulas for the tool

```
site_area          = plot area (m²)                 [see open question: road-widening land]
max_GFA            = FAR × site_area × (1 + bonus)  bonus ≤ 0.20 (ข้อ ๕๗)
required_open      = max(OSR × GFA_actual, BCA minimum uncovered open space)
max_footprint      ≈ site_area − required_open      (open space = uncovered ground)
permeable_planted  ≥ 0.5 × required_open
```

Because OSR is divided by the **actual** GFA, the open-space requirement grows with the GFA you build. For ย.7 at full FAR 5, the required open space is 6% × 5 × site = **30% of the site**. The footprint can therefore cover at most about **70% of the site**, before the Building Control Act's own minimum and setbacks are applied. At FAR 6 (+20% bonus) the open space becomes 36% of the site, leaving about 64% for the footprint. The tool should solve this jointly rather than treat footprint and GFA as independent.

**What counts toward GFA: UNVERIFIED.** The plan does not list inclusions or exclusions.

- **Parking:** ข้อ ๕๔ exempts only the *additional* public parking from FAR and OSR: "พื้นที่จอดรถยนต์ที่เพิ่มขึ้นให้ได้รับการยกเว้นไม่ต้องนำมาพิจารณาอัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินและอัตราส่วนของที่ว่างต่อพื้นที่อาคารรวม" [S2]. That implies ordinary parking **counts** toward FAR. JLL also treats parking as consuming GFA [S26].
- **Balconies, basements and roof structures:** no primary source found. **JUDGEMENT:** count all enclosed floor area, including parking floors and basements, as GFA. That is conservative.

### 3.4 Draft definitions (for comparison) [S8]

- “อัตราส่วนพื้นที่อาคารรวม” = อัตราส่วนพื้นที่อาคารรวมกันทุกชั้นของอาคารทุกหลังต่อพื้นที่แปลงที่ดินที่ใช้เป็นที่ตั้งอาคาร. This is the same in substance.
- “อัตราส่วนพื้นที่ว่าง” = อัตราส่วนพื้นที่ว่างอันปราศจากสิ่งปกคลุมดินของแปลงที่ดินที่อาคารตั้งอยู่ต่อ**พื้นที่ใช้สอยรวม**ของอาคาร. The denominator changes to total *usable* area.
- The draft also requires at least 50% of the open space to be permeable and at least 30% to be tree-planting area. For large and extra-large buildings, at least half of that tree area must be on the ground. Roof greenery counts 2× and wall greenery 3×.

---

## 4. Use restrictions for condominiums (อาคารอยู่อาศัยรวม), high-rise and large buildings

### 4.1 2013 plan: condo rule per zone [S2]

The 2013 text conditions condos on **พื้นที่อาคารรวม** (total building floor area). It does not say whether this means per building or per project. See open question Q3.

| Zone | Condo (อาคารอยู่อาศัยรวม) rule |
|---|---|
| ย.1 | Prohibited |
| ย.2 | Only ≤1,000 m², and only on a public road with ROW ≥16 m |
| ย.3 | ≤1,000 m² allowed. 1,000–10,000 m² only on ROW ≥30 m or within 500 m of a station. >10,000 m² prohibited. |
| ย.4 | ≤2,000 m² allowed. 2,000–10,000 m² only on ROW ≥10 m or within 500 m of a station, or BMA/NHA/CODI low-income housing. >10,000 m² prohibited. |
| ย.5, ย.6 | >10,000 m² only on ROW ≥30 m or within 500 m of a station (BMA/NHA/CODI low-income housing exempt) |
| **ย.7** | **>10,000 m² only on ROW ≥30 m or within 500 m of a station** |
| ย.8–ย.10 | No plan-level condo restriction |
| พ.1 | >5,000 m² prohibited |
| พ.2, พ.3 | 5,000–10,000 m² needs ROW ≥16 m or a station within 500 m. >10,000 m² needs ROW ≥30 m or a station within 500 m. |
| พ.4, พ.5 | No restriction |
| อ., ก., ศ. | Mostly prohibited or tightly capped. Out of scope. |

ย.7 exact text, ข้อ ๑๔ วรรคหนึ่ง (๑๑) [S2]:

> (๑๑) การอยู่อาศัยประเภทอาคารอยู่อาศัยรวมที่มีพื้นที่อาคารรวมเกิน ๑๐,๐๐๐ ตารางเมตร เว้นแต่ที่ตั้งอยู่ริมถนนสาธารณะที่มีขนาดเขตทางไม่น้อยกว่า ๓๐ เมตร หรือตั้งอยู่ภายในระยะ ๕๐๐ เมตร จากบริเวณโดยรอบสถานีรถไฟฟ้าขนส่งมวลชน

Translation (this is a **prohibited** use): condominium housing with total building floor area exceeding 10,000 m² is prohibited, **unless** it is located on a public road with a right-of-way of at least 30 m, **or** within 500 m of the area surrounding a mass-transit station.

Other ย.7 uses with conditions that matter for mixed-use condo podiums (ข้อ ๑๔) [S2]:

- **Hotels:** more than 50 rooms only on ROW ≥16 m or within 500 m of a station.
- **Commerce:** more than 5,000 m² prohibited, except 5,000–10,000 m² on ROW ≥16 m or within 500 m of a station, or more than 10,000 m² on ROW ≥30 m or within 500 m of a station.
- **Offices:** more than 1,000 m² prohibited, except 1,000–10,000 m² on ROW ≥16 m or within 500 m of a station. Offices over 10,000 m² have no exception, so they are prohibited.
- **Markets:** tiered at 12, 16 and 30 m.
- **Nightlife venues (สถานบริการ):** prohibited.

### 4.2 How "on a road of ≥X m" is tested: ข้อ ๓๖ [S2]

> ข้อ ๓๖ การใช้ประโยชน์ที่ดินเพื่อกิจการที่ได้รับยกเว้นให้ดำเนินการได้ตามข้อ ๘ ถึงข้อ ๓๓ ในกรณีที่ตั้งอยู่ริมถนนสาธารณะตามที่กำหนดในรายการประกอบแผนผังกำหนดการใช้ประโยชน์ที่ดิน… ให้เป็นไปตามที่กำหนดดังต่อไปนี้

Translation: an excepted use under ข้อ ๘–๓๓ that relies on being "on a public road", as specified in the road list attached to the land-use map, must meet the following:

| Road class (ROW) | Plot side touching the road | Road must run continuously to another public road, with one end ≥ / other end ≥ | Plot within … of the road edge |
|---|---|---|---|
| ≥10 m | ≥12 m | 10 m / 8 m | 200 m |
| ≥12 m | ≥12 m | 12 m / 8 m | 200 m |
| ≥16 m | ≥16 m | 16 m / 12 m | 300 m |
| **≥30 m** | **≥30 m** | **30 m / 16 m** | **500 m** |

- "ขนาดเขตทาง" means the **right-of-way width**, boundary to boundary, not the carriageway width.
- Roads listed in the plan annex are assigned to these classes. Planned widening lines (the ก / ข road projects) are treated as the road edge.
- **JUDGEMENT:** the tool should treat "road class" as a user input, pre-filled from the annex road list where possible, rather than measuring ROW from OSM.

Annex road classes relevant to the example locations [S11]:

| Road (section) | Class | Annex item |
|---|---|---|
| Sukhumvit Rd (Chong Nonsi rail line → city boundary) | ≥30 m | 14(75) |
| Ratchadaphisek (Sukhumvit → Rama 3) | ≥30 m | 14(45) |
| On Nut / Sukhumvit 77 (Khlong Nong Bon → Khlong Takhe Khob) | ≥30 m | 14(1) |
| Pridi Banomyong (Sukhumvit 71) | 16–29.99 m | 13(17) |
| Ekkamai (Sukhumvit 63) | 16–29.99 m | 13(16) |
| Thonglor (Sukhumvit 55) | 16–29.99 m | 13(15) |
| Asok | 16–29.99 m | 13(12) |
| Udom Suk (Sukhumvit 103) | 16–29.99 m | 13(18) |
| Sukhumvit 42 | 16–29.99 m | 13(14) |
| Sukhumvit 101, 101/1 | 12–15.99 m | 12(10), 12(11) |

### 4.3 How "within 500 m of a station" is measured: ข้อ ๓๗ [S2]

The 500 m is measured from the **edge of the station platform**: "แนวเขตชานชาลาสถานีรถไฟฟ้าขนส่งมวลชน". The tool should buffer platform polygons (or station footprints as a proxy) by 500 m and test plot intersection.

**UNVERIFIED:** whether lines opened after 2013 (Pink, Yellow, Purple extensions, and so on) count as "สถานีรถไฟฟ้าขนส่งมวลชน". The plain wording suggests any operating mass-transit station counts. Confirm with the BMA Department of City Planning (สำนักการวางผังและพัฒนาเมือง).

### 4.4 High-rise and large-building thresholds

The city plan does not define "high-rise" (อาคารสูง). The 10,000 m² condo threshold in ย.3–ย.7 and พ.2–พ.3 happens to match the Building Control Act's "อาคารขนาดใหญ่พิเศษ" (≥10,000 m² in one building). The Act's "อาคารสูง" means ≥23 m [S27]. The resulting setback, fire-access and road-width-versus-height rules belong to the separate national-rules note. The 2013 plan's only height caps are **12 m in ย.1 and ย.2** and some special areas.

### 4.5 Draft 4th revision: condo matrix (per building, "ในหลังเดียวกัน") [S8]

| GFA per building | Yellow ย.1–5 | Orange ย.6–10 | Brown ย.11–15 | Red พ. |
|---|---|---|---|---|
| ≤1,000 m² | ย.1 ✗, ย.2 cond.3, ย.3 cond.2, ย.4–5 ✓ | ✓ | ✓ | ✓ |
| ≤2,000 m² | ย.1–2 ✗, ย.3–4 cond.3 | ✓ | ✓ | พ.1–2 ✗ |
| ≤5,000 m² | ย.4–5 cond.3 | ✓ | ✓ | |
| ≤10,000 m² | ย.4 cond.4, ย.5 cond.3 | ✓ | ✓ | พ.3 ✗, พ.4–6 cond.2 |
| ≤30,000 m² | ✗ | cond.3 | ✓ | พ.4–6 cond.3 |
| >30,000 m² | ✗ | ✗ | ย.14–15 ✓, else ✗ | พ.7–8 cond.3, else ✗ |

The road / station conditions are:

| Condition | Road (ROW) | Distance to a station | Distance to an interchange |
|---|---|---|---|
| cond.1 | ≥12 m | ≤800 m | ≤800 m |
| cond.2 | ≥16 m | ≤650 m | ≤800 m |
| cond.3 | ≥20 m | ≤500 m | ≤800 m |
| cond.4 | ≥30 m | ≤500 m | ≤800 m |

Other draft rules:

- **Frontage classes, ข้อ ๔๒.** Each row lists the plot frontage, the far end of the access road, and how close the plot must be to the road:

  | Road (ROW) | Plot frontage | Far end of access road | Plot within |
  |---|---|---|---|
  | ≥12 m | ≥12 m | ≥8 m | 200 m |
  | ≥16 m | ≥16 m | ≥8 m | 200 m |
  | ≥20 m | ≥20 m | ≥8 m | 300 m |
  | ≥30 m | ≥30 m | ≥12 m | 500 m |

- **Distance measurement, ข้อ ๔๓–๔๔.** Distance is measured from the **station boundary**, not the platform. Interchanges ("สถานีร่วม") have their own 800 m radius.

The draft cells above are a condensed reading of the summary table in [S8]. Blank cells mean no plan-level condo condition was listed for that band. Re-verify against the full draft text before any production use.

---

## 5. FAR bonuses and transit-oriented rules

### 5.1 2013 plan, ข้อ ๕๑–๕๗ [S2]

| Clause | Measure | Eligible | Bonus | Cap on added GFA |
|---|---|---|---|---|
| ๕๒ | Low-income housing (price ≥20% below the project's average per m²; buyers' income ≥20% below the Bangkok average) or original-resident housing (within 5 km) | Any zone with residential use | up to +20% | added GFA ≤ 4 × affordable area |
| ๕๓ | Public open space / park, open to the public (excludes the open space the Building Control Act already requires) | ย.8–ย.10, พ.2–พ.5, **อาคารสาธารณะ only** | up to +20% | added GFA ≤ 5 × area provided |
| ๕๔ | Public parking within 500 m of a station or at listed stations (ศูนย์วัฒนธรรม, อ่อนนุช, ลาดกระบัง, หัวหมาก, บางบำหรุ, ตลิ่งชัน, อุดมสุข, แบริ่ง) | **อาคารสาธารณะ only** | up to +20% | ≤30 m² per extra space; the extra parking is exempt from FAR and OSR |
| **๕๕** | **Rainwater retention**: "ไม่น้อยกว่า ๑ ลูกบาศก์เมตร ต่อพื้นที่ดิน ๕๐ ตารางเมตร ให้มีอัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินเพิ่มได้ไม่เกินร้อยละห้า … เพิ่มได้ตามสัดส่วน แต่ทั้งนี้ต้องไม่เกินร้อยละยี่สิบ" | Any building | +5% per 1 m³/50 m² of land, proportional | max +20% |
| **๕๖** | **Green / energy-conservation building** certified by the Thai Green Building Institute (TREES) or another body approved by the planning committee | Any building | level 1 = +5%, 2 = +10%, 3 = +15%, 4 = +20% | — |
| **๕๗** | "ให้มีอัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินรวมกันเพิ่มได้ไม่เกินร้อยละยี่สิบ" | — | **all bonuses combined ≤ +20%** | — |

**JUDGEMENT:** a private condo is not an "อาคารสาธารณะ" (public building) in the Building Control Act sense. So bonuses ๕๓ and ๕๔ are generally unavailable to condos, and the realistic condo bonuses are **๕๒, ๕๕ and ๕๖**. An academic study of Bangkok condo FAR bonuses finds retention (๕๕) the most commonly used and cost-effective [S25]. The Act's definition of อาคารสาธารณะ is in a ministerial regulation, not the Act itself. It is left to the national-rules note.

**Tool rule for 2013 ย.7:** `FAR_effective = 5 × (1 + min(0.20, b52 + b55 + b56))`. That gives a maximum of **6.0**.

### 5.2 Transit-oriented rules in the 2013 plan

There is no automatic TOD bonus. The 2013 plan expresses TOD through:

1. The higher-density zones (ย.4, ย.7, ย.9, พ.4) that are defined as being in the mass-transit service area.
2. The **"within 500 m of a station"** alternative to the road-width condition in every zone (§4.1).
3. Bonus ๕๔ (public park-and-ride), which condos generally cannot use.

### 5.3 Draft 4th revision bonuses [S8]

| Clause | Measure | Bonus |
|---|---|---|
| ๗๔ | **TOD**: plot within 500 m of a station or 800 m of an interchange, zones ย.1–ย.10 | +20% |
| ๗๕ | Framework clause listing the public-benefit measures below | — |
| ๗๖ | Affordable housing | +20%, added GFA ≤4× |
| ๗๗ | Daycare or elderly care inside condos and offices | +20%, ≤8× |
| ๗๘ | Public open space for อาคารสาธารณะ in ย.11–15 and พ.4–8 | ≤5× |
| ๗๙ | Waterfront public space | ≤8× |
| ๘๐ | Public parking within 200 m of listed stations | 30 m² per space |
| ๘๑ | Transit facilities | ≤5× |
| ๘๒ | Public sidewalk | ≤8× |
| ๘๓ | Connecting road | ≤5× |
| ๘๔ | Rainwater retention | same as 2013 |
| ๘๕ | Green building | 5 / 10 / 15 / 20% |
| ๘๖ | Combined cap | two or more measures **≤ +25%** |
| ๘๗ | Bonus area | exempt from FAR and OSR |
| ๘๙ | Parking reduction near 20 CBD stations | up to 25% fewer spaces, with **3 m²** of public space per space removed |
| ๙๐ | High-rise and extra-large buildings using FAR above 2013 levels | must provide public space |
| ๙๑–๙๕ | FAR averaging (transfer within a large project) | up to ×1.5 on part of the project, for sites >100 rai (ย.1–5), >50 rai (ย.6–10), or >20 rai (ย.11–15, พ.3–8) |

**CONFLICT:** JLL (May 2026) reported **6 m²** of public space per parking space removed [S26]. The official August 2026 draft [S8] says **3 m²**. The later official draft should be followed, but it may still change after the petitions.

---

## 6. Recommended zone: **ย.7 (2013 plan), orange, medium-density residential**

### 6.1 Why ย.7

- **It is condo-relevant, with an interesting decision boundary.** Condos of 10,000 m² or less are allowed anywhere in the zone. Above 10,000 m² the tool must test the **road class (≥30 m ROW with the ข้อ ๓๖ frontage rules)** *or* **station proximity (≤500 m from the platform edge)**. That is exactly the "plot + road + building type → rules" logic the tool needs to show. In ย.8–ย.10 and พ.4–พ.5 there is no condo condition at all, so they would be less instructive.
- **Material FAR with a real OSR trade-off.** FAR 5, with up to 6 under bonuses. OSR 6% grows with GFA, so the footprint is capped at about 64–70% of the site. Half the open space must be permeable and planted.
- **The rule set is small and complete.** It needs one clause (ข้อ ๑๔), the road test (ข้อ ๓๖), the station test (ข้อ ๓๗) and the bonuses (ข้อ ๕๑–๕๗).
- **It aligns with the national rules.** The 10,000 m² threshold equals the Building Control Act's extra-large building, so the two layers line up.
- **It is common in the condo belt.** There are 30 sub-blocks along Sukhumvit (Ekkamai, Phra Khanong, Udom Suk, Bearing), Lat Phrao and Ratchada, and Thonburi [S12].

Alternatives considered:

- **พ.3:** FAR 7, with two tiers at 16 m and 30 m. It is richer but red commercial, and condos are a secondary use there.
- **ย.8–ย.10:** no plan-level condo condition, so the work reduces to FAR and OSR only.

### 6.2 Full ย.7 rule set (2013 plan, as amended 2026)

| Rule | Value | Source |
|---|---|---|
| Purpose | "เพื่อรองรับการอยู่อาศัยในบริเวณพื้นที่ต่อเนื่องกับเขตเมืองชั้นในซึ่งอยู่ในเขตการให้บริการของระบบขนส่งมวลชน" (housing in areas next to the inner city, within the mass-transit service area) | ข้อ ๑๔ [S2] |
| FAR | ≤ 5 : 1. The anti-subdivision rule applies. | ข้อ ๑๔ (๑) |
| OSR | ≥ 6% of GFA, but not below the Building Control Act's minimum. At least 50% of the open space must be permeable and planted. | ข้อ ๑๔ (๒) |
| Condo ≤10,000 m² | Permitted (no plan condition) | ข้อ ๑๔ (๑๑) |
| Condo >10,000 m² | Prohibited **unless** the plot is on a public road with ROW ≥30 m (plot side ≥30 m on it; road continuous to another road with the other end ≥16 m; plot within 500 m of the road edge) **or** within 500 m of a station platform edge | ข้อ ๑๔ (๑๑), ๓๖ (๔), ๓๗ |
| Hotel >50 rooms | ROW ≥16 m or a station within 500 m | ข้อ ๑๔ (๘) |
| Commerce >5,000 m² | 5,000–10,000 m²: ROW ≥16 m or a station within 500 m. >10,000 m²: ROW ≥30 m or a station within 500 m. | ข้อ ๑๔ (๑๒) |
| Office >1,000 m² | 1,000–10,000 m²: ROW ≥16 m or a station within 500 m. >10,000 m²: prohibited. | ข้อ ๑๔ (๑๓) |
| Height | No city-plan height cap. Height comes from national rules (road width versus height, high-rise ≥23 m). | [S2], [S27] |
| FAR bonuses (condo-usable) | ๕๒ affordable (+≤20%, ≤4× area); ๕๕ retention (+5% per 1 m³/50 m² of land, ≤20%); ๕๖ green building (+5/10/15/20%) | ข้อ ๕๒, ๕๕, ๕๖ |
| Bonus cap | combined ≤ +20%, so max FAR 6.0 | ข้อ ๕๗ |
| GIS attributes | `LUP_ZONE='ย.๗'`, `LUP_FAR=5`, `LUP_OSR=6`, `LUP_COLOUR='เขตสีส้ม'`. Setback and height attribute fields exist but are 0 (unused). | [S12] |

### 6.3 Real example locations (verified by point-in-polygon against the BMA layer [S12])

| # | Block | Where | Why it is a good test case |
|---|---|---|---|
| A | **ย.7-28** (1.70 km², centroid ≈ 13.6687 N, 100.6033 E) | Strip along Sukhumvit Rd from Bang Na to the Samut Prakan border. **BTS Bearing (≈13.6612, 100.6017) falls inside ย.7-28.** | Sukhumvit is in the **≥30 m** annex class and BTS stations are close, so a >10,000 m² condo **passes** via either branch. Good "big tower allowed" demo. |
| B | **ย.7-17** (2.43 km², centroid ≈ 13.7255, 100.6011) | East of Pridi Banomyong (Sukhumvit 71), toward Khlong Tan, behind the Sukhumvit frontage. A test point near Pridi × Soi Mee Suwan falls inside ย.7-17. | Pridi is only in the **16–29.99 m** class. Deep plots are beyond 500 m of BTS Phra Khanong / Ekkamai. So a condo **>10,000 m² fails** and the tool must cap GFA at 10,000 m² regardless of FAR. Good "FAR not binding, use cap binding" demo. |
| C | **ย.7-16** (1.07 km², centroid ≈ 13.7355, 100.5939) | Behind the Soi Ekkamai frontage, between Khlong Saen Saep and the planned road ข49 | Mixed case: the outcome depends on exact distance to BTS Ekkamai or the ARL and on which road the plot fronts. Good for a "distance-to-station" demo. |

Other ย.7 blocks: ย.7-21 (Phra Khanong / Bang Chak), ย.7-25 (Udom Suk to Si Nakharin), ย.7-3, ‑4, ‑5 and ‑7 (Chatuchak, Lat Phrao, Ratchada), and ย.7-6, ‑11, ‑12, ‑18, ‑19 and ‑23 to ‑27 (Thonburi side).

The nearby BTS stations themselves fall in other zones: Phra Khanong is ย.10-8, Ekkamai is ย.10-10, Udom Suk is พ.3-41, and Bang Na is a ส. block. So the "≤500 m" test usually crosses zone boundaries.

**JUDGEMENT:** these block descriptions combine the 2013 block annex [S11] with the BMA GIS geometry [S12]. The legal map in the Gazette prevails over any digitisation. The tool should state "zone from BMA GIS; verify with an official zone certificate (หนังสือรับรองการใช้ประโยชน์ที่ดิน)."

### 6.4 What happens to ย.7 under the draft

From the GIS available here, I cannot map each 2013 ย.7 block to its draft zone. The draft orange FAR-5 equivalents are **ย.9 (FAR 5, OSR 8%)** and **ย.10 (FAR 5.5, OSR 7.5%)**. There, condos of 10,000–30,000 m² per building need ROW ≥20 m, or a station within 500 m, or an interchange within 800 m. Above 30,000 m² they are prohibited. TOD +20% would apply within 500 m of a station or 800 m of an interchange [S8].

---

## 7. GIS data for zones

### 7.1 Working, no login, CORS-enabled (verified 2026-12-05 from this sandbox)

**`https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer`** [S12]

- ArcGIS MapServer, IIS. Spatial reference **EPSG:32647** (UTM 47N). It honours `outSR=4326` and `f=geojson`.
- `maxRecordCount = 1000`. The land-use layer has 607 polygons, so one request returns the whole city.
- **CORS:** responds with `Access-Control-Allow-Origin: <request origin>` and `Access-Control-Allow-Credentials: true`. A browser app can call it directly.
- Copyright text: "สำนักผังเมืองกรุงเทพมหานคร". Layer 1's description says it is the land-use map attached to the 2013 ministerial regulation.

Layers:

| id | Name | Use for the tool |
|---|---|---|
| 0 | ผังเมืองรวมกรุงเทพมหานคร (group) | — |
| **1** | **แผนผังข้อกำหนดการใช้ประโยชน์ที่ดิน** (land-use zones) | **Zone polygons.** Fields: `LUP_ZONE`, `LUP_SUBZON`, `LUP_FAR`, `LUP_OSR`, `LUP_COLOUR`, `LUP_DEST`, `LUP_USE`, `LAW_URL`, `TABLE_URL` (Google Drive links to the clause text), plus `LUP_F_SETB`, `LUP_S_SETB`, `LUP_R_SETB`, `LUP_MIN_LO`, `LUP_MAX_HE` (0 for ย.7) |
| 2 | ข้อบัญญัติควบคุมการก่อสร้างอาคาร และใช้ประโยชน์อาคาร | Building-control ordinance areas (overlay restrictions, e.g. height limits near palaces or the airport). The tool should flag any intersection. |
| 3 | ผังโครงข่ายการคมนาคมและขนส่ง | Transport network (query returned HTTP 400 with `outFields=*`; not explored further) |
| 4 | แผนผังแสดงโครงการคมนาคมและขนส่ง (รูปแบบเส้น) | **Planned road projects** (136 lines). Fields: `TPL_CODE` (ก/ข/ค/ง), `TPL_NAME` (e.g. ข๔๘), `TPL_WIDTH` (12/16/20/30 m). These are the widening lines that ข้อ ๓๖ treats as the road edge. |
| 5–12 | Transport (polygons), open-space plans, utilities, drainage, treatment areas | Not needed for v1 |

Example queries:

```
# whole land-use layer as GeoJSON (WGS84)
GET .../MapServer/1/query?where=1%3D1&outFields=LUP_ZONE,LUP_SUBZON,LUP_FAR,LUP_OSR,LUP_COLOUR&outSR=4326&geometryPrecision=6&f=geojson

# zone at a point (lon,lat)
GET .../MapServer/1/query?geometry=100.6017,13.6612&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=LUP_SUBZON,LUP_FAR,LUP_OSR&returnGeometry=false&f=json
```

The point query above returns `ย.๗-๒๘`. Zone codes use **Thai digits** (`ย.๗-๒๘`), so the app must normalise them (๐–๙ → 0–9).

**Recommendation:** snapshot layer 1 (and layers 2 and 4) into a static GeoJSON in the repo at build time, with attribution. Use live queries only as a fallback. The host has intermittently blocked foreign IPs (see 7.2), and a static file removes that runtime dependency. **UNVERIFIED:** explicit licence terms. No open-data licence is stated on the service, so treat it as public government data with attribution to สำนักการวางผังและพัฒนาเมือง กทม.

### 7.2 Other endpoints (blocked or unreachable from this sandbox, but documented)

The following all returned ECONNRESET, timeouts or a Cloudflare "Access Denied" from here, most likely because of geo or IP filtering.

| Endpoint | Notes |
|---|---|
| https://cityplangis.bangkok.go.th/cpdPortal/ | Official CPD portal. Map download page `/cpdPortal/index.php/map-download/`. |
| https://cityplangis.bangkok.go.th/BMA_CPUDD/CMPWeb | Official public zone checker |
| https://cityplangis.bangkok.go.th/arcgis/rest/services/bma/ComprehensivePlan/MapServer | Plan MapServer |
| https://cityplangis.bangkok.go.th/arcgis/rest/services/LanduseMonitor/comprehensiveplan_2556/MapServer | Layer 8 = land use, EPSG:32647 (per third-party code) |
| https://cpudgiportal.bangkok.go.th/arcgis/rest/services/ | "ข้อมูลผังเมือง_2556" service. BaanScope [S16] queries it. |
| http://3d-cpd.bangkok.go.th/ArcGIS/rest/services/DOL/LupDolWms/MapServer | Test service (plan 2556 plus transport). WMS: `.../BMA_Map_dds/MapServer/WMSServer`. |
| https://bmawebgis.cdg.co.th/CPDPortal/ | Vendor mirror |
| https://landsmaps.dol.go.th/ | DOL parcel viewer with a plan overlay (interactive only) |

### 7.3 Static documents (no login, verified)

- 2013 land-use map PDF: http://download.asa.or.th/03media/04law/cpa/mr56-bma-landuse.pdf. Also the zones-by-area PDF (`mr56-bma-area.pdf`) and the block and road annex (`mr56-bma-blocks&roads.pdf`) [S3] [S11].
- Draft 4th-revision maps and regulations: plan4bangkok.com, linked to Google Drive. The land-use map is Drive id `1ZlhSwsH3tJOm3q05ID6xnse64AXE7f_3` (23.9 MB). It downloads via `https://drive.usercontent.google.com/download?id=<id>&export=download&confirm=t` [S7]. No draft GIS service was found.

---

## 8. Decisions / open questions

### Decisions taken (JUDGEMENT; revisit if the parent disagrees)

1. **D1:** the tool computes against the **2013 plan** (as amended 2026). The draft 4th revision is shown only as an optional, labelled comparison.
2. **D2:** the **single zone is 2013 ย.7**: FAR 5, OSR 6%, condo >10,000 m² only on ROW ≥30 m or within 500 m of a station.
3. **D3:** condo bonuses are limited to ๕๒, ๕๕ and ๕๖, with a combined cap of +20%. ๕๓ and ๕๔ are treated as unavailable because a condo is not an อาคารสาธารณะ.
4. **D4:** GFA counts all enclosed floor area, including parking and basements. This is conservative.
5. **D5:** zone polygons come from the BMA GI-platform layer 1, snapshotted to static GeoJSON. Road class is a user input, pre-filled from the annex road list. Station distance is computed from station or platform geometry with a 500 m buffer.
6. **D6:** OSR is solved jointly with GFA. Required open space = max(6% × GFA, BCA minimum), and at least half of it must be permeable and planted.

### Open questions / uncertainties

- **Q1 (FAR counting):** do balconies, basements, parking and roof structures count toward "พื้นที่อาคารรวม"? The plan does not say. Practice may follow BMA permit-office interpretation. **UNVERIFIED.**
- **Q2 (site area and widening lines):** does land inside a planned widening line (layer 4, ก/ข roads) count toward site area for FAR? **UNVERIFIED.**
- **Q3 (per building or per project):** the 2013 condo threshold ("พื้นที่อาคารรวมเกิน ๑๐,๐๐๐ ตารางเมตร") does not say per building. The draft explicitly says per building ("ในหลังเดียวกัน"). For two 9,000 m² towers on one plot, the 2013 answer is uncertain. **Recommend: per project (conservative), with a note.**
- **Q4 (which stations count):** do post-2013 lines count as "สถานีรถไฟฟ้าขนส่งมวลชน"? Does a station under construction count? **UNVERIFIED.**
- **Q5 (road list scope):** ข้อ ๓๖ refers to roads "ตามที่กำหนดในรายการประกอบแผนผัง" (in the annex list). How should a road with ≥30 m actual ROW but not in the annex be treated? **UNVERIFIED.** The tool should ask the user.
- **Q6 (continuity clause):** exactly how to test "ยาวต่อเนื่องกันโดยตลอดจนไปเชื่อมต่อกับถนนสาธารณะอื่น". For annex-listed roads it is assumed satisfied.
- **Q7 (GIS fidelity and licence):** the GIS digitisation may differ from the legal Gazette map at block edges. No licence is stated. The cpudgiapp host might start blocking foreign traffic, as its sibling hosts do.
- **Q8 (draft timing and content):** enforcement is expected in about late 2027 but depends on about 5,000 petitions and a pending lawsuit. The draft values (including 3 m² versus JLL's 6 m² for parking-reduction public space) may change.
- **Q9 (draft zone mapping):** the 2013 ย.7 blocks cannot be mapped to draft zones without the draft GIS, which was not found. Only PDF maps are available.
- **Q10 (interaction with Building Control Act open space):** the OSR minimum is the greater of the plan value and the Act's "ที่ว่าง" minimum (likely in กฎกระทรวง ฉบับที่ ๕๕ for residential buildings). The national-rules note needs to supply that number.

---

## 9. Sources

Primary legal texts:

- **[S1]** Royal Gazette, เล่ม ๑๓๐ ตอนที่ ๔๑ ก (16 May 2013), กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๕๖. Archived copy: http://web.archive.org/web/20231206141938/https://www.ratchakitcha.soc.go.th/DATA/PDF/2556/A/041/1.PDF (the live ratchakitcha.soc.go.th site returns 403 to automated clients).
- **[S2]** Full text of the 2013 regulation, with clauses ข้อ ๑–๕๘ and the annexes (ASA mirror of the Gazette, 287 pp.): https://download.asa.or.th/03media/04law/cpa/mr56-bma-full.pdf. Clauses used: ข้อ ๔, ๑๔, ๓๖, ๓๗, ๕๑–๕๗.
- **[S3]** ASA index of comprehensive-plan regulations, which shows the 2018 expiry struck through: https://asa.or.th/mr-cp/. 2013 land-use map: http://download.asa.or.th/03media/04law/cpa/mr56-bma-landuse.pdf. Zones by area: http://download.asa.or.th/03media/04law/cpa/mr56-bma-area.pdf.
- **[S4]** พระราชบัญญัติการผังเมือง พ.ศ. ๒๕๖๒ (Town Planning Act 2019), ม.๑๑๐–๑๑๑. Royal Gazette 2562/A/071: http://web.archive.org/web/20231206152459id_/https://www.ratchakitcha.soc.go.th/DATA/PDF/2562/A/071/T_0027.PDF
- **[S5]** พระราชบัญญัติการผังเมือง (ฉบับที่ ๔) พ.ศ. ๒๕๕๘, ม.๑๔ (REIC copy): https://reic.or.th/Upload/58_33965_1540186042_47552.PDF
- **[S6]** ข้อบัญญัติกรุงเทพมหานคร เรื่อง ให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๖๙. Gazette เล่ม ๑๔๓ ตอนพิเศษ ๖๖ ง (13 Mar 2026). ASA copy: https://download.asa.or.th/03media/04law/cpa/bb69-bma.pdf
- **[S7]** Official draft 4th-revision site (process, public display, maps, regulations): https://plan4bangkok.com/ and https://plan4bangkok.com/process/. Land-use map: https://drive.usercontent.google.com/download?id=1ZlhSwsH3tJOm3q05ID6xnse64AXE7f_3&export=download&confirm=t
- **[S8]** Draft regulation text (129 pp.) and draft summary table of zones, FAR, OSR and use conditions, downloaded from the plan4bangkok.com Drive folder [S7]: draft ข้อ ๔, ๔๒–๔๔, ๗๔–๙๕, and the annex table.
- **[S11]** 2013 block and road annex (รายการประกอบแผนผัง: block descriptions and road classes, items 11–14): http://download.asa.or.th/03media/04law/cpa/mr56-bma-blocks&roads.pdf

GIS:

- **[S12]** BMA GI Platform: BMAGI_Planing MapServer (layers 1, 2 and 4 queried 2026-12-05): https://cpudgiapp.bangkok.go.th/arcgis/rest/services/GI_Platform/BMAGI_Planing/MapServer
- **[S13]** BMA CPD portal and zone checker (unreachable from here): https://cityplangis.bangkok.go.th/cpdPortal/ and https://cityplangis.bangkok.go.th/BMA_CPUDD/CMPWeb
- **[S14]** Other BMA ArcGIS services (unreachable from here): https://cityplangis.bangkok.go.th/arcgis/rest/services/bma/ComprehensivePlan/MapServer, https://cityplangis.bangkok.go.th/arcgis/rest/services/LanduseMonitor/comprehensiveplan_2556/MapServer, https://cpudgiportal.bangkok.go.th/arcgis/rest/services/, http://3d-cpd.bangkok.go.th/ArcGIS/rest/services/DOL/LupDolWms/MapServer
- **[S15]** Dataset catalogue entry listing cpudgiapp services: https://dateno.io/registry/catalog/temp00005426/
- **[S16]** BaanScope open data (CC BY 4.0; zone FAR and OSR aggregates; queries cpudgiportal): https://baanscope.com/data

Secondary (press, consultancies, academic):

- **[S19]** MGR Online, 2013, BMA information centre for the new plan from 16 May 2013: https://mgronline.com/qol/detail/9560000058229
- **[S20]** Thansettakij, about 5,000 petitions after the 90-day display; enforcement in 2027: https://www.thansettakij.com/real-estate/673416
- **[S21]** The Nation, "Bangkok city plan faces 5,000 requests for changes after 90-day review": https://www.nationthailand.com/business/property/40073336
- **[S22]** The Nation, "Bangkok fast-tracks 4th city plan revision…": https://www.nationthailand.com/news/general/40062056. Also Time Out Bangkok, "Bangkok's long-awaited city plan set for 2027 rollout": https://www.timeout.com/bangkok/news/bangkoks-long-awaited-city-plan-set-for-2027-rollout-060225
- **[S23]** Thai PBS, residents sue BMA and DPT over the draft plan: https://www.thaipbs.or.th/news/content/506739. Also Thai PBS Policy Watch on the 90-day display: https://policywatch.thaipbs.or.th/article/agriculture-62
- **[S24]** Wikipedia, Bangkok Comprehensive Plan (conflicting date for the display period): https://en.wikipedia.org/wiki/Bangkok_Comprehensive_Plan
- **[S25]** Likitanupak and Laingern, *Property Management Review* (2025), on FAR bonus measures for condominiums: https://so09.tci-thaijo.org/index.php/PMR/article/view/7652
- **[S26]** JLL, "Bangkok's parking reform faces market reality" (May 2026): https://www.jll.com/en-au/insights/bangkoks-parking-reform-faces-market-reality
- **[S27]** พระราชบัญญัติควบคุมอาคาร พ.ศ. ๒๕๒๒ (as amended), ม.๔: definitions of อาคารสูง (≥23 m) and อาคารขนาดใหญ่พิเศษ (≥10,000 m²). Copy used: https://ams.medsci.nu.ac.th/wp-content/uploads/2022/07/LAW2022/S24-%20%E0%B8%9E%E0%B8%A3%E0%B8%B0%E0%B8%A3%E0%B8%B2%E0%B8%8A%E0%B8%9A%E0%B8%B1%E0%B8%8D%E0%B8%8D%E0%B8%B1%E0%B8%95%E0%B8%B4%E0%B8%84%E0%B8%A7%E0%B8%9A%E0%B8%84%E0%B8%B8%E0%B8%A1%E0%B8%AD%E0%B8%B2%E0%B8%84%E0%B8%B2%E0%B8%A3%20%E0%B8%9E.%E0%B8%A8.%202522.pdf
