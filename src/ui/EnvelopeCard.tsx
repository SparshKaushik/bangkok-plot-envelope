import type { SiteAnalysis } from '../engine/analysis';
import type { Envelope } from '../engine/envelope';
import { SUPPORTED_ZONE } from '../data/zones';
import { REGIMES, regimeTooltip, type RegimeId } from './regimes';

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

/** Thailand's three Building Control regimes in plain English. `compact` renders it as a collapsible note. */
export function RegimeExplainer({ compact = false, current }: { compact?: boolean; current?: 'B' | 'C' }) {
  const rows = (['A', 'B', 'C'] as RegimeId[]).map((r) => {
    const g = REGIMES[r];
    return (
      <li key={r} className={`regime-row ${r}${g.modelled ? '' : ' off'}${current === r ? ' cur' : ''}`}>
        <span className={`regime-tag ${r}`}>{r}</span>
        <span className="regime-body">
          <span>
            <b>{g.name}</b> · {g.test}
          </span>
          <small>{g.rules}</small>
        </span>
      </li>
    );
  });
  const list = <ul className="regimes">{rows}</ul>;
  if (!compact)
    return (
      <div className="regime-box">
        <div className="regime-h">Thailand's 3 building regimes</div>
        {list}
      </div>
    );
  return (
    <details className="regime-box compact">
      <summary>What do Mid-rise (B) and High-rise (C) mean?</summary>
      {list}
    </details>
  );
}

export function EnvelopeCard(props: {
  envelopes: { B: Envelope; C: Envelope };
  analysis: SiteAnalysis;
  show: { B: boolean; C: boolean };
  onShow(s: { B: boolean; C: boolean }): void;
}) {
  const { envelopes, analysis, show } = props;
  const item = (k: 'B' | 'C', sub: string, note?: string) => {
    const e = envelopes[k];
    return (
      <div className={`env ${k} ${e.available ? '' : 'na'}`}>
        <label className="env-head" title={regimeTooltip(k)}>
          <input
            type="checkbox"
            checked={show[k] && e.available}
            disabled={!e.available}
            onChange={(ev) => props.onShow({ ...show, [k]: ev.target.checked })}
          />
          <span className={`env-sw ${k}`} />
          <span className="env-title">{REGIMES[k].short}</span>
          <span className="env-sub">{sub}</span>
        </label>
        {e.available ? (
          <>
            <div className="env-kpis">
              <div>
                <b>{fmt(e.footprintArea)} m²</b>
                <span>footprint</span>
              </div>
              <div>
                <b>{fmt(e.maxHeight, 1)} m</b>
                <span>max height</span>
              </div>
              <div>
                <b>{fmt(analysis.gfaCap[k])} m²</b>
                <span>GFA cap</span>
              </div>
            </div>
            {note && <p className="env-note">{note}</p>}
          </>
        ) : (
          <div className="env-na">{e.reason}</div>
        )}
      </div>
    );
  };
  return (
    <div className="envs">
      <RegimeExplainer />
      {item('B', 'setbacks 1–4 m · roof deck < 23 m · < 10,000 m²')}
      {item(
        'C',
        '6 m clear all round · 2 : 1 road-width plane',
        `Zone ${SUPPORTED_ZONE} has no statutory height limit — the 2:1 road-width plane sets the sloped ceiling, while FAR 5 caps total floor area well below it.`,
      )}
      <p className="muted small">
        Crossing 23 m or 10,000 m² moves the whole building, basements included, to the 6 m high-rise regime, so there is no single
        envelope. Each concept design names the one it fits.
      </p>
    </div>
  );
}
