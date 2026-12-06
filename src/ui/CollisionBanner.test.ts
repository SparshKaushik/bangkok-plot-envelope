import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CollisionBanner, type CollisionBannerProps } from './CollisionBanner';

const base: CollisionBannerProps = {
  onSiteCount: 0,
  onSiteNames: [],
  nearbyCount: 0,
  demolished: false,
  animating: false,
  onDemolish: () => {},
  onRestore: () => {},
};
const html = (p: Partial<CollisionBannerProps>) => renderToStaticMarkup(createElement(CollisionBanner, { ...base, ...p }));

describe('CollisionBanner', () => {
  it('renders nothing without collisions', () => {
    expect(html({})).toBe('');
  });
  it('warns about buildings on the plot and offers a simulated demolition', () => {
    const h = html({ onSiteCount: 3, onSiteNames: ['Shophouse', 'Warehouse'] });
    expect(h).toContain('3 existing buildings on plot');
    expect(h).toContain('Demolish (simulate)');
    expect(h).not.toContain('Restore');
  });
  it('shows progress while the demolition animates', () => {
    const h = html({ onSiteCount: 1, animating: true });
    expect(h).toContain('1 existing building on plot');
    expect(h).toContain('Demolishing…');
    expect(h).toContain('disabled');
  });
  it('reports a cleared site with a restore action', () => {
    const h = html({ onSiteCount: 3, demolished: true });
    expect(h).toContain('Site cleared');
    expect(h).toContain('3 buildings demolished');
    expect(h).toContain('Restore');
    expect(h).not.toContain('Demolish (simulate)');
  });
  it('flags close neighbours on their own', () => {
    expect(html({ nearbyCount: 2 })).toContain('2 neighbour buildings within 3 m');
  });
});
