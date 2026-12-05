import { useEffect, useState } from 'react';

interface Props {
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  onCommit(v: number): void;
}

/** Number input that keeps a draft while typing: valid values apply live, out-of-range ones are flagged
 *  and snapped to the range on blur (clamping per keystroke would turn "12" into "22"). */
export function NumberField({ value, min, max, step = 0.5, onCommit }: Props) {
  const [draft, setDraft] = useState(value != null ? String(value) : '');
  useEffect(() => {
    setDraft((d) => (parseFloat(d) === value ? d : value != null ? String(value) : ''));
  }, [value]);
  const v = parseFloat(draft);
  const valid = Number.isFinite(v) && v >= min && v <= max;
  const settle = () => {
    if (valid) return;
    const c = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : (value ?? min);
    setDraft(String(c));
    onCommit(c);
  };
  return (
    <>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-invalid={!valid}
        className={valid ? '' : 'invalid'}
        onChange={(ev) => {
          setDraft(ev.target.value);
          const n = parseFloat(ev.target.value);
          if (Number.isFinite(n) && n >= min && n <= max) onCommit(n);
        }}
        onBlur={settle}
        onKeyDown={(ev) => ev.key === 'Enter' && settle()}
      />
      {!valid && (
        <em className="field-err">
          Enter {min}–{max} m
        </em>
      )}
    </>
  );
}
