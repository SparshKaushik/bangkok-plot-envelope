// Shareable state in the URL hash (static site, no backend): a link reproduces the scene.
import type { LngLat } from './geo/local';
import type { BuildingType, EdgeSpec, Toggles } from './engine/types';

export interface UrlState {
  p?: LngLat[];
  t?: BuildingType;
  o?: Record<number, Partial<EdgeSpec>>;
  g?: Partial<Toggles>;
  d?: number;
}

function b64e(s: string) {
  return btoa(unescape(encodeURIComponent(s)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
function b64d(s: string) {
  return decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
}

const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 120) : undefined);

/** Keep only well-formed per-edge overrides (a shared link is untrusted input). */
function cleanOverrides(o: unknown): Record<number, Partial<EdgeSpec>> {
  const out: Record<number, Partial<EdgeSpec>> = {};
  if (!o || typeof o !== 'object' || Array.isArray(o)) return out;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= 200 || !v || typeof v !== 'object') continue;
    const e = v as Record<string, unknown>;
    const c: Partial<EdgeSpec> = {};
    if (e.kind === 'road' || e.kind === 'private' || e.kind === 'water') c.kind = e.kind;
    const w = num(e.roadWidth, 2, 80);
    if (w != null) c.roadWidth = w;
    const ww = num(e.waterWidth, 1, 300);
    if (ww != null) c.waterWidth = ww;
    if (typeof e.isPublic === 'boolean') c.isPublic = e.isPublic;
    if (typeof e.largeWater === 'boolean') c.largeWater = e.largeWater;
    const n = str(e.roadName);
    if (n != null) c.roadName = n;
    if (Object.keys(c).length) out[i] = c;
  }
  return out;
}

export function readUrlState(): UrlState {
  try {
    const h = new URLSearchParams(location.hash.slice(1));
    const s = h.get('s');
    if (!s) return {};
    const st = JSON.parse(b64d(s)) as UrlState;
    // validate
    if (
      st.p &&
      (!Array.isArray(st.p) ||
        st.p.length < 3 ||
        st.p.length > 200 ||
        st.p.some((c) => !Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)))
    )
      delete st.p;
    if (st.t && !['condo', 'mixed', 'dorm', 'hotel', 'office'].includes(st.t)) delete st.t;
    if (st.g) {
      const g = st.g as Record<string, unknown>;
      const ok: Partial<Toggles> = {};
      if (typeof g.farBonusPct === 'number' && [0, 5, 10, 15, 20].includes(g.farBonusPct)) ok.farBonusPct = g.farBonusPct;
      for (const k of ['excludeParkingFromGfa', 'cornerRelaxation', 'roadConnects', 'fireRoadPlanted'] as const)
        if (typeof g[k] === 'boolean') ok[k] = g[k] as boolean;
      if (g.station === 'auto' || g.station === 'yes' || g.station === 'no') ok.station = g.station;
      st.g = ok;
    }
    if (st.d != null && !(Number.isInteger(st.d) && st.d >= 0 && st.d < 3)) delete st.d;
    if (st.o) st.o = cleanOverrides(st.o);
    return st;
  } catch {
    return {};
  }
}

export function writeUrlState(st: UrlState) {
  const clean: UrlState = { ...st };
  if (clean.p) clean.p = clean.p.map(([x, y]) => [+x.toFixed(7), +y.toFixed(7)]);
  if (clean.o && !Object.keys(clean.o).length) delete clean.o;
  if (clean.g && !Object.keys(clean.g).length) delete clean.g;
  const hash = clean.p ? `#s=${b64e(JSON.stringify(clean))}` : '';
  if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
}
