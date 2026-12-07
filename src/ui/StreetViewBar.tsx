import type { PlotGeom } from '../geo/plot';
import type { EdgeRow } from './EdgePopover';
import { googleStreetViewUrl, streetShot } from './camera';
import { IconClose, IconExternal, IconStreet } from './icons';
import { fmt } from './hooks';
import { Button } from '@/components/ui/button';

const barBtn = 'max-[720px]:flex-1';

/** Minimal HUD while in street view: pick the road edge to look from, open Google Street View, exit. */
export function StreetViewBar(props: {
  plot: PlotGeom;
  rows: EdgeRow[];
  edges: number[];
  edge: number;
  onEdge(i: number): void;
  onGoogleAR?(): void;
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
        <IconStreet /> 3D Street View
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
      {props.onGoogleAR && (
        <Button className={barBtn} onClick={props.onGoogleAR} title="Open Google Street View with 3D AR overlay">
          Google AR
        </Button>
      )}
      <Button asChild className={barBtn}>
        <a href={googleStreetViewUrl(shot.eye, shot.heading)} target="_blank" rel="noopener noreferrer" title="Open in Google Maps">
          Maps <IconExternal />
        </a>
      </Button>
      <Button variant="default" className={barBtn} onClick={props.onExit} title="Exit street view (Esc)">
        <IconClose size={14} /> Exit
      </Button>
    </div>
  );
}
