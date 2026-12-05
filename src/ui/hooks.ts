import { useEffect, type RefObject } from 'react';

/** Calls `onDismiss` on a pointerdown outside every element in `refs` while `open`. */
export function useDismiss(open: boolean, onDismiss: () => void, refs: RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && refs.some((r) => r.current?.contains(t))) return;
      onDismiss();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // refs are stable objects; onDismiss may change identity each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, onDismiss]);
}

export const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
