import type { Envelope } from '../engine/envelope';
import type { BuildingType } from '../engine/types';

const MAIN_LABEL: Record<BuildingType, string> = { condo: 'Residential', hotel: 'Hotel rooms', office: 'Office' };
const MAIN_COLOR: Record<BuildingType, string> = { condo: '#fdf6ec', hotel: '#ffe3c2', office: '#d8e9fb' };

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
  // Over aerial photos: buildings near the camera are 3D models wearing their own roof photo (a little aerial
  // roof under a lit plaster facade); farther ones are sunlit stone / concrete extrusions.
  satellite: {
    draped: {
      background:
        'linear-gradient(180deg, transparent 58%, #ece6dc 58%), ' +
        'linear-gradient(135deg, #8a7d6c 0 28%, #b9b1a3 28% 52%, #6f7b69 52% 70%, #d7d0c3 70%)',
      borderColor: 'rgba(241,245,249,.8)',
    },
    mapped: { background: '#d2cec6', borderColor: 'rgba(241,245,249,.75)' },
    est: { background: '#bcc3ce', borderColor: 'rgba(241,245,249,.6)' },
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
      {theme === 'satellite' && (
        <div
          className="legend-item"
          title="Buildings within ~450 m of the map centre: 3D models wearing their Esri roof photo, with procedural Bangkok facades"
        >
          <i className="ml-sw" style={SW.satellite.draped} /> Satellite-draped 3D <small>roof photo</small>
        </div>
      )}
      <div className="legend-item">
        <i className="ml-sw" style={sw.mapped} /> Height mapped <small>{theme === 'satellite' ? 'farther out' : 'OSM / Overture'}</small>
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
