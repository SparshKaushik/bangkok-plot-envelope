import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import { NumberField } from './NumberField';
import { fmt, useDismiss } from './hooks';
import { IconChevron, IconClose } from './icons';
import { Button } from '@/components/ui/button';
import type { EdgeKind, EdgeSpec } from '../engine/types';
import type { PlotEdge } from '../geo/plot';
import type { LngLat } from '../geo/local';

export interface EdgeRow {
  spec: EdgeSpec;
  widthSource: 'bma' | 'default' | 'user' | null;
  suspect?: boolean;
  auto: boolean; // still the auto-detected value
}

export const SRC_LABEL = { bma: 'BMA road register', default: 'estimated from road type', user: 'edited by you' } as const;
const KIND_LABEL: Record<EdgeKind, string> = { road: 'Road', private: 'Neighbour', water: 'Waterway' };

/** One-line description of an edge, shared by the site popover and street view. */
export function edgeSummary(s: EdgeSpec): string {
  if (s.kind === 'road') return `${s.roadName || 'Road'} · W ${fmt(s.roadWidth ?? 0, 1)} m${s.isPublic ? '' : ' · private'}`;
  if (s.kind === 'water') return `Waterway · ${fmt(s.waterWidth ?? 0, 1)} m`;
  return 'Neighbouring land';
}

interface Props {
  map: MLMap | null;
  /** where on the map the popover points (the edge label) */
  at: LngLat;
  /** a point inside the plot: the popover opens on the far side of the label from it */
  away: LngLat;
  index: number;
  count: number;
  edge: PlotEdge;
  row: EdgeRow;
  sheet: boolean;
  onNavigate(i: number): void;
  onChange(patch: Partial<EdgeSpec>): void;
  onReset(): void;
  onClose(): void;
}

const GAP = 16;
const MARGIN = 12;
/** keep clear of the design dock along the bottom edge when choosing a side */
const BOTTOM_HUD = 170;

/** Floating editor for one plot edge, pinned to its label on the map (a bottom sheet on phones). */
export function EdgePopover(props: Props) {
  const { map, at, away, index, count, edge, row, sheet } = props;
  const s = row.spec;
  const box = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number; cy: number } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);

  // Follow the label while the map moves.
  useEffect(() => {
    if (!map || sheet) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const p = map.project(at);
      setAnchor({ x: p.x, y: p.y, cy: map.project(away).y });
    };
    update();
    const onMove = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    map.on('move', onMove);
    map.on('resize', onMove);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', onMove);
      map.off('resize', onMove);
    };
  }, [map, at, away, sheet]);

  // Open on the side of the label away from the plot (so the massing stays visible), flipping when there
  // is no room; clamp inside the viewport.
  useLayoutEffect(() => {
    if (sheet || !anchor || !box.current || !map) return;
    const { offsetWidth: w, offsetHeight: h } = box.current;
    const { clientWidth: vw, clientHeight: vh } = map.getContainer();
    let below = anchor.y > anchor.cy;
    if (below && anchor.y + GAP + h > vh - BOTTOM_HUD) below = false;
    if (!below && anchor.y - GAP - h < 60) below = true;
    const left = Math.min(vw - w - MARGIN, Math.max(MARGIN, anchor.x - w / 2));
    const top = below ? Math.min(vh - h - MARGIN, anchor.y + GAP) : anchor.y - GAP - h;
    setPos((p) => (p && p.left === left && p.top === top && p.below === below ? p : { left, top, below }));
  });

  useDismiss(true, props.onClose, [box]);

  const style: CSSProperties | undefined = sheet
    ? undefined
    : pos
      ? { left: pos.left, top: pos.top }
      : { left: -9999, top: -9999, visibility: 'hidden' };
  const tail = !sheet && pos && anchor ? Math.min(Math.max(anchor.x - pos.left, 18), (box.current?.offsetWidth ?? 300) - 18) : null;

  return (
    <div
      ref={box}
      className={`edge-pop glass${sheet ? ' sheet' : ''}${pos?.below ? ' below' : ''}`}
      style={style}
      role="dialog"
      aria-label={`Edge ${index + 1} of ${count}`}
    >
      {tail != null && <i className="edge-pop-tail" style={{ left: tail }} />}
      <header className="ep-head">
        <span className={`edge-n ${s.kind}`}>{index + 1}</span>
        <div className="ep-title">
          <b>{KIND_LABEL[s.kind]}</b>
          <span>{fmt(edge.length, 1)} m long</span>
        </div>
        <div className="ep-nav">
          <Button variant="ghost" size="icon-sm" aria-label="Previous edge" onClick={() => props.onNavigate((index - 1 + count) % count)}>
            <IconChevron dir="left" />
          </Button>
          <span className="ep-count">
            {index + 1} / {count}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Next edge" onClick={() => props.onNavigate((index + 1) % count)}>
            <IconChevron dir="right" />
          </Button>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close edge editor" onClick={props.onClose}>
          <IconClose size={14} />
        </Button>
      </header>

      <div className="seg" role="radiogroup" aria-label="Edge type">
        {(['road', 'private', 'water'] as EdgeKind[]).map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={s.kind === k}
            className={s.kind === k ? 'on' : ''}
            onClick={() => props.onChange({ kind: k })}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>

      {s.kind === 'road' && (
        <div className="ep-fields">
          <div className="ep-grid">
            <label className="field">
              <span>Road width (m)</span>
              <NumberField value={s.roadWidth} min={2} max={80} onCommit={(v) => props.onChange({ roadWidth: v })} />
            </label>
            <label className="field">
              <span>Road name</span>
              <input type="text" value={s.roadName ?? ''} onChange={(ev) => props.onChange({ roadName: ev.target.value })} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={!!s.isPublic} onChange={(ev) => props.onChange({ isPublic: ev.target.checked })} />
            <span>Public road (needed for high-rise ≥ 10 m &amp; 2:1 height rule)</span>
          </label>
          {row.widthSource && (
            <div className={`src-badge ${row.widthSource}`}>
              Source: {SRC_LABEL[row.widthSource]}
              {row.suspect ? ' · may be tarmac width only' : ''}
            </div>
          )}
          <p className="muted small">Measure full road reserve (เขตทาง), boundary to boundary including footpaths — not just the tarmac.</p>
        </div>
      )}
      {s.kind === 'water' && (
        <div className="ep-fields">
          <label className="field">
            <span>Waterway width (m)</span>
            <NumberField value={s.waterWidth ?? 5} min={1} max={300} onCommit={(v) => props.onChange({ waterWidth: v })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={!!s.largeWater} onChange={(ev) => props.onChange({ largeWater: ev.target.checked })} />
            <span>Lake, large pond or sea (12 m setback)</span>
          </label>
        </div>
      )}
      {s.kind === 'private' && <p className="muted small ep-fields">Side and rear setbacks to neighbouring land apply on this edge.</p>}

      <footer className="ep-foot">
        <span className="muted small">{row.auto ? 'Auto-detected' : 'Edited by you'}</span>
        {!row.auto && (
          <Button variant="ghost" size="sm" onClick={props.onReset}>
            Reset to detected
          </Button>
        )}
      </footer>
    </div>
  );
}
