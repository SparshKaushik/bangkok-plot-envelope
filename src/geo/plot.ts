import { centroidLngLat, interiorPoint, makeFrame, perimeter, signedArea, type LngLat, type LocalFrame, type XY } from './local';

export interface PlotEdge {
  index: number;
  a: XY;
  b: XY;
  length: number;
  /** Compass bearing of a->b, degrees from north, clockwise. */
  bearing: number;
  /** Outward normal (unit), plot ring is CCW. */
  normal: XY;
}

export interface PlotGeom {
  frame: LocalFrame;
  ringLngLat: LngLat[]; // CCW, open
  xy: XY[]; // CCW, open, metres
  area: number;
  perimeter: number;
  edges: PlotEdge[];
  ref: LngLat; // interior reference point
}

export function buildPlot(ring: LngLat[]): PlotGeom {
  const frame = makeFrame(centroidLngLat(ring));
  let ll = ring.slice();
  let xy = ll.map(frame.toXY);
  if (signedArea(xy) < 0) {
    ll = ll.reverse();
    xy = xy.reverse();
  }
  const edges: PlotEdge[] = xy.map((a, i) => {
    const b = xy[(i + 1) % xy.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    const normal: XY = length > 0 ? [dy / length, -dx / length] : [0, 0];
    return { index: i, a, b, length, bearing, normal };
  });
  return {
    frame,
    ringLngLat: ll,
    xy,
    area: signedArea(xy),
    perimeter: perimeter(xy),
    edges,
    ref: frame.toLngLat(interiorPoint(xy)),
  };
}
