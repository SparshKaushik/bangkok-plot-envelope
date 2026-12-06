// Plain-English names for Thailand's three Building Control Act regimes, shared by the dock, breakdown and envelope cards.

export type RegimeId = 'A' | 'B' | 'C';

export const REGIMES: Record<RegimeId, { name: string; short: string; test: string; rules: string; modelled: boolean }> = {
  A: {
    name: 'Low-rise',
    short: 'Low-rise (A)',
    test: 'houses ≤ 3 storeys, ≤ 10 m, ≤ 1,000 m²',
    rules: 'not modelled here',
    modelled: false,
  },
  B: {
    name: 'Mid-rise',
    short: 'Mid-rise (B)',
    test: 'roof deck < 23 m and total floor area < 10,000 m²',
    rules: '1–4 m setbacks by wall type and road',
    modelled: true,
  },
  C: {
    name: 'High-rise',
    short: 'High-rise (C)',
    test: 'roof deck ≥ 23 m or total floor area ≥ 10,000 m²',
    rules: '6 m clear all round, 6 m fire road, road-frontage test',
    modelled: true,
  },
};

/** One-line tooltip: `Mid-rise (B): roof deck < 23 m and … · 1–4 m setbacks …`. */
export function regimeTooltip(r: RegimeId): string {
  const g = REGIMES[r];
  return `${g.short}: ${g.test} · ${g.rules}`;
}
