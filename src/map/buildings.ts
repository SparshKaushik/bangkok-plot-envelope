// Overture buildings (PMTiles, z14) as native fill-extrusions.
// Height chain (spec §4 / research 03 §1.4): mapped height -> floors x 3.3 m -> class default.
// Buildings with no mapped height or floors are drawn paler and flagged "estimated" in the legend.
import type { ExpressionSpecification, Map as MLMap } from 'maplibre-gl';

export const OVERTURE_RELEASE = '2026-11-18.0';
export const OVERTURE_URL = `https://tiles.overturemaps.org/${OVERTURE_RELEASE}/buildings.pmtiles`;

export const FLOOR_HEIGHT = 3.3;

const hasMeasured: ExpressionSpecification = ['any', ['has', 'height'], ['has', 'num_floors']];

/** Class / subtype defaults for buildings with no height data (Bangkok-tuned, see build log). */
const estimatedHeight: ExpressionSpecification = [
  'match',
  ['coalesce', ['get', 'class'], ''],
  ['house', 'detached', 'semidetached_house', 'bungalow', 'hut', 'shed', 'garage', 'garages', 'roof', 'carport'], 7,
  ['terrace', 'shophouse'], 13,
  ['apartments', 'residential', 'dormitory'], 26,
  ['commercial', 'office', 'retail', 'hotel'], 20,
  ['industrial', 'warehouse', 'factory'], 10,
  ['school', 'university', 'college', 'hospital', 'civic', 'government', 'public'], 16,
  ['temple', 'religious', 'monastery', 'church', 'mosque'], 12,
  [
    'match',
    ['coalesce', ['get', 'subtype'], ''],
    'residential', 10,
    'commercial', 16,
    'industrial', 10,
    'education', 14,
    'medical', 18,
    8,
  ],
];

export const buildingHeight: ExpressionSpecification = [
  'case',
  ['has', 'height'], ['to-number', ['get', 'height']],
  ['has', 'num_floors'], ['*', ['to-number', ['get', 'num_floors']], FLOOR_HEIGHT],
  estimatedHeight,
];

const buildingBase: ExpressionSpecification = [
  'case',
  ['has', 'min_height'], ['to-number', ['get', 'min_height']],
  ['has', 'min_floor'], ['*', ['to-number', ['get', 'min_floor']], FLOOR_HEIGHT],
  0,
];

export function addOvertureBuildings(map: MLMap, beforeId?: string) {
  map.addSource('overture-buildings', {
    type: 'vector',
    url: `pmtiles://${OVERTURE_URL}`,
    attribution: '<a href="https://overturemaps.org" target="_blank">© Overture Maps Foundation</a>',
  });
  const common = {
    source: 'overture-buildings',
    'source-layer': 'building',
    minzoom: 14,
  } as const;
  map.addLayer(
    {
      id: 'bldg-measured',
      type: 'fill-extrusion',
      ...common,
      filter: hasMeasured,
      paint: {
        'fill-extrusion-color': '#c9c4bb',
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': 0.92,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: 'bldg-estimated',
      type: 'fill-extrusion',
      ...common,
      filter: ['!', hasMeasured],
      paint: {
        'fill-extrusion-color': '#e3e0da',
        'fill-extrusion-height': buildingHeight,
        'fill-extrusion-base': buildingBase,
        'fill-extrusion-opacity': 0.75,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    beforeId,
  );
}
