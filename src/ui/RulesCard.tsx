import type { RuleLine, Status } from '../engine/types';

const GROUPS: { id: RuleLine['group']; label: string }[] = [
  { id: 'intensity', label: 'Intensity' },
  { id: 'use', label: 'Use' },
  { id: 'regime', label: 'Building regime' },
  { id: 'coverage', label: 'Open space' },
  { id: 'setback', label: 'Setbacks' },
  { id: 'height', label: 'Height' },
  { id: 'parking', label: 'Parking' },
  { id: 'flag', label: 'Flags' },
];

const BADGE: Record<Status, string> = {
  pass: 'Met',
  fail: 'Not met',
  binding: 'Binding',
  applies: 'Applies',
  info: 'Info',
  warn: 'Check',
};

export function RulesCard({ rules }: { rules: RuleLine[] }) {
  return (
    <div className="rules">
      {GROUPS.map((g) => {
        const rs = rules.filter((r) => r.group === g.id);
        if (!rs.length) return null;
        return (
          <div key={g.id} className="rule-group">
            <div className="rule-group-h">{g.label}</div>
            {rs.map((r) => (
              <div key={r.id} className={`rule ${r.status}`}>
                <div className="rule-top">
                  <span className="rule-title">{r.title}</span>
                  <span className={`badge ${r.status}`}>{BADGE[r.status]}</span>
                </div>
                <div className="rule-value">{r.value}</div>
                {r.detail && <div className="rule-detail">{r.detail}</div>}
                <div className="rule-clause" lang="th">
                  {r.clause}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
