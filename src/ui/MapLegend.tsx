import type { Envelope } from '../engine/envelope';
import type { BuildingType } from '../engine/types';

const MAIN_LABEL: Record<BuildingType, string> = { condo: 'Residential', hotel: 'Hotel rooms', office: 'Office' };
const MAIN_COLOR: Record<BuildingType, string> = { condo: '#fdf6ec', hotel: '#ffe3c2', office: '#d8e9fb' };

interface Props {
  hasPlot: boolean;
  envelopes: { B: Envelope; C: Envelope } | null;
  show: { B: boolean; C: boolean };
  massing: boolean;
  type: BuildingType;
}

/** Key for everything drawn in 3D (shown in a popover from the layers pill). */
export function MapLegend({ hasPlot, envelopes, show, massing, type }: Props) {
  return (
    <div className="legend" aria-label="Map legend">
      <div className="legend-h">Context buildings</div>
      <div className="legend-item">
        <i className="ml-sw" style={{ background: '#252d3f', borderColor: '#475569' }} /> Height mapped <small>OSM / Overture</small>
      </div>
      <div className="legend-item" title="No height or floor count in the source data: height is a default for the building's class">
        <i className="ml-sw est" style={{ background: '#1a1f2c', borderColor: '#475569' }} /> Height estimated <small>class default</small>
      </div>
      <div className="legend-h">Allowed envelopes</div>
      <div className={`legend-item${show.B && envelopes?.B.available ? '' : ' off'}`}>
        <i className="ml-sw" style={{ background: 'rgba(16,185,129,.45)', borderColor: '#34d399' }} /> B · Mid-rise envelope
      </div>
      <div className={`legend-item${show.C && envelopes?.C.available ? '' : ' off'}`}>
        <i className="ml-sw" style={{ background: 'rgba(139,92,246,.4)', borderColor: '#a78bfa' }} /> C · High-rise envelope
      </div>
      <div className="legend-item">
        <i className="ml-sw line" style={{ background: '#38bdf8' }} /> Plot boundary
      </div>
      <div className="legend-h">Concept massing & site</div>
      <div className={`legend-item${hasPlot && massing ? '' : ' off'}`}>
        <i className="ml-sw" style={{ background: MAIN_COLOR[type] }} /> {MAIN_LABEL[type]}
      </div>
      <div className={`legend-item${hasPlot && massing ? '' : ' off'}`}>
        <i className="ml-sw" style={{ background: '#1d3a2b', borderColor: '#2f6a45' }} /> Planted OSR
        <i className="ml-sw" style={{ background: '#2b313c', borderColor: '#64748b', marginLeft: 10 }} /> 6 m fire road
      </div>
      <div className="legend-h">Plot edges</div>
      <div className="legend-item">
        <i className="ml-sw line" style={{ background: '#fb923c' }} /> Road
        <i className="ml-sw line" style={{ background: '#94a3b8', marginLeft: 10 }} /> Neighbour
        <i className="ml-sw line" style={{ background: '#38bdf8', marginLeft: 10 }} /> Water
      </div>
      <p className="legend-foot">
        Hover a building for its height source. Basemap © OpenFreeMap / OpenStreetMap; buildings © Overture Maps.
      </p>
    </div>
  );
}
