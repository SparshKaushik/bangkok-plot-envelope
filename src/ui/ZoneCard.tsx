import { EXAMPLE_SITES, SUPPORTED_ZONE, type ZoneLookup } from '../data/zones';

export function ZoneCard({ zone, onJump }: { zone: ZoneLookup; onJump(id: string): void }) {
  const info = zone.info;
  return (
    <div className={`zone ${zone.supported ? 'ok' : 'unsupported'}`}>
      <div className="zone-head">
        <span className="zone-chip" style={{ background: info?.colour ?? '#bbb' }}>
          {zone.zone ?? '—'}
        </span>
        <div>
          <div className="zone-name">
            {info ? info.nameEn : zone.zone ? 'Not a regulated zone class' : 'Outside the Bangkok land-use map'}
          </div>
          <div className="zone-sub" lang="th">
            {info?.nameTh ?? ''} {zone.subzone ? `· block ${zone.subzone}` : ''}
          </div>
        </div>
      </div>

      {zone.supported && info && (
        <div className="kpis">
          <div className="kpi">
            <span className="kpi-v">FAR {info.far}</span>
            <span className="kpi-l">max floor area ratio</span>
          </div>
          <div className="kpi">
            <span className="kpi-v">OSR {info.osr}%</span>
            <span className="kpi-l">min open space / GFA</span>
          </div>
        </div>
      )}

      {!zone.supported && (
        <div className="notice">
          {zone.zone ? (
            <>
              <strong>Outside the supported zone.</strong> This tool models zone {SUPPORTED_ZONE} only, so no envelope or designs are
              computed here.
            </>
          ) : (
            <>
              <strong>No zoning here.</strong> The plot's centre is outside the 2013 Bangkok Comprehensive Plan map (outside Bangkok, or on
              a river or major road). This tool models zone {SUPPORTED_ZONE} in Bangkok only.
            </>
          )}
          {info && info.far != null && (
            <div className="info-row">
              Informational, from the 2013 statute: FAR {info.far} · OSR {info.osr}%
            </div>
          )}
          {zone.zone && !info && <div className="info-row">“{zone.zone}” has no FAR/OSR in the 2013 regulation.</div>}
          <div className="row">
            {EXAMPLE_SITES.map((s) => (
              <button key={s.id} className="btn small" onClick={() => onJump(s.id)}>
                {s.short}
              </button>
            ))}
          </div>
        </div>
      )}

      {zone.straddles.length > 0 && (
        <div className="warn">
          The plot appears to cross a zone boundary ({zone.straddles.join(', ')}). Results use the zone at the plot's centre; check the
          boundary with BMA.
        </div>
      )}
    </div>
  );
}
