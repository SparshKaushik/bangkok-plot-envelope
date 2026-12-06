import type { XY } from '../geo/local';

/**
 * condo: อาคารอยู่อาศัยรวม (condominium). mixed: condo over ground-floor shops (อาคารอยู่อาศัยรวม + พาณิชยกรรม).
 * dorm: serviced apartment / dormitory (หอพัก / อพาร์ตเมนต์, also อาคารอยู่อาศัยรวม under BMA def. 113).
 */
export type BuildingType = 'condo' | 'mixed' | 'dorm' | 'hotel' | 'office';
/** Building types with housing in them: residential open-space shares (R12/R13) and the condo use gate apply. */
export const RESIDENTIAL: readonly BuildingType[] = ['condo', 'mixed', 'dorm'];
export const isResidential = (t: BuildingType) => RESIDENTIAL.includes(t);
export type EdgeKind = 'road' | 'private' | 'water';
export type Regime = 'B' | 'C';

export interface EdgeSpec {
  kind: EdgeKind;
  /** Road right-of-way W (m), boundary to boundary. */
  roadWidth?: number;
  roadName?: string;
  roadNameTh?: string;
  /** Public road (in the BMA register, or a state highway). Private sois don't drive the 2:1 plane or road gating. */
  isPublic?: boolean;
  /** Group id: edges on the same road share it (frontage is summed per road). */
  roadKey?: string;
  waterWidth?: number;
  largeWater?: boolean;
}

export interface Toggles {
  /** FAR bonus (ข้อ ๕๒/๕๕/๕๖), percent, 0–20. Off (0) by default. */
  farBonusPct: number;
  /** D1: exclude parking floors from GFA. Off by default (conservative). */
  excludeParkingFromGfa: boolean;
  /** R1c corner relaxation: use the wider road for the 2:1 plane. Off by default. */
  cornerRelaxation: boolean;
  /** Station proximity: auto (from data) or user override. */
  station: 'auto' | 'yes' | 'no';
  /** ข้อ ๓๖ / MR33 ข้อ2: frontage road runs continuously to another qualifying public road (assumed, verify). */
  roadConnects: boolean;
  /** Regime C: a grass-block fire road counts toward the planted half of the OSR. Off by default. */
  fireRoadPlanted: boolean;
}

export const DEFAULT_TOGGLES: Toggles = {
  farBonusPct: 0,
  excludeParkingFromGfa: false,
  cornerRelaxation: false,
  station: 'auto',
  roadConnects: true,
  fireRoadPlanted: false,
};

export interface SiteInput {
  /** Plot ring in local metres, counter-clockwise, open. */
  plot: XY[];
  /** One spec per edge i (plot[i] -> plot[i+1]). */
  edges: EdgeSpec[];
  zone: string;
  /** Distance from plot boundary to nearest operational platform/station (m); null if unknown. */
  stationDistance: number | null;
  stationName?: string;
  type: BuildingType;
  toggles: Toggles;
}

export type Status = 'pass' | 'fail' | 'binding' | 'applies' | 'info' | 'warn';

export interface RuleLine {
  id: string;
  group: 'intensity' | 'use' | 'coverage' | 'setback' | 'height' | 'regime' | 'parking' | 'flag';
  title: string;
  value: string;
  detail?: string;
  clause: string;
  status: Status;
}
