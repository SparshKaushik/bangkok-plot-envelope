import { useState } from 'react';
import type { Check, Design, Totals } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import { fmt } from './hooks';
import { REGIMES, regimeTooltip } from './regimes';
import { RegimeExplainer } from './EnvelopeCard';
import { IconSparkles } from './icons';

const MAIN_LABEL: Record<BuildingType, string> = { condo: 'Residential', mixed: 'Residential', dorm: 'Room', hotel: 'Hotel', office: 'Office' };
const NET_LABEL: Record<BuildingType, string> = {
  condo: 'Saleable area (NSA)',
  mixed: 'Saleable area (NSA)',
  dorm: 'Lettable room area (net)',
  hotel: 'Room area (net)',
  office: 'Lettable area (NLA)',
};
const UNIT_LABEL: Record<BuildingType, string> = { condo: 'units', mixed: 'units', dorm: 'rooms', hotel: 'keys', office: '' };
const UNIT_SHORT: Record<BuildingType, string> = { condo: 'units', mixed: 'units', dorm: 'rooms', hotel: 'keys', office: '' };
const STATUS = { pass: '✓', fail: '✕', warn: '!', info: 'i' } as const;

/** Plural word for the counted units: a custom concept's own label (`suites`, `lofts`), else the type's. */
const unitWord = (d: Design, type: BuildingType, long = false) => d.unitLabel || (long ? UNIT_LABEL : UNIT_SHORT)[type];
/** Offices count lettable m², unless a custom concept on office rules names its own units (e.g. serviced suites). */
const countsUnits = (d: Design, type: BuildingType, t: Totals) => type !== 'office' || (!!d.unitLabel && t.units > 0);

/** Short, plain-English reason for why a concept cannot be built on this plot (shown directly on the dock card). */
export function shortBlockedReason(d: Design): string {
  const r = d.reason ?? '';
  if (/Needs ≥ 12 m frontage on a public road ≥ 10 m wide/i.test(r)) {
    if (/no public road/i.test(r)) return 'Needs a public road ≥ 10 m wide';
    if (/private/i.test(r)) return 'Soi is private — needs ≥ 10 m public road';
    const wMatch = r.match(/W\s*([\d.]+)\s*m/i);
    if (wMatch && Number(wMatch[1]) < 10) return `Road ${wMatch[1]} m wide — needs ≥ 10 m public`;
    return 'Needs ≥ 12 m frontage on ≥ 10 m public road';
  }
  if (/No public road to orient/i.test(r)) return 'No public road detected on plot';
  if (/already reached in the podium/i.test(r)) return 'Allowed area already fits in low-rise';
  if (/leave no room for a tower/i.test(r)) return 'Plot too narrow after 6 m high-rise setbacks';
  if (/Parking demand fills every floor/i.test(r)) return 'Plot too small after required parking';
  if (/No floor fits/i.test(r)) return 'Plot too narrow after required setbacks';
  return r ? (r.length > 52 ? `${r.slice(0, 50).trimEnd()}…` : r) : 'Not allowed by Bangkok rules here';
}

/** Helpful next step for a non-technical builder when a design is blocked by road / frontage detection. */
export function builderActionTip(d: Design): { text: string; roadFix: boolean } | null {
  const r = d.reason ?? '';
  if (/public road|frontage|road access|orient the tower/i.test(r)) {
    return {
      text: 'If this road is actually public or ≥ 10 m wide, click the orange road badge on the map to update it.',
      roadFix: true,
    };
  }
  if (/already reached in the podium/i.test(r)) {
    return { text: 'The mid-rise option already uses all the floor area Bangkok allows here — no tower is needed.', roadFix: false };
  }
  if (/6 m insets|setbacks/i.test(r)) {
    return { text: 'High-rise buildings must sit 6 m inside every boundary; try the mid-rise option or a wider plot.', roadFix: false };
  }
  return null;
}

/**
 * Status chip for a design: the building regime it fits (`Mid-rise (B)` / `High-rise (C)`), or that it fails.
 * A feasible custom AI concept keeps the regime text in the amber/violet `ai` tone so it stands out from the standard three.
 */
export function designBadge(d: Design): { text: string; tone: 'B' | 'C' | 'bad' | 'ai'; title: string } {
  const r = d.regime === 'C' ? 'C' : 'B';
  if (d.feasible && d.id === 'custom')
    return { text: REGIMES[r].short, tone: 'ai', title: `Your custom design · fits the ${regimeTooltip(r)}` };
  if (d.feasible) return { text: REGIMES[r].short, tone: r, title: `Fits the ${regimeTooltip(r)}` };
  return {
    text: d.totals ? 'Check fail' : 'Not allowed',
    tone: 'bad',
    title: d.totals ? `Fails a ${REGIMES[r].short} check: ${d.reason ?? ''}` : (d.reason ?? shortBlockedReason(d)),
  };
}

/** One compact KPI line for the dock: `13,200 m² · 24 floors · 248 units` (or `142 suites`), or the exact reason when blocked. */
export function designKpiLine(d: Design, type: BuildingType): string {
  const t = d.totals;
  if (!t) return shortBlockedReason(d);
  const parts = [`${fmt(t.gfa)} m²`, `${t.floors} fl`];
  if (countsUnits(d, type, t)) parts.push(`${t.units} ${unitWord(d, type)}`);
  else parts.push(`${fmt(t.net)} m² lettable`);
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
  const tip = !d.feasible ? builderActionTip(d) : null;
  return (
    <div className="designs">
      <p className="design-tag">{d.tagline}</p>
      {d.customSpec?.rationale && (
        <p className="design-why">
          <IconSparkles size={14} />
          <span>{d.customSpec.rationale}</span>
        </p>
      )}
      {!t && (
        <div className="callout bad">
          <b>Why this option isn&apos;t allowed here:</b> {d.reason}
          {tip && <div style={{ marginTop: 6 }}>{tip.text}</div>}
        </div>
      )}
      {t && (
        <>
          {!d.feasible && (
            <div className="callout bad">
              <b>Needs attention:</b> {d.reason}
              {tip && <div style={{ marginTop: 6 }}>{tip.text}</div>}
            </div>
          )}
          <div className={`dkpis${shops ? ' k7' : ''}`}>
            <div title="Total enclosed floor area counted toward Bangkok's density cap (FAR)">
              <b>{fmt(t.gfa)}</b>
              <span>floor area m²</span>
            </div>
            <div title="Floor Area Ratio: total building area divided by your land area">
              <b>{fmt(t.far, 2)}</b>
              <span>FAR ratio</span>
            </div>
            <div>
              <b>{t.floors}</b>
              <span>floors</span>
            </div>
            <div title="Height to top roof slab">
              <b>{fmt(t.deck, 1)} m</b>
              <span>height</span>
            </div>
            {countsUnits(d, type, t) ? (
              <div>
                <b>{t.units}</b>
                <span>{unitWord(d, type, true)}</span>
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
