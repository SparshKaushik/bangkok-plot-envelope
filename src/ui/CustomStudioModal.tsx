// AI Custom Building Studio: 1-click preset concepts (no key needed), describe-or-refine with the builder's own AI key,
// and a live customiser. A non-modal side panel (bottom sheet on phones) so the 3D model stays visible while it changes.
//
// Lazy-loaded by App. The Vercel AI SDK client (src/ai/client.ts) is imported only when Generate is clicked, so neither
// the initial bundle nor this panel's chunk carries the SDK. API keys live in App's React state and are only read here.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AiProviderId, AiProviderInfo, SiteBriefContext } from '../ai/client';
import type { Design } from '../engine/designs';
import type { BuildingType } from '../engine/types';
import {
  BALCONY_STYLES,
  CLADDING_STYLES,
  CROWN_STYLES,
  CUSTOM_PRESETS,
  LANDSCAPE_THEMES,
  MASSING_STYLES,
  ROOF_AMENITIES,
  SPORTS_FEATURES,
  WATER_FEATURES,
  type CustomBuildingSpec,
} from '../engine/customSpec';
import { designBadge, designKpiLine } from './DesignsCard';
import { IconCheck, IconClose, IconEye, IconLock, IconSparkles, IconTrash } from './icons';
import { useMedia } from './useMedia';

export interface CustomStudioProps {
  /** The saved custom concept: on the map while `active`, kept for later otherwise. */
  spec: CustomBuildingSpec | null;
  active: boolean;
  /** The live custom design computed from `spec` on this plot (null without a supported plot). */
  design: Design | null;
  plotStatus: 'none' | 'unsupported' | 'ready';
  /** Site facts sent with an AI prompt; null until a supported plot has been analysed. */
  site: SiteBriefContext | null;
  /** API keys per provider, held only in App's React state (never persisted). */
  apiKeys: Record<AiProviderId, string>;
  onApiKeyChange(provider: AiProviderId, key: string): void;
  /** Show `spec` on the map as the selected concept: a preset, an AI result, a live tweak or a resume. */
  onApply(spec: CustomBuildingSpec): void;
  /** Take the custom design off the map (it stays saved for ✨ Custom to resume). */
  onRemove(): void;
  onClose(): void;
}

/**
 * Provider picker data, typed against the AI client contract. It mirrors AI_PROVIDERS in src/ai/client.ts because importing
 * that value would pull the AI SDK into this chunk; the SDK must load only when Generate is clicked. Keep the two in sync.
 */
const PROVIDERS: readonly AiProviderInfo[] = [
  {
    id: 'anthropic',
    label: 'Claude',
    keyPlaceholder: 'sk-ant-…',
    keyHint: 'Anthropic Console API key',
    defaultModel: 'claude-sonnet-4-5',
    models: [
      { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5 (recommended)' },
      { id: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (fast)' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI / Codex',
    keyPlaceholder: 'sk-…',
    keyHint: 'OpenAI API key',
    defaultModel: 'gpt-5.2',
    models: [
      { id: 'gpt-5.2', label: 'GPT-5.2 (recommended)' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini (fast)' },
      { id: 'o4-mini', label: 'o4-mini (reasoning)' },
    ],
  },
  {
    id: 'google',
    label: 'Gemini',
    keyPlaceholder: 'AIza…',
    keyHint: 'Google AI Studio API key',
    defaultModel: 'gemini-2.5-flash',
    models: [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (recommended)' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    ],
  },
];
const KEY_URL: Record<AiProviderId, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
};
const CUSTOM_MODEL = '__custom__';

const PROMPT_CHIPS = [
  'Add a sky-bridge between towers',
  'Put a pickleball court & koi pond in the garden',
  'Make it tropical teak with hanging green walls',
  'Add street-front cafés with warm awnings',
  'Step the top floors like a boutique 8-storey ziggurat',
];

const BASIS: Record<BuildingType, string> = {
  condo: 'Condo',
  mixed: 'Condo + shops',
  dorm: 'Dorm / serviced apt',
  hotel: 'Hotel',
  office: 'Office',
};

type Opt<T extends readonly string[]> = Record<T[number], string>;
const MASSING_LABEL: Opt<typeof MASSING_STYLES> = {
  auto: 'Best fit for the plot',
  'courtyard-u': 'U-shaped courtyard',
  'terraced-ziggurat': 'Stepped terraces',
  'tower-podium': 'Tower on podium',
  'sculpted-step': 'Sculpted setbacks',
};
const CLADDING_LABEL: Opt<typeof CLADDING_STYLES> = {
  'tropical-teak': 'Tropical teak',
  'terracotta-breeze': 'Terracotta breeze-block',
  'raw-concrete': 'Raw concrete',
  'curtain-glass': 'Glass curtain wall',
  'neo-arches': 'Classic arches',
  'biophilic-green': 'Green & leafy',
};
const BALCONY_LABEL: Opt<typeof BALCONY_STYLES> = {
  deep: 'Deep balconies',
  staggered: 'Staggered balconies',
  juliet: 'Juliet rails',
  'brise-soleil': 'Sun-shade louvres',
  none: 'No balconies',
};
const CROWN_LABEL: Opt<typeof CROWN_STYLES> = {
  'illuminated-halo': 'Glowing halo',
  'vertical-fins': 'Vertical fins',
  'thai-pavilion': 'Thai pavilion roof',
  'timber-trellis': 'Timber trellis',
  'stepped-lantern': 'Stepped lantern',
  minimal: 'Simple flat top',
};
const ROOF_LABEL: Opt<typeof ROOF_AMENITIES> = {
  'infinity-pool': 'Infinity pool',
  'rooftop-bar': 'Rooftop bar',
  'sky-forest': 'Sky forest',
  'solar-chillers': 'Solar panels',
  'jogging-loop': 'Jogging track',
  'pickleball-court': 'Pickleball court',
  minimal: 'Plain roof',
};
const WATER_LABEL: Opt<typeof WATER_FEATURES> = {
  'resort-pool': 'Resort pool',
  'lap-pool': 'Lap pool',
  'koi-pond': 'Koi pond',
  'fountain-plaza': 'Fountain plaza',
  none: 'No water feature',
};
const SPORTS_LABEL: Opt<typeof SPORTS_FEATURES> = {
  'pickleball-court': 'Pickleball court',
  'half-basketball': 'Half basketball court',
  'jogging-loop': 'Jogging path',
  'amphitheatre-lawn': 'Amphitheatre lawn',
  'cafe-terrace': 'Café terrace',
  none: 'No sports',
};
const LANDSCAPE_LABEL: Opt<typeof LANDSCAPE_THEMES> = {
  'tropical-palms': 'Tropical palms',
  'zen-courtyard': 'Zen courtyard',
  mediterranean: 'Mediterranean',
  'urban-plaza': 'Urban plaza',
};

/** Unsent prompt and provider/model picks survive closing the panel: module memory only, gone on reload. Never keys. */
const draft: { provider: AiProviderId | null; models: Partial<Record<AiProviderId, string>>; prompt: string } = {
  provider: null,
  models: {},
  prompt: '',
};

type GenState =
  | { kind: 'idle' }
  | { kind: 'running'; started: number; model: string }
  | { kind: 'done'; name: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string };

/** Plain-English reason for a failed generation. Never echoes the key (some providers quote part of it). */
function friendlyAiError(e: unknown, provider: string, apiKey: string): string {
  const err = (e ?? {}) as { message?: unknown; statusCode?: unknown; status?: unknown; name?: unknown };
  const status = Number(err.statusCode ?? err.status) || 0;
  const raw = String(err.message ?? e);
  const msg = (apiKey ? raw.split(apiKey).join('•••') : raw)
    .replace(/\b(sk-[\w-]{4})[\w-]{6,}/g, '$1•••')
    .replace(/\b(AIza)[\w-]{10,}/g, '$1•••');
  if (/not yet wired/i.test(msg)) return 'AI generation isn’t switched on in this build yet. The instant ideas above work without a key.';
  if (status === 401 || status === 403 || /api[ -]?key|x-api-key|unauthori[sz]ed|authentication|permission denied/i.test(msg))
    return `${provider} didn’t accept this API key. Check it was copied in full, or try another provider.`;
  if (status === 429 || /rate limit|quota|credit|billing|insufficient|overloaded/i.test(msg))
    return `${provider} is busy or this key is out of credit. Wait a minute, or check your billing page.`;
  if (status === 404 || /model.*(not found|does not exist|not supported)|unknown model/i.test(msg))
    return 'That model isn’t available for this key. Pick the recommended model and try again.';
  if (/failed to fetch|networkerror|load failed|network request failed|cors/i.test(msg))
    return `Couldn’t reach ${provider}. Check your internet connection (some office networks block AI services).`;
  if (/no object generated|schema|did not match|validation|zod|json|parse/i.test(msg))
    return 'The AI’s answer didn’t fit the building format. Try again, or describe the building more simply.';
  if (err.name === 'TimeoutError' || /timed? ?out/i.test(msg))
    return `${provider} took too long to answer. Try again, or pick a faster model.`;
  if (err.name === 'AbortError' || /abort/i.test(msg)) return 'The request stopped before it finished. Please try again.';
  return `Something went wrong: ${msg.length > 160 ? `${msg.slice(0, 158)}…` : msg}`;
}

function Swatches({ spec }: { spec: CustomBuildingSpec }) {
  return (
    <span className="st-swatches" aria-hidden="true">
      <i style={{ background: spec.facade.primaryHex }} />
      <i style={{ background: spec.facade.accentHex }} />
      <i style={{ background: spec.crown.glowHex }} />
    </span>
  );
}

function Pick<T extends string>(props: {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange(v: T): void;
}) {
  return (
    <label className="field st-field">
      <span>{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map((o) => (
          <option key={o} value={o}>
            {props.labels[o]}
          </option>
        ))}
      </select>
    </label>
  );
}

function Toggle(props: { checked: boolean; onChange(v: boolean): void; children: ReactNode }) {
  return (
    <label className={`st-toggle${props.checked ? ' on' : ''}`}>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      {props.children}
    </label>
  );
}

type Group = 'massing' | 'facade' | 'crown' | 'roof' | 'openArea';

/** Section D: one-click manual tweaks on the active concept, no AI call; the 3D model rebuilds on every change. */
function LiveCustomiser({ spec, onApply }: { spec: CustomBuildingSpec; onApply(s: CustomBuildingSpec): void }) {
  const patch = <G extends Group>(g: G, p: Partial<CustomBuildingSpec[G]>) =>
    onApply({ ...spec, [g]: { ...spec[g], ...p } } as CustomBuildingSpec);
  const green = spec.facade.greenWallEvery;
  return (
    <>
      <div className="st-grid">
        <Pick
          label="Silhouette"
          value={spec.massing.style}
          options={MASSING_STYLES}
          labels={MASSING_LABEL}
          onChange={(style) => patch('massing', { style })}
        />
        <Pick
          label="Cladding"
          value={spec.facade.cladding}
          options={CLADDING_STYLES}
          labels={CLADDING_LABEL}
          onChange={(cladding) => patch('facade', { cladding })}
        />
        <Pick
          label="Balconies"
          value={spec.facade.balcony}
          options={BALCONY_STYLES}
          labels={BALCONY_LABEL}
          onChange={(balcony) => patch('facade', { balcony })}
        />
        <Pick
          label="Crown"
          value={spec.crown.style}
          options={CROWN_STYLES}
          labels={CROWN_LABEL}
          onChange={(style) => patch('crown', { style })}
        />
        <Pick
          label="Rooftop"
          value={spec.roof.amenity}
          options={ROOF_AMENITIES}
          labels={ROOF_LABEL}
          onChange={(amenity) => patch('roof', { amenity })}
        />
        <Pick
          label="Garden water"
          value={spec.openArea.waterFeature}
          options={WATER_FEATURES}
          labels={WATER_LABEL}
          onChange={(waterFeature) => patch('openArea', { waterFeature })}
        />
        <Pick
          label="Garden sports"
          value={spec.openArea.sportsFeature}
          options={SPORTS_FEATURES}
          labels={SPORTS_LABEL}
          onChange={(sportsFeature) => patch('openArea', { sportsFeature })}
        />
        <Pick
          label="Landscape"
          value={spec.openArea.landscape}
          options={LANDSCAPE_THEMES}
          labels={LANDSCAPE_LABEL}
          onChange={(landscape) => patch('openArea', { landscape })}
        />
      </div>
      <div className="st-toggles">
        <Toggle checked={spec.massing.midTowerSkyGarden} onChange={(midTowerSkyGarden) => patch('massing', { midTowerSkyGarden })}>
          Mid-tower sky garden
        </Toggle>
        <Toggle checked={spec.massing.skyBridge} onChange={(skyBridge) => patch('massing', { skyBridge })}>
          Twin-tower sky-bridge
        </Toggle>
        <Toggle checked={green > 0} onChange={(on) => patch('facade', { greenWallEvery: on ? 3 : 0 })}>
          Green walls{green > 0 && <em> every {green} floors</em>}
        </Toggle>
      </div>
    </>
  );
}

/** The ✨ Custom panel. Esc and outside navigation close it through App (it occupies App's single modal slot). */
export function CustomStudioModal(props: CustomStudioProps) {
  const { spec, active, design, plotStatus, site, apiKeys, onApiKeyChange, onApply, onRemove, onClose } = props;
  const titleId = useId();
  const keyId = useId();
  const box = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const phone = useMedia('(max-width: 720px)');

  const [provider, setProvider] = useState<AiProviderId>(() => draft.provider ?? PROVIDERS.find((p) => apiKeys[p.id])?.id ?? 'anthropic');
  const [models, setModels] = useState(draft.models);
  const [prompt, setPrompt] = useState(draft.prompt);
  const [fresh, setFresh] = useState(false);
  const [keyOpen, setKeyOpen] = useState(() => !apiKeys[provider]);
  const [reveal, setReveal] = useState(false);
  const [gen, setGen] = useState<GenState>({ kind: 'idle' });
  const [now, setNow] = useState(0);

  useEffect(() => {
    draft.provider = provider;
    draft.models = models;
    draft.prompt = prompt;
  }, [provider, models, prompt]);

  // Focus moves into the panel and back to the ✨ Custom pill on close; an unfinished AI request is cancelled.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => {
      abortRef.current?.abort();
      prev?.focus?.({ preventScroll: true });
    };
  }, []);

  const running = gen.kind === 'running';
  useEffect(() => {
    if (!running) return;
    setNow(performance.now());
    const t = window.setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(t);
  }, [running]);

  const info = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];
  const key = apiKeys[provider] ?? '';
  const hasKey = key.trim().length > 0;
  const modelPick = models[provider];
  const customModel = modelPick != null && !info.models.some((m) => m.id === modelPick);
  const model = (modelPick ?? info.defaultModel).trim() || info.defaultModel;
  const modelLabel = info.models.find((m) => m.id === model)?.label.replace(/ \(.*\)$/, '') ?? model;
  const canRefine = active && !!spec;
  const refining = canRefine && !fresh;
  const showKeyForm = keyOpen || !hasKey;

  /** Stop an AI request in flight; `quiet` when something else (a preset) replaces it. */
  const cancel = (quiet = false) => {
    const c = abortRef.current;
    if (!c) return;
    abortRef.current = null;
    c.abort();
    setGen(quiet ? { kind: 'idle' } : { kind: 'cancelled' });
  };

  const applyPreset = (s: CustomBuildingSpec) => {
    cancel(true);
    if (gen.kind === 'error' || gen.kind === 'cancelled') setGen({ kind: 'idle' });
    onApply(s);
    if (phone) onClose(); // the sheet covers the plot on a phone: show the building right away
  };

  const addChip = (chip: string) => {
    setPrompt((p) => {
      const t = p.trim();
      if (!t) return chip;
      if (t.toLowerCase().includes(chip.toLowerCase())) return p;
      return `${t.replace(/[.,;:\s]+$/, '')}. ${chip}`;
    });
    promptRef.current?.focus();
  };

  const pickProvider = (id: AiProviderId) => {
    setProvider(id);
    setReveal(false);
    if (!apiKeys[id]?.trim()) setKeyOpen(true);
  };

  const generate = async () => {
    if (running) return;
    const text = prompt.trim();
    if (!text) {
      setGen({ kind: 'error', message: 'Describe the building first, or tap one of the ideas under the box.' });
      promptRef.current?.focus();
      return;
    }
    if (!site) {
      setGen({
        kind: 'error',
        message:
          plotStatus === 'ready'
            ? 'Still reading this plot’s roads and rules. Try again in a moment.'
            : 'Pick a sample site or draw your land in zone ย.7 first, so the AI can fit the design to real rules.',
      });
      return;
    }
    if (!hasKey) {
      setKeyOpen(true);
      setGen({ kind: 'error', message: `Add your ${info.label} API key below to use AI, or tap an instant idea above (no key needed).` });
      requestAnimationFrame(() => keyRef.current?.focus());
      return;
    }
    // Cancel and unmount abort `ctrl` and own the status from then on; a late answer is never applied.
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const apiKey = key.trim();
    setGen({ kind: 'running', started: performance.now(), model: modelLabel });
    try {
      let client: typeof import('../ai/client');
      try {
        client = await import('../ai/client');
      } catch {
        if (!ctrl.signal.aborted)
          setGen({ kind: 'error', message: 'Couldn’t load the AI module. Check your internet connection and try again.' });
        return;
      }
      if (ctrl.signal.aborted) return;
      const next = await client.generateCustomBuildingSpec({
        provider,
        apiKey,
        model,
        prompt: text,
        site,
        previousSpec: refining ? spec : null,
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      onApply(next);
      setGen({ kind: 'done', name: next.name });
      setPrompt('');
      setFresh(false);
      setKeyOpen(false);
      if (phone) onClose();
    } catch (e) {
      if (!ctrl.signal.aborted) setGen({ kind: 'error', message: friendlyAiError(e, info.label, apiKey) });
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  };

  const secs = running ? Math.max(0, Math.round((now - gen.started) / 1000)) : 0;
  const badge = design ? designBadge(design) : null;

  return (
    <div ref={box} className="studio glass" role="dialog" aria-modal="false" aria-labelledby={titleId} tabIndex={-1}>
      <header className="modal-head studio-head">
        <span className="studio-mark" aria-hidden="true">
          <IconSparkles size={18} />
        </span>
        <div className="modal-titles">
          <h2 id={titleId}>Custom Building Studio</h2>
          <p>Pick an idea or describe your own. Bangkok ย.7 rules are still checked automatically.</p>
        </div>
        <button className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <IconClose />
        </button>
      </header>

      <div className="modal-body studio-body">
        {plotStatus !== 'ready' && (
          <p className="callout warn st-note">
            {plotStatus === 'none'
              ? 'Pick a sample site or draw your land first. Your custom building appears on it in 3D.'
              : 'This plot is outside zone ย.7, so custom designs can’t be checked here. Try one of the sample sites.'}
          </p>
        )}

        {/* D · the current custom concept: live customiser, or a resume card when it is saved but off the map */}
        {spec && active && (
          <section className="st-sec st-current" aria-label="Your custom design">
            <div className="st-cur-head">
              <Swatches spec={spec} />
              <div className="st-cur-titles">
                <b>{spec.name}</b>
                <small>
                  {BASIS[spec.legalBasis]} rules
                  {design ? ` · ${designKpiLine(design, spec.legalBasis)}` : ''}
                </small>
              </div>
              {badge && (
                <span className={`pill-badge ${badge.tone}`} title={badge.title}>
                  {badge.text}
                </span>
              )}
            </div>
            {spec.rationale && <p className="st-why">“{spec.rationale}”</p>}
            <div className="st-h">
              Customize live <span>No AI needed · the 3D model updates as you click</span>
            </div>
            <LiveCustomiser spec={spec} onApply={onApply} />
            <div className="st-cur-actions">
              <button className="btn sm danger" onClick={onRemove} title="Back to the standard concepts (your design stays saved here)">
                <IconTrash /> Remove custom design
              </button>
            </div>
          </section>
        )}
        {spec && !active && (
          <section className="st-sec st-current saved" aria-label="Your saved custom design">
            <div className="st-cur-head">
              <Swatches spec={spec} />
              <div className="st-cur-titles">
                <b>{spec.name}</b>
                <small>Saved · {BASIS[spec.legalBasis]} rules · not on the map</small>
              </div>
              <button className="btn sm st-go" onClick={() => applyPreset(spec)}>
                <IconSparkles size={14} /> Show on map
              </button>
            </div>
          </section>
        )}

        {/* A · instant presets, no key needed */}
        <section className="st-sec" aria-labelledby={`${titleId}-ideas`}>
          <div className="st-h" id={`${titleId}-ideas`}>
            Instant ideas <span>No API key needed · 1 click puts it on your plot</span>
          </div>
          <div className="st-presets">
            {CUSTOM_PRESETS.map((p) => {
              const on = active && spec?.name === p.spec.name;
              return (
                <button
                  key={p.id}
                  className={`st-preset${on ? ' on' : ''}`}
                  aria-pressed={on}
                  title={p.prompt}
                  onClick={() => applyPreset(p.spec)}
                >
                  <span className="st-preset-top">
                    <Swatches spec={p.spec} />
                    <span className="st-basis">{BASIS[p.spec.legalBasis]} rules</span>
                  </span>
                  <b>{p.spec.name}</b>
                  <span className="st-tagline">{p.spec.tagline}</span>
                  {on && (
                    <span className="st-on">
                      <IconCheck /> On your plot
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* B · describe or refine with AI */}
        <section className="st-sec" aria-labelledby={`${titleId}-ai`}>
          <div className="st-h" id={`${titleId}-ai`}>
            Describe your building <span>AI drafts the design · Bangkok rules still apply</span>
          </div>
          <textarea
            ref={promptRef}
            className="st-prompt"
            rows={3}
            maxLength={800}
            value={prompt}
            placeholder={
              refining
                ? `What should change in “${spec?.name}”? e.g. deeper balconies, a rooftop pool, 12 floors max…`
                : 'Describe the building you imagine — floors, look, balconies, rooftop, or what goes in the garden…'
            }
            aria-label="Describe the building you imagine"
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void generate();
              }
            }}
          />
          <div className="st-chips">
            {PROMPT_CHIPS.map((c) => (
              <button key={c} className="chip" onClick={() => addChip(c)}>
                + {c}
              </button>
            ))}
          </div>
          {canRefine && (
            <div className="seg st-mode" role="radiogroup" aria-label="What the AI should do">
              <button role="radio" aria-checked={!fresh} className={!fresh ? 'on' : ''} onClick={() => setFresh(false)}>
                Tweak “{spec.name}”
              </button>
              <button role="radio" aria-checked={fresh} className={fresh ? 'on' : ''} onClick={() => setFresh(true)}>
                Start fresh
              </button>
            </div>
          )}
          <div className="st-gen">
            <button className="btn st-go" disabled={running} onClick={() => void generate()}>
              {running ? <span className="spinner" aria-hidden="true" /> : <IconSparkles />}
              {running ? 'Designing…' : refining ? 'Refine current building' : 'Generate building'}
            </button>
            {running && (
              <button className="btn" onClick={() => cancel()}>
                Cancel
              </button>
            )}
          </div>
          <div className="st-status" role="status" aria-live="polite">
            {gen.kind === 'running' && (
              <p className="muted small">
                Designing with {gen.model} · {secs} s. This usually takes 10–40 s; the rules check runs as soon as it lands.
              </p>
            )}
            {gen.kind === 'done' && (
              <p className="st-ok">
                <IconCheck /> “{gen.name}” is on your plot. Describe any change and press Refine.
              </p>
            )}
            {gen.kind === 'cancelled' && <p className="muted small">Cancelled. Nothing was changed.</p>}
            {gen.kind === 'error' && <p className="callout bad">{gen.message}</p>}
          </div>
        </section>

        {/* C · provider, model and the memory-only key */}
        <section className="st-sec st-ai" aria-label="AI provider and key">
          {!showKeyForm ? (
            <div className="st-key-summary">
              <IconLock />
              <span>
                <b>{info.label}</b> · {modelLabel} · key in memory only
              </span>
              <button className="btn sm ghost" onClick={() => setKeyOpen(true)}>
                Change
              </button>
              <button className="btn sm ghost" onClick={() => onApiKeyChange(provider, '')}>
                Clear key
              </button>
            </div>
          ) : (
            <form className="st-key-form" autoComplete="off" onSubmit={(e) => e.preventDefault()}>
              <div className="st-h">
                AI provider <span>Use your own key · pay your provider directly</span>
              </div>
              <div className="seg st-providers" role="radiogroup" aria-label="AI provider">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={provider === p.id}
                    className={provider === p.id ? 'on' : ''}
                    onClick={() => pickProvider(p.id)}
                  >
                    {p.label}
                    {apiKeys[p.id]?.trim() && <i className="st-key-dot" role="img" aria-label="key entered" />}
                  </button>
                ))}
              </div>
              <div className="st-ai-grid">
                <label className="field">
                  <span>Model</span>
                  <select
                    value={customModel ? CUSTOM_MODEL : model}
                    onChange={(e) => setModels((m) => ({ ...m, [provider]: e.target.value === CUSTOM_MODEL ? '' : e.target.value }))}
                  >
                    {info.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                    <option value={CUSTOM_MODEL}>Other model id…</option>
                  </select>
                </label>
                {customModel && (
                  <label className="field">
                    <span>Model id</span>
                    <input
                      value={modelPick ?? ''}
                      placeholder={info.defaultModel}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => setModels((m) => ({ ...m, [provider]: e.target.value }))}
                    />
                  </label>
                )}
                <div className="field st-key-field">
                  <label htmlFor={keyId}>{info.label} API key</label>
                  <div className="st-key-row">
                    <input
                      ref={keyRef}
                      id={keyId}
                      type={reveal ? 'text' : 'password'}
                      value={key}
                      placeholder={info.keyPlaceholder}
                      autoComplete="off"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      data-1p-ignore=""
                      data-lpignore="true"
                      onChange={(e) => onApiKeyChange(provider, e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon-btn sm"
                      aria-label={reveal ? 'Hide key' : 'Show key'}
                      aria-pressed={reveal}
                      title={reveal ? 'Hide key' : 'Show key'}
                      onClick={() => setReveal((v) => !v)}
                    >
                      <IconEye />
                    </button>
                  </div>
                  <em>
                    {info.keyHint} ·{' '}
                    <a href={KEY_URL[provider]} target="_blank" rel="noreferrer noopener">
                      get a key
                    </a>
                  </em>
                </div>
              </div>
              <div className="st-privacy">
                <IconLock />
                <span>
                  <b>Memory only</b> — your key stays in this browser tab, is sent directly to the provider, and disappears when you close
                  or reload the page.
                </span>
                {hasKey && (
                  <span className="st-privacy-acts">
                    <button type="button" className="btn sm" onClick={() => onApiKeyChange(provider, '')}>
                      Clear key
                    </button>
                    <button type="button" className="btn sm" onClick={() => setKeyOpen(false)}>
                      Done
                    </button>
                  </span>
                )}
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
