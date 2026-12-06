import { COMMERCE_Y7, DESIGN, FLOOR, MIN_STOREY, PARKING_RATE, ROOM_MIN } from '../engine/constants';
import type { BuildingType, Toggles } from '../engine/types';
import { fmt } from './hooks';

const TYPE_NAME: Record<BuildingType, string> = {
  condo: 'Condominium',
  mixed: 'Condo over shops',
  dorm: 'Serviced apt / dorm',
  hotel: 'Hotel',
  office: 'Office',
};

/** The design defaults behind the concept designs of one building type, each with the rule it is held to. */
function designDefaults(type: BuildingType): { k: string; v: string; clause: string }[] {
  const F = FLOOR[type];
  const m = (x: number) => `${fmt(x, 2)} m`;
  const large = `large buildings at least 1 per ${PARKING_RATE.large} m² of the whole building`;
  if (type === 'mixed') {
    const D = DESIGN.mixed;
    return [
      {
        k: 'Floors',
        v: `${fmt(F.ground, 1)} m shop floor (shops ≥ ${m(MIN_STOREY.shop)}), ${m(F.typical)} above (rooms ≥ ${m(MIN_STOREY.room)})`,
        clause: 'MR55 ข้อ22 (R19)',
      },
      {
        k: 'Shops',
        v:
          `line the street faces of the ground floor, ${D.shopDepth} m deep, on up to ${Math.round(D.retailShare * 100)}% of the floor left ` +
          `after the residential lobby and ≤ ${fmt(D.retailMax)} m². ย.7 caps commerce at ${fmt(COMMERCE_Y7.free)} m² anywhere, ` +
          `${fmt(COMMERCE_Y7.mid)} m² on a ≥ 16 m road or near a station, more on a ≥ 30 m road or near a station`,
        clause: 'ข้อ ๑๔ (๑๒), ข้อ ๓๖–๓๗',
      },
      { k: 'Units', v: `${D.avgUnit} m² average, ${Math.round(D.netToGross * 100)}% net-to-gross; units ≥ ${ROOM_MIN.unit} m²`, clause: 'MR55 ข้อ19 (R20)' },
      {
        k: 'Rules by use',
        v:
          `each use takes its own share: parking 1 per ${PARKING_RATE.commercial} m² of shops + 1 per unit ≥ 60 m², each rounded up, ` +
          `with ${large}; open space 30% because the building includes housing`,
        clause: 'BMA84–85 (R27); BMA52 (R12)',
      },
    ];
  }
  if (type === 'dorm') {
    const D = DESIGN.dorm;
    return [
      { k: 'Floors', v: `${fmt(F.ground, 1)} m lobby, ${m(F.typical)} typical (rooms ≥ ${m(MIN_STOREY.room)})`, clause: 'MR55 ข้อ22 (R19)' },
      {
        k: 'Rooms',
        v:
          `${D.avgUnit} m² studios, ${Math.round(D.netToGross * 100)}% net-to-gross. Dormitory rooms ≥ ${ROOM_MIN.dormRoom} m² and ` +
          `≥ ${ROOM_MIN.dormWidth} m wide; apartment units ≥ ${ROOM_MIN.unit} m²`,
        clause: 'MR55 ข้อ19–21; BMA27, BMA30 (R20)',
      },
      { k: 'Parking', v: `rooms under 60 m² carry no per-room rate: ${large}`, clause: 'BMA84–85 (R27)' },
    ];
  }
  if (type === 'condo') {
    const D = DESIGN.condo;
    return [
      { k: 'Floors', v: `${fmt(F.ground, 1)} m lobby, ${m(F.typical)} typical (rooms ≥ ${m(MIN_STOREY.room)})`, clause: 'MR55 ข้อ22 (R19)' },
      { k: 'Units', v: `${D.avgUnit} m² average, ${Math.round(D.netToGross * 100)}% net-to-gross; units ≥ ${ROOM_MIN.unit} m²`, clause: 'MR55 ข้อ19 (R20)' },
      { k: 'Parking', v: `1 per unit ≥ 60 m²; ${large}`, clause: 'BMA84–85 (R27)' },
    ];
  }
  if (type === 'hotel') {
    const D = DESIGN.hotel;
    return [
      { k: 'Floors', v: `${fmt(F.ground, 1)} m lobby, ${m(F.typical)} typical (rooms ≥ ${m(MIN_STOREY.room)})`, clause: 'MR55 ข้อ22 (R19)' },
      { k: 'Keys', v: `${D.avgKey} m² average, ${Math.round(D.netToGross * 100)}% net-to-gross`, clause: 'Hotel Act room sizes not checked' },
    ];
  }
  return [
    { k: 'Floors', v: `${fmt(F.ground, 1)} m lobby, ${m(F.typical)} typical (offices ≥ ${m(MIN_STOREY.office)})`, clause: 'MR55 ข้อ22 (R19)' },
    { k: 'Lettable', v: `${Math.round(DESIGN.office.netToGross * 100)}% net-to-gross`, clause: 'design default' },
  ];
}

export function AssumptionsCard({
  t,
  onChange,
  stationText,
  type,
}: {
  t: Toggles;
  onChange(p: Partial<Toggles>): void;
  stationText: string;
  type: BuildingType;
}) {
  return (
    <div className="assume">
      <p className="muted small">
        Where the law is unclear the tool uses the conservative reading. Each toggle names the clause it relaxes.
      </p>
      <label className="field">
        <span>
          FAR bonus <em>ข้อ ๕๒ / ๕๕ / ๕๖ (cap ข้อ ๕๗)</em>
        </span>
        <select value={t.farBonusPct} onChange={(e) => onChange({ farBonusPct: Number(e.target.value) })}>
          {[0, 5, 10, 15, 20].map((v) => (
            <option key={v} value={v}>
              {v === 0 ? 'None (default)' : `+${v}% → FAR ${(5 * (1 + v / 100)).toFixed(2)}`}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>
          Station within 500 m <em>ข้อ ๓๗</em>
        </span>
        <select value={t.station} onChange={(e) => onChange({ station: e.target.value as Toggles['station'] })}>
          <option value="auto">Auto: {stationText}</option>
          <option value="yes">Yes (override)</option>
          <option value="no">No (override)</option>
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={t.excludeParkingFromGfa} onChange={(e) => onChange({ excludeParkingFromGfa: e.target.checked })} />
        <span>
          Exclude parking from GFA <em>D1 — the 2013 plan has no exclusion; default counts it</em>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={t.cornerRelaxation} onChange={(e) => onChange({ cornerRelaxation: e.target.checked })} />
        <span>
          Corner plot: narrower road counts as wide as the wider one for the 2:1 plane <em>MR55 ข้อ46 (R1c), roads meeting at a corner, ≤ 60 m along the narrower road</em>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={t.roadConnects} onChange={(e) => onChange({ roadConnects: e.target.checked })} />
        <span>
          Frontage road runs through to another qualifying public road <em>ข้อ ๓๖ (use gating) and MR33 ข้อ2 (high-rise) — assumed, verify on site</em>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={t.fireRoadPlanted} onChange={(e) => onChange({ fireRoadPlanted: e.target.checked })} />
        <span>
          High-rise: grass-block fire road counts as planted open space
          <em>MR33 ข้อ3 wants it paved; ข้อ ๑๔(๒) wants half the OSR planted — unclear, default no</em>
        </span>
      </label>
      <div>
        <div className="section-h">Design defaults · {TYPE_NAME[type]}</div>
        <ul className="notes">
          {designDefaults(type).map((r) => (
            <li key={r.k}>
              <b>{r.k}:</b> {r.v} <em className="muted">· {r.clause}</em>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
