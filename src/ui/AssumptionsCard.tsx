import type { Toggles } from '../engine/types';

export function AssumptionsCard({ t, onChange, stationText }: { t: Toggles; onChange(p: Partial<Toggles>): void; stationText: string }) {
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
          Corner plot: 2:1 plane from the wider road <em>MR55 ข้อ46 (R1c), ≤ 60 m along the narrower road</em>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={t.roadConnects} onChange={(e) => onChange({ roadConnects: e.target.checked })} />
        <span>
          Frontage road runs through to another qualifying public road <em>ข้อ ๓๖ — assumed, verify on site</em>
        </span>
      </label>
    </div>
  );
}
