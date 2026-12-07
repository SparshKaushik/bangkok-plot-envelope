// ArchitectBot: the Custom AI's own avatar. A plush, stepped "wedding-cake" massing block (the shape a Bangkok ย.7
// envelope steps back into) with glossy bead eyes, two terrace sky-gardens and a rooftop aviation beacon. Drawn as one small SVG, so it stays
// crisp at 18–64 px with no canvas or WebGL.
//  · idle: breathes, blinks, and its eyes follow the pointer
//  · shaping: hops while the agent edits the 3D model; the beacon pulses and the eyes narrow in focus
//  · prefers-reduced-motion: one still pose, eyes centred, no listeners
import { useEffect, useId, useRef } from 'react';

export type ArchitectBotState = 'idle' | 'shaping';

export interface ArchitectBotProps {
  size?: number;
  state?: ArchitectBotState;
  /** Follow the pointer with the eyes (default true). */
  track?: boolean;
  /** Accessible name; when omitted the avatar is decorative (aria-hidden). */
  label?: string;
  className?: string;
}

// ---- one shared pointer listener for every bot on the page
type Pt = { x: number; y: number; t: number } | null;
let pointer: Pt = null;
const subs = new Set<() => void>();
let bound = false;
function onMove(e: PointerEvent) {
  pointer = { x: e.clientX, y: e.clientY, t: performance.now() };
  subs.forEach((f) => f());
}
function onLeave() {
  pointer = null;
  subs.forEach((f) => f());
}
function subscribe(fn: () => void) {
  subs.add(fn);
  if (!bound) {
    bound = true;
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
  }
  return () => {
    subs.delete(fn);
    if (subs.size === 0 && bound) {
      bound = false;
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    }
  };
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Stepped massing: a central tower with a setback terrace on each side.
const BODY =
  'M20 55H44Q54 55 54 45V31Q54 25 48 25H47Q44 25 44 22V19Q44 12 37 12H27Q20 12 20 19V22Q20 25 17 25H16Q10 25 10 31V45Q10 55 20 55Z';

export function ArchitectBot({ size = 32, state = 'idle', track = true, label, className }: ArchitectBotProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const rootRef = useRef<SVGSVGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!track || reducedMotion()) return;
    const svg = rootRef.current;
    const eyes = eyesRef.current;
    if (!svg || !eyes) return;
    let raf = 0;
    let cx = 0;
    let cy = 0;
    let tx = 0;
    let ty = 0;
    const MAX_X = 2.6;
    const MAX_Y = 2;
    const aim = () => {
      if (!pointer || performance.now() - pointer.t > 6000) {
        tx = 0;
        ty = 0;
      } else {
        const r = svg.getBoundingClientRect();
        if (r.width === 0) return;
        const dx = pointer.x - (r.left + r.width / 2);
        const dy = pointer.y - (r.top + r.height * 0.55);
        const d = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, d / 160);
        tx = (dx / d) * MAX_X * reach;
        ty = (dy / d) * MAX_Y * reach;
      }
      if (!raf) raf = requestAnimationFrame(step);
    };
    const step = () => {
      raf = 0;
      cx += (tx - cx) * 0.22;
      cy += (ty - cy) * 0.22;
      eyes.setAttribute('transform', `translate(${cx.toFixed(2)} ${cy.toFixed(2)})`);
      if (Math.abs(tx - cx) > 0.02 || Math.abs(ty - cy) > 0.02) raf = requestAnimationFrame(step);
    };
    const unsub = subscribe(aim);
    // drift back to centre once the pointer has been still for a while
    const idle = window.setInterval(aim, 2000);
    aim();
    return () => {
      unsub();
      window.clearInterval(idle);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [track]);

  const g = `ab-${uid}`;
  return (
    <svg
      ref={rootRef}
      className={`abot ${state}${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      style={{ ['--abot-delay' as string]: `${-((uid.charCodeAt(uid.length - 1) * 37) % 4000)}ms` }}
    >
      <defs>
        <radialGradient id={`${g}-body`} cx="34%" cy="24%" r="82%">
          <stop offset="0" stopColor="var(--bot-hi)" />
          <stop offset=".42" stopColor="var(--bot-base)" />
          <stop offset="1" stopColor="var(--bot-shade)" />
        </radialGradient>
        <linearGradient id={`${g}-rim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset=".35" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${g}-ao`} x1="0" y1="0" x2="0" y2="1">
          <stop offset=".55" stopColor="var(--bot-shade)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--bot-shade)" stopOpacity=".55" />
        </linearGradient>
        <radialGradient id={`${g}-leaf`} cx="40%" cy="30%" r="80%">
          <stop offset="0" stopColor="#a7f3a0" />
          <stop offset=".5" stopColor="#4cc26a" />
          <stop offset="1" stopColor="#1f8a4c" />
        </radialGradient>
        <radialGradient id={`${g}-floor`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="var(--bot-ground)" stopOpacity="1" />
          <stop offset="1" stopColor="var(--bot-ground)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="abot-shadow" cx="32" cy="59.5" rx="19" ry="3.2" fill={`url(#${g}-floor)`} />
      <g className="abot-body">
        {/* rooftop mast + aviation beacon */}
        <path d="M32 12V6.5" stroke="var(--bot-shade)" strokeWidth="2" strokeLinecap="round" />
        <circle className="abot-beacon" cx="32" cy="5.2" r="2.6" />
        {/* terrace sky-gardens */}
        <ellipse cx="15.6" cy="24.4" rx="3.6" ry="2.6" fill={`url(#${g}-leaf)`} />
        <ellipse cx="48.4" cy="24.4" rx="3.6" ry="2.6" fill={`url(#${g}-leaf)`} />
        <path d={BODY} fill={`url(#${g}-body)`} />
        {/* soft ambient occlusion toward the base: the plush reads as a solid, weighted toy */}
        <path d={BODY} fill={`url(#${g}-ao)`} />
        {/* specular hairline along the top edges and terraces */}
        <path d={BODY} fill="none" stroke={`url(#${g}-rim)`} strokeWidth="1.2" />
        {/* floor plates: a quiet architectural tell on the lower block */}
        <path d="M15 47.5H49M17 51.5H47" stroke="var(--bot-shade)" strokeOpacity=".22" strokeWidth="1" strokeLinecap="round" />
        <g ref={eyesRef}>
          <g className="abot-eyes">
            <ellipse cx="25.5" cy="35.5" rx="3.5" ry="4.4" fill="var(--bot-eye)" />
            <ellipse cx="38.5" cy="35.5" rx="3.5" ry="4.4" fill="var(--bot-eye)" />
            <circle cx="24.4" cy="33.7" r="1.25" fill="#fff" fillOpacity=".95" />
            <circle cx="37.4" cy="33.7" r="1.25" fill="#fff" fillOpacity=".95" />
            <circle cx="26.6" cy="37.6" r=".55" fill="#fff" fillOpacity=".45" />
            <circle cx="39.6" cy="37.6" r=".55" fill="#fff" fillOpacity=".45" />
          </g>
        </g>
        {/* cheeks: a hint of warmth */}
        <ellipse cx="19.5" cy="42" rx="2.8" ry="1.5" fill="var(--bot-cheek)" />
        <ellipse cx="44.5" cy="42" rx="2.8" ry="1.5" fill="var(--bot-cheek)" />
      </g>
    </svg>
  );
}
