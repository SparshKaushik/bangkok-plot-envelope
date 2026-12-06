import { useRef, useState } from 'react';
import type { Design } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import { EXAMPLE_SITES } from '../data/zones';
import { designBadge, designKpiLine, builderActionTip } from './DesignsCard';
import { useDismiss } from './hooks';
import { IconChevron, IconExternal, IconFit, IconPen, IconPin, IconTrash } from './icons';

interface Props {
  designs: Design[];
  type: BuildingType;
  selected: number;
  onSelect(i: number): void;
  onBreakdown(): void;
  onEditRoad?(): void;
  plotActions: PlotActions;
}

export interface PlotActions {
  redraw(): void;
  fit(): void;
  clear(): void;
  example(id: string): void;
}

/** Bottom-center dock: the three concept designs at a glance + the breakdown and plot menus. */
export function DesignDock({ designs, type, selected, onSelect, onBreakdown, onEditRoad, plotActions }: Props) {
  const active = designs[Math.min(selected, designs.length - 1)] ?? null;
  const blocked = active && !active.totals ? active : null;
  const tip = blocked ? builderActionTip(blocked) : null;
  return (
    <div className="dock glass" role="region" aria-label="Concept designs">
      {blocked && (
        <div className="dock-why glass" role="status">
          <div className="dock-why-body">
            <b>Why {blocked.name.toLowerCase()} isn&apos;t allowed here:</b> {blocked.reason}
            {tip && <span className="dock-why-tip"> {tip.text}</span>}
          </div>
          {tip?.roadFix && onEditRoad && (
            <button className="btn sm" onClick={onEditRoad}>
              Check road width
            </button>
          )}
        </div>
      )}
      <div className="dock-cards" role="radiogroup" aria-label="Select a concept design">
        {designs.map((d, i) => {
          const b = designBadge(d);
          return (
            <button
              key={d.id}
              role="radio"
              aria-checked={i === selected}
              className={`dcard${i === selected ? ' on' : ''}${!d.totals ? ' blocked' : ''}`}
              onClick={() => onSelect(i)}
              onDoubleClick={onBreakdown}
              title={d.totals ? d.tagline : `${d.name} not allowed: ${d.reason ?? ''}`}
            >
              <span className="dcard-top">
                <span className="dcard-name">{d.name}</span>
                <span className={`pill-badge ${b.tone}`} title={b.title}>
                  {b.text}
                </span>
              </span>
              <span className={`dcard-kpi${!d.totals ? ' why' : ''}`}>{designKpiLine(d, type)}</span>
            </button>
          );
        })}
      </div>
      <div className="dock-actions">
        <button className="btn primary" onClick={onBreakdown} title="Full floor-by-floor areas, parking and legal checklist">
          Breakdown <IconExternal />
        </button>
        <PlotMenu actions={plotActions} up />
      </div>
    </div>
  );
}

/** `Plot ▾` dropdown: redraw, examples, fit, clear. */
export function PlotMenu({ actions, up }: { actions: PlotActions; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const [ex, setEx] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setEx(false);
  };
  useDismiss(open, close, [wrap]);
  const run = (f: () => void) => () => {
    close();
    f();
  };
  return (
    <div className="menu-wrap" ref={wrap} onKeyDown={(e) => e.key === 'Escape' && open && (e.stopPropagation(), close())}>
      <button className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        Plot <IconChevron dir={up ? 'up' : 'down'} />
      </button>
      {open && (
        <div className={`menu glass${up ? ' up' : ''}`} role="menu">
          {!ex ? (
            <>
              <button role="menuitem" onClick={run(actions.redraw)}>
                <IconPen /> Redraw plot
              </button>
              <button role="menuitem" onClick={() => setEx(true)}>
                <IconPin /> Examples <span className="menu-more">›</span>
              </button>
              <button role="menuitem" onClick={run(actions.fit)}>
                <IconFit /> Fit view
              </button>
              <hr />
              <button role="menuitem" className="danger" onClick={run(actions.clear)}>
                <IconTrash /> Clear plot
              </button>
            </>
          ) : (
            <>
              <button role="menuitem" className="menu-back" onClick={() => setEx(false)}>
                ‹ Examples
              </button>
              {EXAMPLE_SITES.map((s) => (
                <button key={s.id} role="menuitem" onClick={run(() => actions.example(s.id))} title={s.label}>
                  {s.short}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
