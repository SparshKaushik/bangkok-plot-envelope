import type { EdgeKind, EdgeSpec } from '../engine/types';
import type { PlotEdge } from '../geo/plot';

export interface EdgeRow {
  spec: EdgeSpec;
  widthSource: 'bma' | 'default' | 'user' | null;
  suspect?: boolean;
  auto: boolean; // still the auto-detected value
}

const SRC_LABEL = { bma: 'BMA register', default: 'class default · estimate', user: 'your input' } as const;
const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

export function EdgesCard(props: {
  edges: PlotEdge[];
  rows: EdgeRow[];
  selected: number | null;
  onSelect(i: number | null): void;
  onChange(i: number, patch: Partial<EdgeSpec>): void;
  onReset(i: number): void;
}) {
  const { edges, rows, selected } = props;
  return (
    <div className="edges">
      {edges.map((e, i) => {
        const r = rows[i];
        if (!r) return null;
        const s = r.spec;
        const open = selected === i;
        return (
          <div key={i} className={`edge-row ${s.kind}${open ? ' open' : ''}`}>
            <button className="edge-sum" onClick={() => props.onSelect(open ? null : i)}>
              <span className={`edge-n ${s.kind}`}>{i + 1}</span>
              <span className="edge-t">
                {s.kind === 'road' ? (
                  <>
                    <b>{s.roadName || 'Road'}</b> · W {fmt(s.roadWidth ?? 0, 1)} m{s.isPublic ? '' : ' · private'}
                  </>
                ) : s.kind === 'water' ? (
                  <>Waterway · {fmt(s.waterWidth ?? 0, 1)} m</>
                ) : (
                  <>Neighbouring land</>
                )}
              </span>
              <span className="edge-len">{fmt(e.length, 1)} m</span>
            </button>
            {s.kind === 'road' && r.widthSource && !open && (
              <div className={`src-badge ${r.widthSource}`}>
                {SRC_LABEL[r.widthSource]}
                {r.suspect ? ' · may be carriageway only' : ''}
              </div>
            )}
            {open && (
              <div className="edge-edit">
                <div className="seg mini">
                  {(['road', 'private', 'water'] as EdgeKind[]).map((k) => (
                    <button key={k} className={s.kind === k ? 'on' : ''} onClick={() => props.onChange(i, { kind: k })}>
                      {k === 'road' ? 'Road' : k === 'private' ? 'Neighbour' : 'Waterway'}
                    </button>
                  ))}
                </div>
                {s.kind === 'road' && (
                  <>
                    <label className="field">
                      <span>Right-of-way W (m)</span>
                      <input
                        type="number"
                        min={2}
                        max={80}
                        step={0.5}
                        value={s.roadWidth ?? ''}
                        onChange={(ev) => {
                          const v = parseFloat(ev.target.value);
                          if (Number.isFinite(v)) props.onChange(i, { roadWidth: Math.min(80, Math.max(2, v)) });
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Road name</span>
                      <input type="text" value={s.roadName ?? ''} onChange={(ev) => props.onChange(i, { roadName: ev.target.value })} />
                    </label>
                    <label className="check">
                      <input type="checkbox" checked={!!s.isPublic} onChange={(ev) => props.onChange(i, { isPublic: ev.target.checked })} />
                      Public road (in the BMA register or a state highway)
                    </label>
                    {r.widthSource && (
                      <div className={`src-badge ${r.widthSource}`}>
                        Width source: {SRC_LABEL[r.widthSource]}
                        {r.suspect ? ' · may be carriageway only' : ''}
                      </div>
                    )}
                    <p className="muted small">W is the full right-of-way (เขตทาง), boundary to boundary, not the carriageway.</p>
                  </>
                )}
                {s.kind === 'water' && (
                  <>
                    <label className="field">
                      <span>Waterway width (m)</span>
                      <input
                        type="number"
                        min={1}
                        max={300}
                        step={0.5}
                        value={s.waterWidth ?? 5}
                        onChange={(ev) => {
                          const v = parseFloat(ev.target.value);
                          if (Number.isFinite(v)) props.onChange(i, { waterWidth: Math.max(1, v) });
                        }}
                      />
                    </label>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!s.largeWater}
                        onChange={(ev) => props.onChange(i, { largeWater: ev.target.checked })}
                      />
                      Lake, large pond or sea (12 m setback)
                    </label>
                  </>
                )}
                {!r.auto && (
                  <button className="btn small" onClick={() => props.onReset(i)}>
                    Reset to detected
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
