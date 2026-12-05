// Rule values for zone ย.7 (2013 Bangkok Comprehensive Plan) and the Building Control rules.
// Clause references follow research 01/02; rule ids (R1…) match 02's master table.
import type { BuildingType } from './types';

export const ZONE_Y7 = { far: 5, osrPct: 6, bonusCapPct: 20 } as const;

/** Regime B ceiling: roof deck strictly below 23.00 m (high-rise definition, MR33 / BMA def 110). */
export const HIGH_RISE_H = 23;
/** Extra-large building: GFA ≥ 10,000 m² (MR33 / BMA def 102). */
export const EXTRA_LARGE_GFA = 10000;
/** Regime C clearance from boundaries and roads, incl. basements (R8, MR33 ข้อ4). */
export const HR_SETBACK = 6;

/** Floor-to-floor heights used by the concept designs (m). MR55 ข้อ22 minimum clear: residential 2.60, office 3.00. */
export const FLOOR = {
  condo: { ground: 4.5, typical: 3.0 },
  hotel: { ground: 5.0, typical: 3.2 },
  office: { ground: 5.0, typical: 3.8 },
  parking: 3.0,
} as const;
/** Parapet / roof plant allowance above the roof deck, counted in the 2:1 height (D10). */
export const PARAPET = 1.5;

/** Open space as share of land (R12, BMA52 / MR33 ข้อ6). */
export const LAND_OPEN_SPACE: Record<BuildingType, number> = { condo: 0.3, hotel: 0.1, office: 0.1 };
/** Open space as share of the largest floor (R13, MR55 ข้อ33). Residential 30%, others 10%. */
export const FLOOR_OPEN_SPACE: Record<BuildingType, number> = { condo: 0.3, hotel: 0.1, office: 0.1 };

/** Parking (R27, BMA84/85). Car area incl. aisles ≈ 28 m² (2.40×5.00 bay + share of 6.00 m aisle). */
export const CAR_AREA = 28;
export const PARKING_MODULE_WIDTH = 16; // 5 + 6 + 5 m two-sided 90° module (R29)

/** Design defaults (editable assumptions, shown in the UI). */
export const DESIGN = {
  condo: { netToGross: 0.75, avgUnit: 35 },
  hotel: { netToGross: 0.65, avgKey: 32 },
  office: { netToGross: 0.8 },
} as const;

export const EIA = { units: 80, usableArea: 4000 } as const;
