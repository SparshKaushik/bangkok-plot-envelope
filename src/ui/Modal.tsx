import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { IconClose } from './icons';

/** Centered glass dialog (bottom sheet on phones). Esc is handled by the App's global key handler. */
export function Modal(props: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  head?: ReactNode;
  wide?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Move focus into the dialog and give it back to the trigger on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => prev?.focus?.();
  }, []);
  // Keep Tab inside the dialog.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const f = box.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div className="modal-scrim" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={box}
        className={`modal glass${props.wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="modal-head">
          <div className="modal-titles">
            <h2 id={titleId}>{props.title}</h2>
            {props.subtitle && <p>{props.subtitle}</p>}
          </div>
          <button className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={props.onClose}>
            <IconClose />
          </button>
        </header>
        {props.head && <div className="modal-subhead">{props.head}</div>}
        <div className="modal-body">{props.children}</div>
        {props.footer && <footer className="modal-foot">{props.footer}</footer>}
      </div>
    </div>
  );
}

/** Pill-style tab strip used inside modals. */
export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange(v: T): void;
  items: { id: T; label: ReactNode }[];
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => (
        <button
          key={it.id}
          role="tab"
          aria-selected={value === it.id}
          className={value === it.id ? 'on' : ''}
          onClick={() => onChange(it.id)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export const DISCLAIMER = (
  <>
    Not legal advice. Zone from BMA GIS; confirm with an official zone certificate (<span lang="th">หนังสือรับรองการใช้ประโยชน์ที่ดิน</span>
    ). FAR/OSR from the 2013 statute.
  </>
);
