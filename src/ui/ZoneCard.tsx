import { EXAMPLE_SITES, SUPPORTED_ZONE, type ZoneLookup } from '../data/zones';
import { IconPin } from './icons';

/** Short chip labels for the example plots. */
export const EXAMPLE_CHIP: Record<string, string> = {
  'chaloem-r9': 'Chaloem Phrakiat R.9',
  bearing: 'BTS Bearing',
  'sam-thahan': 'Soi Sam Thahan',
};
export const exampleChip = (id: string) => EXAMPLE_CHIP[id] ?? EXAMPLE_SITES.find((s) => s.id === id)?.short ?? id;

/** Zone header: coloured code chip + English / Thai name. */
export function ZoneHead({ zone }: { zone: ZoneLookup }) {
  const info = zone.info;
  return (
    <div className="zone-head">
      <span className="zone-chip" style={{ background: info?.colour ?? '#64748b' }}>
        {zone.pending ? '…' : (zone.zone ?? '—')}
      </span>
      <div>
        <div className="zone-name">
          {zone.pending
            ? 'Checking full Bangkok zoning map…'
            : info
              ? info.nameEn
              : zone.zone
                ? 'Not a regulated zone class'
                : 'Outside the Bangkok land-use map'}
        </div>
        <div className="zone-sub" lang="th">
          {zone.pending ? 'Not in ย.7 · loading city layer' : `${info?.nameTh ?? ''} ${zone.subzone ? `· block ${zone.subzone}` : ''}`}
        </div>
      </div>
    </div>
  );
}

export function StraddleWarning({ zone }: { zone: ZoneLookup }) {
  if (!zone.straddles.length) return null;
  return (
    <div className="callout warn">
      The plot appears to cross a zone boundary ({zone.straddles.join(', ')}). Results use the zone at the plot's centre; check the boundary
      with BMA.
    </div>
  );
}

/** Floating refusal card for plots outside ย.7: statutory FAR/OSR as information only, plus jumps to supported examples. */
export function ZoneNotice({ zone, onJump }: { zone: ZoneLookup; onJump(id: string): void }) {
  const info = zone.info;
  return (
    <section className="float-card glass notice-card" role="status" aria-live="polite">
      <ZoneHead zone={zone} />
      <p className="notice-text">
        {zone.pending ? (
          <>
            <strong>Outside zone {SUPPORTED_ZONE}.</strong> Loading the full 2013 Bangkok land-use map to identify the exact zone here…
          </>
        ) : zone.zone ? (
          <>
            <strong>Outside the supported zone.</strong> This tool models zone {SUPPORTED_ZONE} only, so no envelope or designs are computed
            here.
          </>
        ) : (
          <>
            <strong>No zoning here.</strong> The plot's centre is outside the 2013 Bangkok Comprehensive Plan map (outside Bangkok, or on a
            river or major road). This tool models zone {SUPPORTED_ZONE} in Bangkok only.
          </>
        )}
      </p>
      {info && info.far != null && (
        <div className="info-kpis">
          <div>
            <b>FAR {info.far}</b>
            <span>max floor area ratio</span>
          </div>
          <div>
            <b>OSR {info.osr}%</b>
            <span>min open space / GFA</span>
          </div>
          <em className="info-tag">Informational · 2013 statute</em>
        </div>
      )}
      {zone.zone && !info && <p className="muted small">“{zone.zone}” has no FAR/OSR in the 2013 regulation.</p>}
      <StraddleWarning zone={zone} />
      <div className="chip-row">
        <span className="muted small">Jump to a {SUPPORTED_ZONE} example:</span>
        {EXAMPLE_SITES.map((s) => (
          <button key={s.id} className="chip" onClick={() => onJump(s.id)} title={s.label}>
            <IconPin /> {exampleChip(s.id)}
          </button>
        ))}
      </div>
    </section>
  );
}
