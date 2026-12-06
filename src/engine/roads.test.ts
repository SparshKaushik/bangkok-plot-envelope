import { describe, expect, it } from 'bun:test';
import { matchEdge, sanitiseBmaWidth, type RoadLine } from './roads';
import { ringToLineDistance, ringToPointDistance } from './geom';
import type { XY } from '../geo/local';

// Plot edge along y=0 from x=0..40; plot lies at y>0 so the outward normal is (0,-1).
const a: XY = [0, 0];
const b: XY = [40, 0];
const out: XY = [0, -1];
const line = (y: number, extra: Partial<RoadLine> = {}): RoadLine => ({
  id: 'r',
  name: 'Road',
  source: 'bma',
  width: 12,
  coords: [
    [-50, y],
    [100, y],
  ],
  ...extra,
});

describe('frontage detection', () => {
  it('matches a parallel centreline at W/2 outside the edge', () => {
    const m = matchEdge(a, b, out, [line(-6)]);
    expect(m).not.toBeNull();
    expect(m!.width).toBe(12);
    expect(m!.widthSource).toBe('bma');
    expect(m!.isPublic).toBe(true);
  });
  it('detects wide roads (30 m: centreline 15 m away) — the old 3 m tolerance bug', () => {
    expect(matchEdge(a, b, out, [line(-15, { width: 30 })])).not.toBeNull();
  });
  it('rejects roads beyond tolerance, non-parallel roads, and roads on the inner side', () => {
    expect(matchEdge(a, b, out, [line(-30)])).toBeNull();
    expect(
      matchEdge(a, b, out, [
        {
          id: 'x',
          name: '',
          source: 'bma',
          width: 12,
          coords: [
            [20, -40],
            [20, 40],
          ],
        },
      ]),
    ).toBeNull();
    expect(matchEdge(a, b, out, [line(8)])).toBeNull();
  });
  it('OSM-only match uses a class default and is not public for minor roads', () => {
    const m = matchEdge(a, b, out, [line(-4, { source: 'osm', width: undefined, cls: 'minor' })]);
    expect(m!.widthSource).toBe('default');
    expect(m!.width).toBe(8);
    expect(m!.isPublic).toBe(false);
    const p = matchEdge(a, b, out, [line(-12, { source: 'osm', width: undefined, cls: 'primary' })]);
    expect(p!.isPublic).toBe(true);
  });
  it('takes the BMA width when an OSM line is the closer geometric match', () => {
    const m = matchEdge(a, b, out, [
      line(-5, { source: 'osm', width: undefined, cls: 'secondary', name: '' }),
      line(-9, { id: 'bma', width: 18, name: 'BMA Rd' }),
    ]);
    expect(m!.width).toBe(18);
    expect(m!.widthSource).toBe('bma');
    expect(m!.name).toBe('BMA Rd');
  });
  it('sanitises register widths', () => {
    expect(sanitiseBmaWidth(0.05, 3).width).toBeNull();
    expect(sanitiseBmaWidth(240, 10).width).toBeNull();
    expect(sanitiseBmaWidth(5, 7).width).toBeNull();
    expect(sanitiseBmaWidth(13.5, 13.5).width).toBe(13.5);
  });
});

describe('station distance', () => {
  const ring: XY[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  it('point and polygon distances', () => {
    expect(ringToPointDistance(ring, [5, 5])).toBe(0);
    expect(ringToPointDistance(ring, [13, 14])).toBeCloseTo(5);
    expect(
      ringToLineDistance(
        ring,
        [
          [20, 0],
          [20, 10],
          [30, 10],
          [30, 0],
        ],
        true,
      ),
    ).toBeCloseTo(10);
    expect(
      ringToLineDistance(
        ring,
        [
          [5, -5],
          [5, 15],
        ],
        false,
      ),
    ).toBe(0);
  });
});

describe('tile-clipped OSM fragments', () => {
  it('matches an edge whose road is split at a tile seam', () => {
    const frag = (x0: number, x1: number, id: string): RoadLine => ({
      id,
      name: 'Sukhumvit Road',
      source: 'osm',
      cls: 'trunk',
      coords: [
        [x0, -15],
        [x1, -15],
      ],
    });
    // seam at x = 12: neither fragment covers 2 of the 3 samples (10, 20, 30) on its own
    const m = matchEdge(a, b, out, [frag(-50, 12, 'f1'), frag(12, 25, 'f2'), frag(25, 100, 'f3')]);
    expect(m).not.toBeNull();
    expect(m!.name).toBe('Sukhumvit Road');
  });
});
