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
    if (st.t && !['condo', 'hotel', 'office'].includes(st.t)) delete st.t;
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
