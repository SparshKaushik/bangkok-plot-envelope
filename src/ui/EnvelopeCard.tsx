import type { SiteAnalysis } from '../engine/analysis';
import type { Envelope } from '../engine/envelope';

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

export function EnvelopeCard(props: {
  envelopes: { B: Envelope; C: Envelope };
  analysis: SiteAnalysis;
  show: { B: boolean; C: boolean };
  onShow(s: { B: boolean; C: boolean }): void;
}) {
  const { envelopes, analysis, show } = props;
  const item = (k: 'B' | 'C', title: string, sub: string) => {
    const e = envelopes[k];
    return (
      <div className={`env ${k} ${e.available ? '' : 'na'}`}>
        <label className="env-head">
          <input
            type="checkbox"
            checked={show[k] && e.available}
            disabled={!e.available}
            onChange={(ev) => props.onShow({ ...show, [k]: ev.target.checked })}
          />
          <span className={`env-sw ${k}`} />
          <span className="env-title">{title}</span>
          <span className="env-sub">{sub}</span>
        </label>
        {e.available ? (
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
        ) : (
          <div className="env-na">{e.reason}</div>
        )}
      </div>
    );
  };
  return (
    <div className="envs">
      {item('B', 'Mid-rise', 'setbacks 1–4 m · roof deck < 23 m · < 10,000 m²')}
      {item('C', 'High-rise', '6 m clear all round · 2 : 1 plane only')}
      <p className="muted small">
        Crossing 23 m or 10,000 m² moves the whole building, basements included, to the 6 m high-rise regime, so there is no single
        envelope. Each concept design names the one it fits.
      </p>
    </div>
  );
}
