import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  CollisionBanner,
  clearanceText,
  NEARBY_ROWS,
  ON_SITE_ROWS,
  type CardNearby,
  type CardOnSite,
  type CollisionBannerProps,
} from './CollisionBanner';

// No DOM in these tests: to click "Show all" and see the card re-render, `mounted()` keeps the card's useState
// values from one static render to the next, like a mounted component (off by default: plain React).
const hooks = vi.hoisted(() => ({ on: false, slots: [] as unknown[], i: 0 }));
vi.mock('react', async (importOriginal) => {
  const React = await importOriginal<typeof import('react')>();
  const useState = (init: unknown) => {
    if (!hooks.on) return React.useState(init);
    const k = hooks.i++;
    if (!(k in hooks.slots)) hooks.slots[k] = typeof init === 'function' ? (init as () => unknown)() : init;
    const set = (v: unknown) => {
      hooks.slots[k] = typeof v === 'function' ? (v as (prev: unknown) => unknown)(hooks.slots[k]) : v;
    };
    return [hooks.slots[k], set];
  };
  return { ...React, useState };
});

const bldg = (id: string, name?: string, height = 12, overlapArea = 145): CardOnSite => ({ id, name, height, overlapArea });
const near = (id: string, clearanceM: number, encroaches = false, name?: string): CardNearby => ({ id, name, height: 9, clearanceM, encroaches });

const base = (): CollisionBannerProps => ({
  onSite: [],
  nearby: [],
  demolishedIds: new Set(),
  demolishingIds: new Set(),
  hoveredId: null,
  onDemolish: vi.fn(),
  onRestore: vi.fn(),
  onHoverBuilding: vi.fn(),
});
const html = (p: Partial<CollisionBannerProps>) => renderToStaticMarkup(createElement(CollisionBanner, { ...base(), ...p }));

type El = ReactElement<{ children?: ReactNode; className?: string; [k: string]: unknown }>;
/** Render once and return the card's element tree so tests can fire its handlers without a DOM. */
function tree(props: CollisionBannerProps): El {
  let out: El | null = null;
  const Capture = (p: CollisionBannerProps) => (out = CollisionBanner(p) as El);
  renderToStaticMarkup(createElement(Capture, props));
  if (!out) throw new Error('card rendered nothing');
  return out;
}
const kids = (n: ReactNode): El[] => {
  const arr = Array.isArray(n) ? n.flat(Infinity) : [n];
  return arr.filter((c): c is El => isValidElement(c));
};
function walk(el: El, out: El[] = []): El[] {
  out.push(el);
  for (const c of kids(el.props.children)) walk(c, out);
  return out;
}
const text = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number'
    ? String(n)
    : Array.isArray(n)
      ? n.map(text).join('')
      : isValidElement(n)
        ? text((n as El).props.children)
        : '';
const row = (t: El, id: string) => walk(t).find((e) => e.type === 'li' && e.props['data-id'] === id)!;
/** Ids of the rows mounted in the list with this aria-label. */
const rowIds = (t: El, list: string) =>
  kids(walk(t).find((e) => e.type === 'ul' && e.props['aria-label'] === list)?.props.children).map((li) => String(li.props['data-id']));
/** A card that keeps its state across renders (see `hooks`): `render()` returns the current element tree. */
function mounted(props: CollisionBannerProps) {
  hooks.slots = [];
  return () => {
    hooks.on = true;
    hooks.i = 0;
    try {
      return tree(props);
    } finally {
      hooks.on = false;
    }
  };
}
const button = (scope: El, label: string) =>
  walk(scope).find((e) => e.type === 'button' && text(e.props.children).includes(label)) as El & { props: { onClick(): void } };

describe('CollisionBanner', () => {
  it('renders nothing without collisions', () => {
    expect(html({})).toBe('');
  });

  it('lists each standing building on the plot with its own Demolish and a Demolish all action', () => {
    const h = html({ onSite: [bldg('a', 'Shophouse'), bldg('b', undefined, 6.4, 20.4)] });
    expect(h).toContain('2 on plot');
    expect(h).toContain('Shophouse');
    expect(h).toContain('Building #2');
    expect(h).toContain('12 m · 145 m²');
    expect(h).toContain('6.4 m · 20 m²');
    expect(h).toContain('Demolish all (2)');
    expect(h.match(/> Demolish<\/button>/g)).toHaveLength(2);
    expect(h).not.toContain('Restore');
  });

  it('keeps earlier demolitions and flags newly covered buildings after the plot grows', () => {
    // Two buildings demolished, then the plot was dragged outward over three more.
    const onSite = ['a', 'b', 'c', 'd', 'e'].map((id) => bldg(id));
    const p = { onSite, demolishedIds: new Set(['a', 'b']) };
    const h = html(p);
    expect(h).toContain('3 on plot');
    expect(h).toContain('Demolish all (3)');
    expect(h).toContain('Restore all');
    expect(h.match(/> Restore<\/button>/g)).toHaveLength(2);
    expect(h.match(/> Demolish<\/button>/g)).toHaveLength(3);

    const full = { ...base(), ...p };
    const t = tree(full);
    expect(button(row(t, 'a'), 'Restore')).toBeTruthy();
    expect(button(row(t, 'c'), 'Demolish')).toBeTruthy();
    button(t, 'Demolish all').props.onClick();
    expect(full.onDemolish).toHaveBeenCalledWith(['c', 'd', 'e']);
  });

  it('demolish-all targets only the standing buildings', () => {
    const p = { ...base(), onSite: ['a', 'b', 'c'].map((id) => bldg(id)), demolishedIds: new Set(['b']) };
    button(tree(p), 'Demolish all').props.onClick();
    expect(p.onDemolish).toHaveBeenCalledWith(['a', 'c']);
  });

  it('fires per-building demolish and restore, and restore-all without ids', () => {
    const p = { ...base(), onSite: [bldg('a'), bldg('b')], demolishedIds: new Set(['b']) };
    const t = tree(p);
    button(row(t, 'a'), 'Demolish').props.onClick();
    expect(p.onDemolish).toHaveBeenCalledWith(['a']);
    button(row(t, 'b'), 'Restore').props.onClick();
    expect(p.onRestore).toHaveBeenCalledWith(['b']);
    button(t, 'Restore all').props.onClick();
    expect(p.onRestore).toHaveBeenLastCalledWith();
  });

  it('shows a spinner while a building is still being demolished', () => {
    const h = html({ onSite: [bldg('a'), bldg('b')], demolishedIds: new Set(['a']), demolishingIds: new Set(['a']) });
    expect(h).toContain('Demolishing…');
    expect(h).toContain('1 on plot');
    expect(h.match(/> Demolish<\/button>/g)).toHaveLength(1);
  });

  it('reports a clear plot once every on-site building is demolished', () => {
    const h = html({ onSite: [bldg('a'), bldg('b')], demolishedIds: new Set(['a', 'b']) });
    expect(h).toContain('Plot clear');
    expect(h).not.toContain('Demolish all');
    expect(h).toContain('Restore all');
  });

  it('highlights a building on hover and keeps the row highlighted', () => {
    const p = { ...base(), onSite: [bldg('a'), bldg('b')], hoveredId: 'b' };
    const t = tree(p);
    (row(t, 'a').props.onMouseEnter as () => void)();
    expect(p.onHoverBuilding).toHaveBeenLastCalledWith('a');
    (row(t, 'a').props.onMouseLeave as () => void)();
    expect(p.onHoverBuilding).toHaveBeenLastCalledWith(null);
    expect(String(row(t, 'b').props.className)).toContain(' on');
    expect(String(row(t, 'a').props.className)).not.toContain(' on');
  });

  it('lists close neighbours with clearance and hover highlight', () => {
    const p = { ...base(), nearby: [near('n1', 1.43), near('n2', 0, true, 'Temple hall')] };
    const h = html(p);
    expect(h).toContain('2 close');
    expect(h).toContain('2 neighbours within 3 m');
    expect(h).toContain('Neighbour #1');
    expect(h).toContain('1.4 m away');
    expect(h).toContain('Temple hall');
    expect(h).toContain('encroaches');
    expect(h).not.toContain('Demolish');
    (row(tree(p), 'n2').props.onMouseEnter as () => void)();
    expect(p.onHoverBuilding).toHaveBeenLastCalledWith('n2');
  });

  it('mounts only the first 25 of 120 buildings, while the header and Demolish all cover all 120', () => {
    const onSite = Array.from({ length: 120 }, (_, k) => bldg(`b${k}`, undefined, 10, 500 - k));
    const p = { ...base(), onSite };
    const h = html(p);
    expect(h.match(/<li class="cc-row/g)).toHaveLength(ON_SITE_ROWS);
    expect(h).toContain('120 on plot');
    expect(h).toContain('Demolish all (120)');
    expect(h).toContain('Show all 120 buildings');
    expect(h).toContain('Building #25');
    expect(h).not.toContain('Building #26');
    button(tree(p), 'Demolish all').props.onClick();
    expect(p.onDemolish).toHaveBeenCalledWith(onSite.map((b) => b.id));
    expect((p.onDemolish as ReturnType<typeof vi.fn>).mock.calls[0][0]).toHaveLength(120);
  });

  it('shows every row on "Show all", and the first 25 again on "Show fewer"', () => {
    const onSite = Array.from({ length: 120 }, (_, k) => bldg(`b${k}`));
    const render = mounted({ ...base(), onSite });
    let t = render();
    expect(rowIds(t, 'Buildings on the plot')).toHaveLength(ON_SITE_ROWS);
    const more = button(t, 'Show all 120 buildings');
    expect(more.props['aria-expanded']).toBe(false);
    more.props.onClick();
    t = render();
    expect(rowIds(t, 'Buildings on the plot')).toEqual(onSite.map((b) => b.id));
    expect(button(t, 'Show fewer').props['aria-expanded']).toBe(true);
    button(t, 'Show fewer').props.onClick();
    t = render();
    expect(rowIds(t, 'Buildings on the plot')).toHaveLength(ON_SITE_ROWS);
    expect(button(t, 'Show all 120 buildings')).toBeTruthy();
  });

  it('lists standing and still-falling buildings first in a long list, keeping their numbers', () => {
    // 30 demolished (b0–b29, b29 still animating), 10 standing (b30–b39).
    const onSite = Array.from({ length: 40 }, (_, k) => bldg(`b${k}`));
    const demolishedIds = new Set(onSite.slice(0, 30).map((b) => b.id));
    const p = { ...base(), onSite, demolishedIds, demolishingIds: new Set(['b29']) };
    const t = tree(p);
    const ids = rowIds(t, 'Buildings on the plot');
    expect(ids).toHaveLength(ON_SITE_ROWS);
    expect(ids.slice(0, 11)).toEqual(['b29', ...onSite.slice(30).map((b) => b.id)]);
    expect(ids.slice(11)).toEqual(onSite.slice(0, 14).map((b) => b.id));
    expect(text(row(t, 'b30').props.children)).toContain('Building #31');
    expect(html(p)).toContain('10 on plot');
    button(t, 'Demolish all').props.onClick();
    expect(p.onDemolish).toHaveBeenCalledWith(onSite.slice(30).map((b) => b.id));
    button(t, 'Restore all').props.onClick();
    expect(p.onRestore).toHaveBeenLastCalledWith();
  });

  it('keeps a list that fits (25 rows) whole and in order, with no toggle', () => {
    const onSite = Array.from({ length: ON_SITE_ROWS }, (_, k) => bldg(`b${k}`));
    const p = { ...base(), onSite, demolishedIds: new Set(['b0']) };
    expect(rowIds(tree(p), 'Buildings on the plot')).toEqual(onSite.map((b) => b.id));
    expect(html(p)).not.toContain('Show all');
  });

  it('caps the neighbour list at 20 rows with its own toggle', () => {
    const nearby = Array.from({ length: 45 }, (_, k) => near(`n${k}`, k / 20));
    const render = mounted({ ...base(), onSite: [bldg('a')], nearby });
    let t = render();
    expect(rowIds(t, 'Neighbour buildings within 3 m')).toHaveLength(NEARBY_ROWS);
    expect(text(walk(t).find((e) => e.type === 'summary')!.props.children)).toContain('45 neighbours within 3 m');
    button(t, 'Show all 45 neighbours').props.onClick();
    t = render();
    expect(rowIds(t, 'Neighbour buildings within 3 m')).toEqual(nearby.map((n) => n.id));
    expect(rowIds(t, 'Buildings on the plot')).toEqual(['a']);
  });

  it('formats clearance', () => {
    expect(clearanceText({ clearanceM: 2.96, encroaches: false })).toBe('3.0 m away');
    expect(clearanceText({ clearanceM: 0.01, encroaches: false })).toBe('touching');
    expect(clearanceText({ clearanceM: 0, encroaches: true })).toBe('encroaches');
  });
});
