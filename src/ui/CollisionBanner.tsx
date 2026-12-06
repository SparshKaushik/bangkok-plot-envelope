import { IconAlert, IconCheck, IconTrash, IconUndo } from './icons';

export interface CollisionBannerProps {
  /** Existing buildings whose footprint overlaps the plot. */
  onSiteCount: number;
  onSiteNames: string[];
  /** Neighbour buildings close to (but outside) the plot line. */
  nearbyCount: number;
  demolished: boolean;
  animating: boolean;
  onDemolish(): void;
  onRestore(): void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Floating pill above the design dock: existing buildings on the plot (with a simulated demolition) and close neighbours. */
export function CollisionBanner({ onSiteCount, onSiteNames, nearbyCount, demolished, animating, onDemolish, onRestore }: CollisionBannerProps) {
  const showSite = onSiteCount > 0;
  if (!showSite && nearbyCount <= 0) return null;
  const names = onSiteNames.filter(Boolean);
  const namesTitle = names.length ? `On the plot: ${names.join(', ')}` : undefined;
  return (
    <div className="collision-banner" role="status" aria-live="polite">
      {showSite && !demolished && (
        <div className="cb-pill glass warn" title={namesTitle}>
          <span className="cb-ico">
            <IconAlert />
          </span>
          <span className="cb-text">
            <b>{plural(onSiteCount, 'existing building')} on plot</b>
            {names.length > 0 && <small>{names.slice(0, 2).join(' · ') + (names.length > 2 ? ` +${names.length - 2}` : '')}</small>}
          </span>
          <button className="btn sm primary cb-act" disabled={animating} aria-busy={animating} onClick={onDemolish}>
            {animating ? (
              <>
                <span className="spinner" aria-hidden="true" /> Demolishing…
              </>
            ) : (
              <>
                <IconTrash /> Demolish (simulate)
              </>
            )}
          </button>
        </div>
      )}
      {showSite && demolished && (
        <div className="cb-pill glass ok" title={namesTitle}>
          <span className="cb-ico">
            <IconCheck />
          </span>
          <span className="cb-text">
            <b>Site cleared</b>
            <small>{plural(onSiteCount, 'building')} demolished</small>
          </span>
          <button className="btn sm cb-act" disabled={animating} onClick={onRestore}>
            <IconUndo /> Restore
          </button>
        </div>
      )}
      {nearbyCount > 0 && (
        <div className="cb-pill glass near" title="Existing neighbour buildings close to the plot line: check party walls, fire separation and construction access">
          <span className="cb-ico">
            <IconAlert />
          </span>
          <span className="cb-text">
            <b>{plural(nearbyCount, 'neighbour building')} within 3 m</b>
          </span>
        </div>
      )}
    </div>
  );
}
