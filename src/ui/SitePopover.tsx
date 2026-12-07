import { forwardRef } from 'react';
import type { ZoneLookup } from '../data/zones';
import type { StationHit } from '../data/sitedata';
import type { PlotGeom } from '../geo/plot';
import { edgeSummary, type EdgeRow } from './EdgePopover';
import { StraddleWarning, ZoneHead } from './ZoneCard';
import { fmt } from './hooks';
import { IconChevron, IconFit, IconPen, IconTrash } from './icons';
import { Button } from '@/components/ui/button';

/** Plots above this (m²) get a "very large plot" note. */
export const LARGE_PLOT = 50_000;

interface Props {
  plot: PlotGeom;
  zone: ZoneLookup | null;
  zonesError: string | null;
  station: StationHit | null;
  stationsLoaded: boolean;
  widening: { name: string; width: number }[];
  rows: EdgeRow[];
  roadsPending: boolean;
  selectedEdge: number | null;
  onEdge(i: number): void;
  onRedraw(): void;
  onClear(): void;
  onFit(): void;
}

/** Standard Thai land measurement (1 rai = 1,600 m², 1 ngan = 400 m², 1 sq.wah = 4 m²). */
function thaiLand(areaM2: number): string {
  const wahTotal = Math.round(areaM2 / 4);
  const rai = Math.floor(wahTotal / 400);
  const ngan = Math.floor((wahTotal % 400) / 100);
  const wah = wahTotal % 100;
  const parts: string[] = [];
  if (rai > 0) parts.push(`${rai} rai`);
  if (ngan > 0 || rai > 0) parts.push(`${ngan} ngan`);
  parts.push(`${wah} sq.wah`);
  return parts.join(' ');
}

/** Compact site summary under the zone pill: area, station, warnings, edge list, plot actions. */
export const SitePopover = forwardRef<HTMLDivElement, Props>(function SitePopover(p, ref) {
  const { plot, zone } = p;
  return (
    <section ref={ref} className="float-card glass site-pop" role="dialog" aria-label="Site and edges">
      {p.zonesError && <p className="error">Could not load zoning data ({p.zonesError}).</p>}
      {!zone && !p.zonesError && <p className="muted small">Loading zoning map…</p>}
      {zone && <ZoneHead zone={zone} />}
      {zone?.supported && zone.info && (
        <div className="mini-kpis">
          <div>
            <b>FAR {zone.info.far}</b>
            <span>max floor area = {zone.info.far}× land</span>
          </div>
          <div>
            <b>OSR {zone.info.osr}%</b>
            <span>min open land per floor area</span>
          </div>
        </div>
      )}
      <div className="mini-kpis">
        <div>
          <b>{fmt(plot.area)} m²</b>
          <span>{thaiLand(plot.area)}</span>
        </div>
        <div>
          <b>{fmt(plot.perimeter)} m</b>
          <span>perimeter · {plot.edges.length} sides</span>
        </div>
      </div>
      <div className="fact">
        <span>Nearest BTS / MRT</span>
        <b>{p.station ? `${p.station.name} · ${fmt(p.station.distance)} m` : p.stationsLoaded ? 'none within 3 km' : '…'}</b>
      </div>
      {zone && <StraddleWarning zone={zone} />}
      {p.widening.length > 0 && (
        <div className="callout warn">
          A planned road-widening line ({p.widening.map((h) => `${h.name}, ${h.width} m`).join('; ')}) touches this plot. Land inside it may
          be taken; set the effective road width on the edge if needed.
        </div>
      )}
      {plot.area > LARGE_PLOT && (
        <div className="callout warn">
          Large land parcel ({fmt(plot.area / 10000, 1)} ha). Shown as a phase-1 cluster on one parcel; land this size usually includes
          internal roads and phased master-planning.
        </div>
      )}

      {zone?.supported && p.rows.length === plot.edges.length && (
        <>
          <div className="section-h row-between">
            <span>Edges & roads</span>
            {p.roadsPending && <span className="pending">detecting roads…</span>}
          </div>
          <div className="edge-list">
            {plot.edges.map((e, i) => {
              const r = p.rows[i];
              return (
                <button key={i} className={`edge-item${p.selectedEdge === i ? ' on' : ''}`} onClick={() => p.onEdge(i)}>
                  <span className={`edge-n ${r.spec.kind}`}>{i + 1}</span>
                  <span className="edge-t">{edgeSummary(r.spec)}</span>
                  <span className="edge-len">{fmt(e.length, 1)} m</span>
                  <IconChevron dir="right" />
                </button>
              );
            })}
          </div>
          <p className="muted small">Roads come from the BMA road register and OSM. Click an edge (here or on the map) to correct it.</p>
        </>
      )}

      <div className="action-row">
        <Button size="sm" onClick={p.onRedraw}>
          <IconPen /> Redraw
        </Button>
        <Button size="sm" onClick={p.onFit}>
          <IconFit /> Fit view
        </Button>
        <Button variant="destructive" size="sm" onClick={p.onClear}>
          <IconTrash /> Clear
        </Button>
      </div>
      <p className="muted small">Drag corners to edit · drag a midpoint to add a corner · right-click a corner to delete it.</p>
    </section>
  );
});
