import { forwardRef } from 'react';
import type { ZoneLookup } from '../data/zones';
import type { StationHit } from '../data/sitedata';
import type { PlotGeom } from '../geo/plot';
import { edgeSummary, type EdgeRow } from './EdgePopover';
import { StraddleWarning, ZoneHead } from './ZoneCard';
import { fmt } from './hooks';
import { IconChevron, IconFit, IconPen, IconTrash } from './icons';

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
            <span>max floor area ratio</span>
          </div>
          <div>
            <b>OSR {zone.info.osr}%</b>
            <span>min open space / GFA</span>
          </div>
        </div>
      )}
      <div className="mini-kpis">
        <div>
          <b>{fmt(plot.area)} m²</b>
          <span>{fmt(plot.area / 1600, 2)} rai</span>
        </div>
        <div>
          <b>{fmt(plot.perimeter)} m</b>
          <span>perimeter · {plot.edges.length} edges</span>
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
          Very large plot ({fmt(plot.area / 10000, 1)} ha). The tool treats it as one plot with one building; land this size usually
          includes public roads and needs a subdivision or master plan.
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
        <button className="btn sm" onClick={p.onRedraw}>
          <IconPen /> Redraw
        </button>
        <button className="btn sm" onClick={p.onFit}>
          <IconFit /> Fit view
        </button>
        <button className="btn sm danger" onClick={p.onClear}>
          <IconTrash /> Clear
        </button>
      </div>
      <p className="muted small">Drag corners to edit · drag a midpoint to add a corner · right-click a corner to delete it.</p>
    </section>
  );
});
