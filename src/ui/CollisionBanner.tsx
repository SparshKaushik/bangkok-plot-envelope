import { useEffect, useState } from 'react';
import type { NearbyBuilding, OnSiteBuilding } from '../map/collision';
import { IconAlert, IconCheck, IconTrash, IconUndo } from './icons';

export type CardOnSite = Pick<OnSiteBuilding, 'id' | 'name' | 'height' | 'overlapArea'>;
export type CardNearby = Pick<NearbyBuilding, 'id' | 'name' | 'height' | 'clearanceM' | 'encroaches'>;

export interface CollisionBannerProps {
  /** Existing buildings whose footprint overlaps the plot (standing, demolishing or demolished). */
  onSite: CardOnSite[];
  /** Neighbour buildings close to (but outside) the plot line. */
  nearby: CardNearby[];
  /** Every building currently demolished on the map (may include ones no longer on the plot). */
  demolishedIds: ReadonlySet<string>;
  /** Buildings whose demolition is still animating (a subset of `demolishedIds`). */
  demolishingIds: ReadonlySet<string>;
  /** Building highlighted on the map and in the card. */
  hoveredId: string | null;
  onDemolish(ids: string[]): void;
  /** Restore these buildings, or every demolished building when `ids` is omitted. */
  onRestore(ids?: string[]): void;
  onHoverBuilding(id: string | null): void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const metres = (v: number) => `${v >= 10 ? Math.round(v) : Math.round(v * 10) / 10} m`;
const area = (v: number) => `${Math.round(v).toLocaleString('en-US')} m²`;

export function clearanceText(n: Pick<NearbyBuilding, 'clearanceM' | 'encroaches'>): string {
  if (n.encroaches) return 'encroaches';
  if (n.clearanceM < 0.05) return 'touching';
  return `${(Math.round(n.clearanceM * 10) / 10).toFixed(1)} m away`;
}

/**
 * Collision card docked left of the design dock: one row per existing building on the plot (each with its own
 * Demolish / Restore), plus close neighbours. Hovering a row highlights that building on the map; clicking pins it.
 */
export function CollisionBanner({
  onSite,
  nearby,
  demolishedIds,
  demolishingIds,
  hoveredId,
  onDemolish,
  onRestore,
  onHoverBuilding,
}: CollisionBannerProps) {
  const [pinned, setPinned] = useState<string | null>(null);
  // Drop a pin whose building left the card (plot moved or switched).
  useEffect(() => {
    if (pinned && !onSite.some((b) => b.id === pinned) && !nearby.some((b) => b.id === pinned)) setPinned(null);
  }, [pinned, onSite, nearby]);

  if (!onSite.length && !nearby.length) return null;

  const standing = onSite.filter((b) => !demolishedIds.has(b.id));
  const busy = onSite.some((b) => demolishingIds.has(b.id));
  const status = standing.length
    ? { tone: 'warn', text: `${standing.length} on plot`, title: plural(standing.length, 'existing building') + ' standing on the plot' }
    : onSite.length
      ? { tone: 'ok', text: 'Plot clear', title: `${plural(onSite.length, 'building')} demolished (simulated)` }
      : { tone: 'near', text: `${nearby.length} close`, title: `${plural(nearby.length, 'neighbour building')} within 3 m of the plot line` };

  const hoverProps = (id: string) => ({
    onMouseEnter: () => onHoverBuilding(id),
    onMouseLeave: () => onHoverBuilding(pinned),
    onFocus: () => onHoverBuilding(id),
    onBlur: () => onHoverBuilding(pinned),
  });
  const togglePin = (id: string) => {
    if (pinned === id) setPinned(null);
    else setPinned(id);
    onHoverBuilding(id);
  };

  return (
    <section className="collision-card glass" aria-label="Existing buildings on and around the plot">
      <header className="cc-head">
        <span className={`cc-badge ${status.tone}`} title={status.title} role="status" aria-live="polite">
          {status.tone === 'ok' ? <IconCheck /> : <IconAlert />}
          {status.text}
        </span>
        <span className="cc-head-acts">
          {demolishedIds.size > 0 && (
            <button className="cc-link" onClick={() => onRestore()} title="Show every demolished building again">
              Restore all
            </button>
          )}
          {standing.length > 0 && (
            <button
              className="btn sm cc-demo-all"
              onClick={() => onDemolish(standing.map((b) => b.id))}
              title="Simulate demolishing every building still standing on the plot"
            >
              <IconTrash /> Demolish all ({standing.length})
            </button>
          )}
        </span>
      </header>

      <div className="cc-scroll">
        {onSite.length > 0 && (
          <ul className="cc-list" aria-label="Buildings on the plot">
            {onSite.map((b, i) => {
              const gone = demolishedIds.has(b.id);
              const animating = demolishingIds.has(b.id);
              const name = b.name || `Building #${i + 1}`;
              return (
                <li
                  key={b.id}
                  className={`cc-row${hoveredId === b.id ? ' on' : ''}${pinned === b.id ? ' pinned' : ''}${gone ? ' gone' : ''}`}
                  data-id={b.id}
                  {...hoverProps(b.id)}
                >
                  <button className="cc-info" aria-pressed={pinned === b.id} title={`${name}: click to keep it highlighted`} onClick={() => togglePin(b.id)}>
                    <span className="cc-name">{name}</span>
                    <span className="cc-meta num">
                      {metres(b.height)} · {area(b.overlapArea)}
                      {gone && !animating && <em> · demolished</em>}
                    </span>
                  </button>
                  {animating ? (
                    <span className="cc-act busy" aria-busy="true">
                      <span className="spinner" aria-hidden="true" /> Demolishing…
                    </span>
                  ) : gone ? (
                    <button className="btn sm cc-act" onClick={() => onRestore([b.id])} title={`Restore ${name}`}>
                      <IconUndo /> Restore
                    </button>
                  ) : (
                    <button className="btn sm cc-act demo" onClick={() => onDemolish([b.id])} title={`Simulate demolishing ${name}`}>
                      <IconTrash /> Demolish
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {nearby.length > 0 && (
          <details className="cc-near" open={!onSite.length || nearby.length <= 3}>
            <summary title="Existing neighbour buildings close to the plot line: check party walls, fire separation and construction access">
              {plural(nearby.length, 'neighbour')} within 3 m
            </summary>
            <ul className="cc-list" aria-label="Neighbour buildings within 3 m">
              {nearby.map((n, k) => (
                <li
                  key={n.id}
                  className={`cc-row near${hoveredId === n.id ? ' on' : ''}${pinned === n.id ? ' pinned' : ''}`}
                  data-id={n.id}
                  {...hoverProps(n.id)}
                >
                  <button className="cc-info" aria-pressed={pinned === n.id} onClick={() => togglePin(n.id)}>
                    <span className="cc-name">{n.name || `Neighbour #${k + 1}`}</span>
                    <span className="cc-meta num">
                      {metres(n.height)} · <span className={n.encroaches ? 'cc-enc' : undefined}>{clearanceText(n)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {busy && <span className="sr-only">Demolition in progress</span>}
    </section>
  );
}
