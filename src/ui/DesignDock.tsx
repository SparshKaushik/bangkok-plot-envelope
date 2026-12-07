import { useEffect, useRef, useState } from 'react';
import type { Design } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import { EXAMPLE_SITES } from '../data/zones';
import { designBadge, designKpiLine, builderActionTip } from './DesignsCard';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { IconChevron, IconExternal, IconFit, IconPen, IconPin, IconSparkles, IconTrash } from './icons';
import { menuItem } from './StreetMenu';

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

/**
 * Bottom-center dock: the concept designs at a glance (the standard three, plus the ✨ custom concept last when one is
 * active) + the breakdown and plot menus. The selected card is scrolled into view when the row overflows.
 */
export function DesignDock({ designs, type, selected, onSelect, onBreakdown, onEditRoad, plotActions }: Props) {
  const active = designs[Math.min(selected, designs.length - 1)] ?? null;
  const blocked = active && !active.totals ? active : null;
  const tip = blocked ? builderActionTip(blocked) : null;
  const hasCustom = designs.some((d) => d.id === 'custom');
  // When the cards overflow (four on a laptop, any on a phone) the row scrolls sideways: keep the selected card in view
  // (on select and on resize), fade the clipped edges, and let a mouse wheel scroll it.
  const cardsRef = useRef<HTMLDivElement>(null);
  const selRef = useRef(selected);
  selRef.current = selected;
  const [fade, setFade] = useState('');
  useEffect(() => {
    const row = cardsRef.current;
    if (!row) return;
    const onScroll = () => setFade(edgeFade(row));
    const ro = new ResizeObserver(() => {
      revealCard(row, selRef.current, false);
      setFade(edgeFade(row));
    });
    ro.observe(row);
    row.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      row.removeEventListener('scroll', onScroll);
    };
  }, []);
  useEffect(() => {
    const row = cardsRef.current;
    if (!row) return;
    revealCard(row, selected, true);
    setFade(edgeFade(row));
  }, [selected, designs]);
  return (
    <div className={`dock glass${hasCustom ? ' with-custom' : ''}`} role="region" aria-label="Concept designs">
      {blocked && (
        <div className="dock-why glass" role="status">
          <div className="dock-why-body">
            <b>Why {blocked.name.toLowerCase()} isn&apos;t allowed here:</b> {blocked.reason}
            {tip && <span className="dock-why-tip"> {tip.text}</span>}
          </div>
          {tip?.roadFix && onEditRoad && (
            <Button size="sm" className="flex-none" onClick={onEditRoad}>
              Check road width
            </Button>
          )}
        </div>
      )}
      <div
        className={`dock-cards${fade}`}
        role="radiogroup"
        aria-label="Select a concept design"
        ref={cardsRef}
        onWheel={(e) => {
          const row = e.currentTarget;
          if (row.scrollWidth > row.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) row.scrollLeft += e.deltaY;
        }}
      >
        {designs.map((d, i) => {
          const b = designBadge(d);
          const custom = d.id === 'custom';
          return (
            <button
              key={d.id}
              role="radio"
              aria-checked={i === selected}
              className={`dcard${custom ? ' custom' : ''}${i === selected ? ' on' : ''}${!d.totals ? ' blocked' : ''}`}
              onClick={() => onSelect(i)}
              onDoubleClick={onBreakdown}
              title={
                d.totals ? `${custom ? `Your custom design: ${d.name} · ` : ''}${d.tagline}` : `${d.name} not allowed: ${d.reason ?? ''}`
              }
            >
              <span className="dcard-top">
                <span className="dcard-name">
                  {custom && <IconSparkles size={13} />}
                  <span className="dcard-name-text">{d.name}</span>
                </span>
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
        <Button variant="default" className="w-full" onClick={onBreakdown} title="Full floor-by-floor areas, parking and legal checklist">
          Breakdown <IconExternal />
        </Button>
        <PlotMenu actions={plotActions} up className="w-full" />
      </div>
    </div>
  );
}

/** Scroll only the card row so card `i` is fully visible (scrollIntoView would also scroll the overflow-hidden app shell). */
function revealCard(row: HTMLElement, i: number, smooth: boolean) {
  const card = row.children[i];
  if (!card) return;
  const r = row.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  const dx = c.left < r.left ? c.left - r.left - 6 : c.right > r.right ? c.right - r.right + 6 : 0;
  if (Math.abs(dx) < 1) return;
  const motion = smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  row.scrollBy({ left: dx, behavior: motion ? 'smooth' : 'auto' });
}

/** ` fade-l` / ` fade-r` classes for the edges of the row that hide more cards. */
function edgeFade(row: HTMLElement): string {
  const l = row.scrollLeft > 2;
  const r = row.scrollLeft + row.clientWidth < row.scrollWidth - 2;
  return `${l ? ' fade-l' : ''}${r ? ' fade-r' : ''}`;
}

/** `Plot ▾` popover menu: redraw, examples, fit, clear. */
export function PlotMenu({ actions, up, className }: { actions: PlotActions; up?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [ex, setEx] = useState(false);
  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) setEx(false);
  };
  const run = (f: () => void) => () => {
    onOpenChange(false);
    f();
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button className={className}>
          Plot <IconChevron dir={up ? 'up' : 'down'} />
        </Button>
      </PopoverTrigger>
      <PopoverContent side={up ? 'top' : 'bottom'} align="end" sideOffset={8} className="flex w-[210px] flex-col p-[5px]" aria-label="Plot">
        {!ex ? (
          <>
            <Button variant="ghost" className={menuItem} onClick={run(actions.redraw)}>
              <IconPen /> Redraw plot
            </Button>
            <Button variant="ghost" className={menuItem} onClick={() => setEx(true)}>
              <IconPin /> Examples <span className="ml-auto text-faint">›</span>
            </Button>
            <Button variant="ghost" className={menuItem} onClick={run(actions.fit)}>
              <IconFit /> Fit view
            </Button>
            <Separator className="mx-0.5 my-1 data-[orientation=horizontal]:w-auto" />
            <Button variant="ghost" className={cn(menuItem, 'text-destructive [&_svg]:text-destructive')} onClick={run(actions.clear)}>
              <IconTrash /> Clear plot
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" className={cn(menuItem, 'font-semibold text-muted-foreground')} onClick={() => setEx(false)}>
              ‹ Examples
            </Button>
            {EXAMPLE_SITES.map((s) => (
              <Button key={s.id} variant="ghost" className={menuItem} onClick={run(() => actions.example(s.id))} title={s.label}>
                {s.short}
              </Button>
            ))}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
