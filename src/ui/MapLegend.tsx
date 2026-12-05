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

/** Floating key for everything drawn in 3D. */
export function MapLegend({ hasPlot, envelopes, show, massing, type }: Props) {
  return (
    <div className="map-legend" aria-label="Map legend">
      <div className="ml-group">
        <span className="ml-item">
          <i className="ml-sw" style={{ background: '#c9c4bb' }} /> Height mapped
        </span>
        <span className="ml-item" title="No height or floor count in the source data: height is a default for the building's class">
          <i className="ml-sw est" /> Height estimated
        </span>
      </div>
      {hasPlot && envelopes && ((show.B && envelopes.B.available) || (show.C && envelopes.C.available)) && (
        <div className="ml-group">
          {show.B && envelopes.B.available && (
            <span className="ml-item">
              <i className="ml-sw" style={{ background: 'rgba(18,184,134,.45)', borderColor: '#0b7a5a' }} /> Mid-rise envelope
            </span>
          )}
          {show.C && envelopes.C.available && (
            <span className="ml-item">
              <i className="ml-sw" style={{ background: 'rgba(112,72,232,.35)', borderColor: '#5235b8' }} /> High-rise envelope
            </span>
          )}
        </div>
      )}
      {hasPlot && massing && (
        <div className="ml-group">
          <span className="ml-item">
            <i className="ml-sw" style={{ background: MAIN_COLOR[type] }} /> {MAIN_LABEL[type]}
          </span>
          <span className="ml-item">
            <i className="ml-sw" style={{ background: '#b9bec5' }} /> Parking
          </span>
          <span className="ml-item">
            <i className="ml-sw" style={{ background: '#8d8577' }} /> Ground floor
          </span>
        </div>
      )}
    </div>
  );
}
