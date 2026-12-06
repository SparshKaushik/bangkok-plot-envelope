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

/**
 * Floor-to-floor heights used by the concept designs (m). MR55 ข้อ22 (R19) minimums: rooms 2.60, offices 3.00,
 * shops (ห้องขายสินค้า) 3.50. Condo over shops keeps the condo's 4.5 m ground floor, which clears the shop minimum;
 * the dormitory runs compact 2.85 m floors over a 4.2 m lobby.
 */
export const FLOOR = {
  condo: { ground: 4.5, typical: 3.0 },
  mixed: { ground: 4.5, typical: 3.0 },
  dorm: { ground: 4.2, typical: 2.85 },
  hotel: { ground: 5.0, typical: 3.2 },
  office: { ground: 5.0, typical: 3.8 },
  parking: 3.0,
} as const;
/** MR55 ข้อ22 (R19) minimum floor-to-floor by room use (m). */
export const MIN_STOREY = { room: 2.6, office: 3.0, shop: 3.5 } as const;
/** Parapet / roof plant allowance above the roof deck, counted in the 2:1 height (D10). */
export const PARAPET = 1.5;

/** Open space as share of land (R12, BMA52 / MR33 ข้อ6). Residential, and buildings mixing housing with other uses: 30%. */
export const LAND_OPEN_SPACE: Record<BuildingType, number> = { condo: 0.3, mixed: 0.3, dorm: 0.3, hotel: 0.1, office: 0.1 };
/** Open space as share of the largest floor (R13, MR55 ข้อ33). Residential 30%, others 10%. */
export const FLOOR_OPEN_SPACE: Record<BuildingType, number> = { condo: 0.3, mixed: 0.3, dorm: 0.3, hotel: 0.1, office: 0.1 };

/** Parking (R27, BMA84/85). Car area incl. aisles ≈ 28 m² (2.40×5.00 bay + share of 6.00 m aisle). */
export const CAR_AREA = 28;
export const PARKING_MODULE_WIDTH = 16; // 5 + 6 + 5 m two-sided 90° module (R29)
/** R27 per-use rates (m² of floor area per car): office and commercial 1 per 60 m²; large buildings at least 1 per 120 m². */
export const PARKING_RATE = { office: 60, commercial: 60, large: 120 } as const;

/**
 * Design defaults (editable assumptions, shown in the UI).
 * - mixed: the condo programme over street-front shops. Shops line the street faces of the ground floor, `shopDepth`
 *   deep, on up to `retailShare` of the ground floor left after the residential lobby, up to `retailMax` (kept under
 *   the 10,000 m² of the 2025 commercial EIA notice; beyond that it is a shopping centre, a different typology) and
 *   the ย.7 commerce cap (ข้อ ๑๔ (๑๒)).
 * - dorm: compact 22 m² rooms (dormitory rooms may go down to 12 m², ≥ 3 m wide; apartment units ≥ 20 m², R20).
 */
export const DESIGN = {
  condo: { netToGross: 0.75, avgUnit: 35 },
  mixed: { netToGross: 0.75, avgUnit: 35, retailShare: 0.65, retailMax: 9999, shopDepth: 18 },
  dorm: { netToGross: 0.72, avgUnit: 22 },
  hotel: { netToGross: 0.65, avgKey: 32 },
  office: { netToGross: 0.8 },
} as const;

/** R20 room minimums (MR55 ข้อ19–21; BMA27, BMA30): apartment / condo unit, dormitory room. */
export const ROOM_MIN = { unit: 20, dormRoom: 12, dormWidth: 3 } as const;

export const EIA = { units: 80, usableArea: 4000 } as const;
/** MNRE (ฉบับที่ 2) 2568: retail, department-store and office + retail buildings ≥ 10,000 m² or ≥ 23 m (R33). */
export const EIA_COMMERCIAL = { area: 10000, height: 23 } as const;
/** ย.7 commerce tiers (ข้อ ๑๔ (๑๒)): ≤ 5,000 m² anywhere; ≤ 10,000 m² on a ≥ 16 m road; above that a ≥ 30 m road (or a station). */
export const COMMERCE_Y7 = { free: 5000, mid: 10000 } as const;
