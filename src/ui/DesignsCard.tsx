import { useState } from 'react';
import type { Check, Design } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import { fmt } from './hooks';
import { REGIMES, regimeTooltip } from './regimes';
import { RegimeExplainer } from './EnvelopeCard';

const MAIN_LABEL: Record<BuildingType, string> = { condo: 'Residential', mixed: 'Residential', dorm: 'Room', hotel: 'Hotel', office: 'Office' };
const NET_LABEL: Record<BuildingType, string> = {
  condo: 'Saleable area (NSA)',
  mixed: 'Saleable area (NSA)',
  dorm: 'Lettable room area (net)',
  hotel: 'Room area (net)',
  office: 'Lettable area (NLA)',
};
const UNIT_LABEL: Record<BuildingType, string> = { condo: 'units', mixed: 'units', dorm: 'rooms', hotel: 'keys', office: '' };
const UNIT_SHORT: Record<BuildingType, string> = { condo: 'u', mixed: 'u', dorm: 'rooms', hotel: 'keys', office: '' };
const STATUS = { pass: '✓', fail: '✕', warn: '!', info: 'i' } as const;

/** Status chip for a design: the building regime it fits (`Mid-rise (B)` / `High-rise (C)`), or that it fails. */
export function designBadge(d: Design): { text: string; tone: 'B' | 'C' | 'bad'; title: string } {
  const r = d.regime === 'C' ? 'C' : 'B';
  if (d.feasible) return { text: REGIMES[r].short, tone: r, title: `Fits the ${regimeTooltip(r)}` };
  return {
    text: d.totals ? 'Fails' : 'N/A',
    tone: 'bad',
    title: d.totals ? `Fails a ${REGIMES[r].short} check: ${d.reason ?? ''}` : (d.reason ?? 'No buildable massing'),
  };
}

/** One compact KPI line for the dock: `13,200 m² · 24 fl · 248 u` (`+ 1,300 m² shops` for a condo over shops). */
export function designKpiLine(d: Design, type: BuildingType): string {
  const t = d.totals;
  if (!t) return 'No buildable massing';
  const parts = [`${fmt(t.gfa)} m²`, `${t.floors} fl`];
  if (type === 'office') parts.push(`${fmt(t.net)} m² NLA`);
  else parts.push(`${t.units} ${UNIT_SHORT[type]}`);
  if (t.retailGross > 0.5) parts.push(`${fmt(t.retailGross)} m² shops`);
  return parts.join(' · ');
}

/** Pass/total over the checks that can pass or fail (info rows excluded). */
export function checkScore(checks: Check[]) {
  const counted = checks.filter((c) => c.status !== 'info');
  const pass = counted.filter((c) => c.status === 'pass').length;
  const fail = counted.some((c) => c.status === 'fail');
  const warn = counted.some((c) => c.status === 'warn');
  return { pass, total: counted.length, tone: fail ? 'bad' : warn ? 'warn' : 'ok' } as const;
}

/** Full detail for one concept design: KPIs, reconciled areas, floor schedule, checklist, notes. */
export function DesignBreakdown({ design: d, type }: { design: Design; type: BuildingType }) {
  const [showFloors, setShowFloors] = useState(false);
  const t = d.totals;
  const shops = type === 'mixed' || (t?.retailGross ?? 0) > 0.5;
  return (
    <div className="designs">
      <p className="design-tag">{d.tagline}</p>
      {!t && <div className="callout bad">{d.reason}</div>}
      {t && (
        <>
          {!d.feasible && <div className="callout bad">Fails: {d.reason}</div>}
          <div className={`dkpis${shops ? ' k7' : ''}`}>
            <div>
              <b>{fmt(t.gfa)}</b>
              <span>GFA m²</span>
            </div>
            <div>
              <b>{fmt(t.far, 2)}</b>
              <span>FAR</span>
            </div>
            <div>
              <b>{t.floors}</b>
              <span>floors</span>
            </div>
            <div>
              <b>{fmt(t.deck, 1)} m</b>
              <span>roof deck</span>
            </div>
            {type !== 'office' ? (
              <div>
                <b>{t.units}</b>
                <span>{UNIT_LABEL[type]}</span>
              </div>
            ) : (
              <div>
                <b>{fmt(t.net)}</b>
                <span>lettable m²</span>
              </div>
            )}
            <div>
              <b>
                {t.parkingSupplied}/{t.parkingRequired}
              </b>
              <span>parking</span>
            </div>
            {shops && (
              <div title="Street-front shops on the ground floor">
                <b>{fmt(t.retailGross)}</b>
                <span>shops m²</span>
              </div>
            )}
          </div>

          <RegimeExplainer compact current={d.regime === 'C' ? 'C' : 'B'} />

          <div className="section-h">Area breakdown</div>
          <table className="areas">
            <tbody>
              <tr>
                <td>{MAIN_LABEL[type]} floors (gross)</td>
                <td>{fmt(t.mainGross)}</td>
              </tr>
              <tr className="sub">
                <td>↳ {NET_LABEL[type]}</td>
                <td>{fmt(t.net)}</td>
              </tr>
              <tr className="sub">
                <td>↳ Core & circulation</td>
                <td>{fmt(t.core)}</td>
              </tr>
              <tr>
                <td>Lobby & services</td>
                <td>{fmt(t.lobbyGross)}</td>
              </tr>
              {shops && (
                <tr>
                  <td>Street-front shops (ground floor)</td>
                  <td>{fmt(t.retailGross)}</td>
                </tr>
              )}
              <tr>
                <td>Parking ({t.parkingSupplied} bays × 28 m²)</td>
                <td>{fmt(t.parkingGross)}</td>
              </tr>
              <tr className="total">
                <td>Total enclosed floor area</td>
                <td>{fmt(t.grossAll)}</td>
              </tr>
              {Math.abs(t.grossAll - t.gfa) > 0.5 && (
                <tr className="sub">
                  <td>GFA counted for FAR (parking excluded)</td>
                  <td>{fmt(t.gfa)}</td>
                </tr>
              )}
              <tr>
                <td>Ground coverage · open space</td>
                <td>
                  {fmt(t.footprint)} · {fmt(t.openSpace)}
                </td>
              </tr>
            </tbody>
          </table>

          <button className="link" aria-expanded={showFloors} onClick={() => setShowFloors((v) => !v)}>
            {showFloors ? '▾ Hide' : '▸ Show'} floor schedule ({d.floors.length})
          </button>
          {showFloors && (
            <table className="floors">
              <thead>
                <tr>
                  <th>Fl</th>
                  <th>Level (m)</th>
                  <th>Use</th>
                  <th>Area m²</th>
                </tr>
              </thead>
              <tbody>
                {[...d.floors].reverse().map((f) => (
                  <tr key={f.level}>
                    <td>{f.level}</td>
                    <td>
                      {fmt(f.z0, 1)}–{fmt(f.z1, 1)}
                    </td>
                    <td>
                      {[
                        f.mainArea > 1 && MAIN_LABEL[type].toLowerCase(),
                        f.retailArea > 1 && 'shops',
                        f.parkingArea > 1 && 'parking',
                        f.lobbyArea > 1 && 'lobby',
                      ]
                        .filter(Boolean)
                        .join(' + ')}
                      {f.part === 'tower' ? ' · tower' : f.part === 'podium' ? ' · podium' : ''}
                    </td>
                    <td>{fmt(f.area)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td colSpan={3}>Sum</td>
                  <td>{fmt(d.floors.reduce((s, f) => s + f.area, 0))}</td>
                </tr>
              </tbody>
            </table>
          )}

          <div className="section-h">Checklist</div>
          <div className="checks">
            {d.checks.map((c) => (
              <div key={c.id} className={`check-row ${c.status}`}>
                <span className={`ck ${c.status}`} aria-label={c.status}>
                  {STATUS[c.status]}
                </span>
                <div className="ck-body">
                  <div className="ck-top">
                    <span className="ck-label">{c.label}</span>
                    <span className="ck-val">{c.value}</span>
                  </div>
                  <div className="ck-limit">
                    {c.limit} · <span lang="th">{c.clause}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {d.notes.length > 0 && (
            <>
              <div className="section-h">Design notes</div>
              <ul className="notes">
                {d.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
