import type { Envelope } from '../engine/envelope';
import type { BuildingType } from '../engine/types';

const MAIN_LABEL: Record<BuildingType, string> = {
  condo: 'Residential',
  mixed: 'Residential',
  dorm: 'Serviced apt / dorm rooms',
  hotel: 'Hotel rooms',
  office: 'Office',
};
const MAIN_COLOR: Record<BuildingType, string> = { condo: '#fdf6ec', mixed: '#fdf6ec', dorm: '#e4e6d0', hotel: '#ffe3c2', office: '#d8e9fb' };
/** Lit shopfront glazing under the coloured sign transoms (condo over shops). */
const SHOP_COLOR = '#f2b766';

/** Swatches per theme: the light set mirrors the light basemap's paler context buildings and site surfaces. */
const SW = {
  dark: {
    mapped: { background: '#252d3f', borderColor: '#475569' },
    est: { background: '#1a1f2c', borderColor: '#475569' },
    envB: { background: 'rgba(16,185,129,.45)', borderColor: '#34d399' },
    envC: { background: 'rgba(139,92,246,.4)', borderColor: '#a78bfa' },
    osr: { background: '#1d3a2b', borderColor: '#2f6a45' },
    fire: { background: '#2b313c', borderColor: '#64748b' },
    plot: '#38bdf8',
    road: '#fb923c',
    neighbour: '#94a3b8',
    water: '#38bdf8',
  },
  light: {
    mapped: { background: '#c9c4bb', borderColor: '#94a3b8' },
    est: { background: '#e3e0da', borderColor: '#94a3b8' },
    envB: { background: 'rgba(16,185,129,.28)', borderColor: '#059669' },
    envC: { background: 'rgba(139,92,246,.24)', borderColor: '#7c3aed' },
    osr: { background: '#cfe9d7', borderColor: '#4d9a66' },
    fire: { background: '#dfe3e9', borderColor: '#94a3b8' },
    plot: '#0284c7',
    road: '#ea580c',
    neighbour: '#64748b',
    water: '#0284c7',
  },
  // Over aerial photos: crisp light architectural stone massing so surrounding heights read clearly.
  satellite: {
    mapped: { background: '#d6d3cc', borderColor: '#f1f5f9' },
    est: { background: '#c3c8d0', borderColor: 'rgba(241,245,249,.75)' },
    envB: { background: 'rgba(16,185,129,.5)', borderColor: '#34d399' },
    envC: { background: 'rgba(139,92,246,.45)', borderColor: '#a78bfa' },
    osr: { background: '#1d3a2b', borderColor: '#2f6a45' },
    fire: { background: '#2b313c', borderColor: '#64748b' },
    plot: '#38bdf8',
    road: '#fb923c',
    neighbour: '#e2e8f0',
    water: '#38bdf8',
  },
} as const;

export type LegendTheme = keyof typeof SW;

interface Props {
  theme?: LegendTheme;
  hasPlot: boolean;
  envelopes: { B: Envelope; C: Envelope } | null;
  show: { B: boolean; C: boolean };
  massing: boolean;
  type: BuildingType;
}

/** Key for everything drawn in 3D (shown in a popover from the layers pill). */
export function MapLegend({ theme = 'dark', hasPlot, envelopes, show, massing, type }: Props) {
  const sw = SW[theme];
  return (
    <div className="legend" aria-label="Map legend">
      <div className="legend-h">Context buildings</div>
      <div className="legend-item">
        <i className="ml-sw" style={sw.mapped} /> Height mapped <small>OSM / Overture</small>
      </div>
      <div className="legend-item" title="No height or floor count in the source data: height is a default for the building's class">
        <i className="ml-sw est" style={sw.est} /> Height estimated <small>class default</small>
      </div>
      <div className="legend-h">Allowed envelopes</div>
      <div className={`legend-item${show.B && envelopes?.B.available ? '' : ' off'}`}>
        <i className="ml-sw" style={sw.envB} /> Mid-rise (B) envelope
      </div>
      <div className={`legend-item${show.C && envelopes?.C.available ? '' : ' off'}`}>
        <i className="ml-sw" style={sw.envC} /> High-rise (C) envelope
      </div>
      <div className="legend-item">
        <i className="ml-sw line" style={{ background: sw.plot }} /> Plot boundary
      </div>
      <div className="legend-h">Concept massing & site</div>
      <div className={`legend-item${hasPlot && massing ? '' : ' off'}`}>
        <i className="ml-sw" style={{ background: MAIN_COLOR[type] }} /> {MAIN_LABEL[type]}
        {type === 'mixed' && (
          <>
            <i className="ml-sw" style={{ background: SHOP_COLOR, marginLeft: 10 }} /> Street-front shops
          </>
        )}
      </div>
      <div className={`legend-item${hasPlot && massing ? '' : ' off'}`}>
        <i className="ml-sw" style={sw.osr} /> Planted OSR
        <i className="ml-sw" style={{ ...sw.fire, marginLeft: 10 }} /> 6 m fire road
      </div>
      <div className="legend-h">Plot edges</div>
      <div className="legend-item">
        <i className="ml-sw line" style={{ background: sw.road }} /> Road
        <i className="ml-sw line" style={{ background: sw.neighbour, marginLeft: 10 }} /> Neighbour
        <i className="ml-sw line" style={{ background: sw.water, marginLeft: 10 }} /> Water
      </div>
      <div className="legend-h">Camera</div>
      <ul className="legend-keys">
        <li className="mouse-only">
          <kbd>Drag</kbd> pan
        </li>
        <li className="mouse-only">
          <kbd>Option/Alt</kbd>+drag or <kbd>Right-drag</kbd> rotate &amp; tilt
        </li>
        <li className="mouse-only">
          <kbd>Q</kbd>/<kbd>E</kbd> turn 30°
        </li>
        <li className="touch-only">1 finger: pan · 2-finger drag: tilt</li>
        <li className="touch-only">Pinch: zoom · twist: rotate</li>
      </ul>
      <p className="legend-foot">
        Hover a building for its height source.{' '}
        {theme === 'satellite'
          ? 'Imagery © Esri / Maxar; labels © OpenStreetMap; buildings © Overture Maps.'
          : 'Basemap © OpenFreeMap / OpenStreetMap; buildings © Overture Maps.'}
      </p>
    </div>
  );
}
