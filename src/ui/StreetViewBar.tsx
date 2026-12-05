import type { PlotGeom } from '../geo/plot';
import type { EdgeRow } from './EdgePopover';
import { googleStreetViewUrl, streetShot } from './camera';
import { IconClose, IconExternal, IconStreet } from './icons';
import { fmt } from './hooks';

/** Minimal HUD while in street view: pick the road edge to look from, open Google Street View, exit. */
export function StreetViewBar(props: {
  plot: PlotGeom;
  rows: EdgeRow[];
  edges: number[];
  edge: number;
  onEdge(i: number): void;
  onExit(): void;
}) {
  const { plot, rows, edges, edge } = props;
  const shot = streetShot(plot, edge);
  const label = (i: number) => {
    const s = rows[i]?.spec;
    if (s?.kind === 'road') return `${i + 1} · ${s.roadName || 'Road'} ${fmt(s.roadWidth ?? 0, 0)} m`;
    return `Edge ${i + 1}`;
  };
  return (
    <div className="sv-bar glass" role="toolbar" aria-label="Street view">
      <span className="sv-title">
        <IconStreet /> Street view
      </span>
      <div className="sv-angles" role="radiogroup" aria-label="View from edge">
        {edges.map((i) => (
          <button
            key={i}
            role="radio"
            aria-checked={i === edge}
            className={`chip${i === edge ? ' on' : ''}`}
            onClick={() => props.onEdge(i)}
          >
            {label(i)}
          </button>
        ))}
      </div>
      <a className="btn" href={googleStreetViewUrl(shot.eye, shot.heading)} target="_blank" rel="noopener noreferrer">
        Google Street View <IconExternal />
      </a>
      <button className="btn primary" onClick={props.onExit} title="Exit street view (Esc)">
        <IconClose size={14} /> Exit
      </button>
    </div>
  );
}
