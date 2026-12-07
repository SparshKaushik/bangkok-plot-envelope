// Small inline stroke icons (24-unit grid, currentColor) so the HUD needs no icon font.
import type { ReactNode } from 'react';

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconGear = () => (
  <Svg>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Svg>
);
export const IconShare = () => (
  <Svg>
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </Svg>
);
export const IconCheck = () => (
  <Svg>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
export const IconStreet = () => (
  <Svg>
    <circle cx="12" cy="5" r="2.2" />
    <path d="M12 8.5v6.5M9 21l3-6 3 6M8.5 11.5h7" />
  </Svg>
);
export const IconRules = () => (
  <Svg>
    <path d="M9 4h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9" />
    <path d="M4 4l5 5M9 4 4 9" />
    <path d="M10 13h7M10 16.5h5" />
  </Svg>
);
export const IconClose = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M18 6 6 18M6 6l12 12" />
  </Svg>
);
export const IconChevron = ({ dir = 'down' }: { dir?: 'down' | 'left' | 'right' | 'up' }) => (
  <Svg size={14}>
    <path d={{ down: 'm6 9 6 6 6-6', up: 'm6 15 6-6 6 6', left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6' }[dir]} />
  </Svg>
);
export const IconFit = () => (
  <Svg>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </Svg>
);
export const IconPen = () => (
  <Svg>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </Svg>
);
export const IconTrash = () => (
  <Svg>
    <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
  </Svg>
);
export const IconPin = () => (
  <Svg>
    <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </Svg>
);
export const IconExternal = () => (
  <Svg size={13}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </Svg>
);
export const IconGrid = () => (
  <Svg>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </Svg>
);
export const IconSun = () => (
  <Svg>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
  </Svg>
);
export const IconMoon = () => (
  <Svg>
    <path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.8 6.8 0 0 0 10.7 10.7z" />
  </Svg>
);
/** Panorama / camera lens: Google Street View photos. */
export const IconPano = () => (
  <Svg>
    <path d="M3 7.5c6-2 12-2 18 0v9c-6-2-12-2-18 0z" />
    <circle cx="12" cy="12" r="2.2" />
  </Svg>
);
/** Eye: the built-in 3D eye-level view. */
export const IconEye = () => (
  <Svg>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </Svg>
);
export const IconAlert = () => (
  <Svg size={14}>
    <path d="M12 3.5 2.5 20h19z" />
    <path d="M12 10v4.5M12 17.4v.1" />
  </Svg>
);
export const IconUndo = () => (
  <Svg size={14}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);
/** Sparkles: the AI Custom Building Studio and custom concept designs. */
export const IconSparkles = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M10 4.5Q11 11 17.5 12 11 13 10 19.5 9 13 2.5 12 9 11 10 4.5Z" />
    <path d="M18.5 2.5v4.2M16.4 4.6h4.2" />
    <path d="M19 16.5v3M17.5 18h3" />
  </Svg>
);
/** Padlock: secrets that stay in memory only. */
export const IconLock = ({ size = 14 }: { size?: number }) => (
  <Svg size={size}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.2" />
    <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
  </Svg>
);
/** Satellite: aerial imagery basemap. */
export const IconSatellite = () => (
  <Svg>
    <path d="M13 7 9 3 5 7l4 4" />
    <path d="m17 11 4 4-4 4-4-4" />
    <path d="m8 12 4 4 6-6-4-4z" />
    <path d="m16 8 3-3" />
    <path d="M9 21a6 6 0 0 0-6-6" />
  </Svg>
);
/** Key: API keys & model settings dialog. */
export const IconKey = ({ size = 14 }: { size?: number }) => (
  <Svg size={size}>
    <circle cx="8" cy="15" r="4" />
    <path d="m11 12 9-9M16 7l2.5 2.5M18.5 4.5 21 7" />
  </Svg>
);
/** Arrow up: prompt-bar send. */
export const IconArrowUp = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M12 19V5" />
    <path d="m5.5 11.5 6.5-6.5 6.5 6.5" />
  </Svg>
);
/** Rounded square: stop a running agent. */
export const IconStop = ({ size = 12 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
    <rect x="1.5" y="1.5" width="9" height="9" rx="2.2" fill="currentColor" />
  </svg>
);
/** Plus in a speech bubble: start a new conversation. */
export const IconNewChat = ({ size = 15 }: { size?: number }) => (
  <Svg size={size}>
    <path d="M20 12.5a7.5 7.5 0 0 1-11.1 6.6L4 20l.9-4.4A7.5 7.5 0 1 1 20 12.5Z" />
    <path d="M12.5 9.5v6M9.5 12.5h6" />
  </Svg>
);
