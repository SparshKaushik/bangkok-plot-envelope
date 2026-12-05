import { useState } from 'react';
import type { Design } from '../engine/designs';
import type { BuildingType } from '../engine/types';

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const MAIN_LABEL: Record<BuildingType, string> = { condo: 'Residential', hotel: 'Hotel', office: 'Office' };
const NET_LABEL: Record<BuildingType, string> = { condo: 'Saleable area (NSA)', hotel: 'Room area (net)', office: 'Lettable area (NLA)' };
const UNIT_LABEL: Record<BuildingType, string> = { condo: 'units', hotel: 'keys', office: '' };
const STATUS = { pass: '✓', fail: '✕', warn: '!', info: 'i' } as const;

export function DesignsCard({
  designs,
  type,
  selected,
  onSelect,
}: {
  designs: Design[];
  type: BuildingType;
  selected: number;
  onSelect(i: number): void;
}) {
  const [showFloors, setShowFloors] = useState(false);
  const d = designs[selected] ?? designs[0];
  if (!d) return null;
  const t = d.totals;
  return (
    <div className="designs">
      <div className="design-tabs">
        {designs.map((x, i) => (
          <button key={x.id} className={`${i === selected ? 'on' : ''} ${x.feasible ? 'ok' : 'bad'}`} onClick={() => onSelect(i)}>
            <span className="dt-name">{x.name}</span>
            <span className={`dt-badge ${x.feasible ? 'ok' : 'bad'}`}>{x.feasible ? `fits ${x.regime}` : x.totals ? 'fails' : 'n/a'}</span>
            {x.totals && <span className="dt-gfa">{fmt(x.totals.gfa)} m²</span>}
          </button>
        ))}
      </div>
      <p className="design-tag">{d.tagline}</p>
      {!t && <div className="design-fail">{d.reason}</div>}
      {t && (
        <>
          {!d.feasible && <div className="design-fail">Fails: {d.reason}</div>}
          <div className="dkpis">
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
          </div>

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

          <button className="link" onClick={() => setShowFloors((v) => !v)}>
            {showFloors ? 'Hide' : 'Show'} floor schedule ({d.floors.length})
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
                      {[f.mainArea > 1 && MAIN_LABEL[type].toLowerCase(), f.parkingArea > 1 && 'parking', f.lobbyArea > 1 && 'lobby']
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

          <div className="checks">
            {d.checks.map((c) => (
              <div key={c.id} className={`check-row ${c.status}`}>
                <span className={`ck ${c.status}`}>{STATUS[c.status]}</span>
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
            <ul className="notes">
              {d.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
