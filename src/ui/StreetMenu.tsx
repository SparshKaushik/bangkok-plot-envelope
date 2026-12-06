import { useRef, useState } from 'react';
import { useDismiss } from './hooks';
import { IconChevron, IconClose, IconExternal, IconEye, IconPano, IconStreet } from './icons';

interface Props {
  disabled: boolean;
  /** In the 3D eye-level view or Google Street View AR. */
  active: boolean;
  /** Google Maps Street View link for the facing road, or null while there is no plot. */
  mapsUrl: string | null;
  onGoogleAR(): void;
  onEyeLevel(): void;
  onExit(): void;
}

/** `Street ▾`: one click opens the menu, one more lands in Google Street View AR, the 3D eye-level view or Google Maps. */
export function StreetMenu({ disabled, active, mapsUrl, onGoogleAR, onEyeLevel, onExit }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, close, [wrap]);
  const run = (f: () => void) => () => {
    close();
    f();
  };
  return (
    <div
      className="menu-wrap street-menu"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        className={`pill tool${active || open ? ' on' : ''}`}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Street-level views of the plot"
        onClick={() => setOpen((v) => !v)}
      >
        <IconStreet />
        <span className="tool-label">Street</span>
        <span className="tool-caret">
          <IconChevron dir={open ? 'up' : 'down'} />
        </span>
      </button>
      {open && (
        <div className="menu glass street-items" role="menu" aria-label="Street views">
          <button role="menuitem" onClick={run(onGoogleAR)}>
            <IconPano />
            <span className="mi-text">
              <b>Google Street View AR</b>
              <small>Real street photos with the massing overlaid</small>
            </span>
          </button>
          <button role="menuitem" onClick={run(onEyeLevel)}>
            <IconEye />
            <span className="mi-text">
              <b>3D eye-level view</b>
              <small>Drop the camera onto the facing road</small>
            </span>
          </button>
          {mapsUrl && (
            <a role="menuitem" href={mapsUrl} target="_blank" rel="noopener noreferrer" onClick={close}>
              <IconExternal />
              <span className="mi-text">
                <b>Open in Google Maps ↗</b>
                <small>Street View of the facing road, new tab</small>
              </span>
            </a>
          )}
          {active && (
            <>
              <hr />
              <button role="menuitem" onClick={run(onExit)}>
                <IconClose size={14} />
                <span className="mi-text">
                  <b>Exit street view</b>
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
