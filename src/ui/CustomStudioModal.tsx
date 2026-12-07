// Compact, agentic Custom Building popover.
// The user types what they want (or clicks a zero-key starter idea); the model uses live tool calls to create
// or incrementally refine the 3D building while showing each step live and ending with a short summary message.
// Conversation history stays in module memory across popover open/close (never keys, never persisted to disk).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ModelMessage } from 'ai';
import type { AgentToolEvent, DesignFeedback, SiteBriefContext } from '../ai/client';
import { findModel, findProvider, type AiProviderId } from '../ai/models';
import { CUSTOM_PRESETS, type CustomBuildingSpec } from '../engine/customSpec';
import type { Design } from '../engine/designs';
import { designBadge, designKpiLine } from './DesignsCard';
import { IconCheck, IconClose, IconKey, IconSend, IconSparkles, IconTrash } from './icons';

export interface CustomStudioProps {
  spec: CustomBuildingSpec | null;
  active: boolean;
  design: Design | null;
  plotStatus: 'none' | 'unsupported' | 'ready';
  site: SiteBriefContext | null;
  modelId: string;
  apiKeys: Record<AiProviderId, string>;
  onOpenKeys(): void;
  onApply(spec: CustomBuildingSpec): void;
  evaluateSpec(spec: CustomBuildingSpec): DesignFeedback | null;
  onRemove(): void;
  onClose(): void;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  tools?: AgentToolEvent[];
}

/** Module-level conversation memory (survives closing/reopening the popover; cleared on reload or Reset). */
const chatStore: { entries: ChatEntry[]; history: ModelMessage[]; draft: string; seq: number } = {
  entries: [],
  history: [],
  draft: '',
  seq: 0,
};

const SHORT_PRESET_LABEL: Record<string, string> = {
  'tropical-resort': 'Tropical Resort',
  'biophilic-bridge': 'Sky-Bridge',
  'coliving-lofts': 'Micro-Lofts',
  'signature-hq': 'Glass HQ',
};

export function CustomStudioModal(props: CustomStudioProps) {
  const { spec, active, design, plotStatus, site, modelId, apiKeys, onOpenKeys, onApply, evaluateSpec, onRemove, onClose } = props;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const specRef = useRef<CustomBuildingSpec | null>(spec);
  specRef.current = spec;

  const [entries, setEntries] = useState<ChatEntry[]>(() => chatStore.entries);
  const [prompt, setPrompt] = useState(() => chatStore.draft);
  const [running, setRunning] = useState(false);
  const [liveTools, setLiveTools] = useState<AgentToolEvent[]>([]);

  const model = findModel(modelId);
  const provider = findProvider(model.provider);
  const apiKey = apiKeys[model.provider] ?? '';
  const hasKey = apiKey.trim().length > 0;

  useEffect(() => {
    chatStore.draft = prompt;
  }, [prompt]);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, liveTools, running]);

  const commitEntries = (next: ChatEntry[]) => {
    chatStore.entries = next;
    setEntries(next);
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setLiveTools([]);
  };

  const resetChat = () => {
    stop();
    chatStore.entries = [];
    chatStore.history = [];
    setEntries([]);
  };

  const pickPreset = (presetSpec: CustomBuildingSpec) => {
    stop();
    onApply(presetSpec);
    const next: ChatEntry[] = [
      ...chatStore.entries,
      {
        id: `m-${++chatStore.seq}`,
        role: 'assistant',
        text: `Loaded ${presetSpec.name}. Ask me to tweak floors, facade, roof, or garden anytime.`,
      },
    ];
    commitEntries(next);
    inputRef.current?.focus();
  };

  const send = async () => {
    if (running) return;
    const text = prompt.trim();
    if (!text) return;

    if (!site) {
      commitEntries([
        ...chatStore.entries,
        {
          id: `m-${++chatStore.seq}`,
          role: 'error',
          text:
            plotStatus === 'ready'
              ? 'Still reading this plot’s roads and rules — try again in a second.'
              : 'Pick a sample site or draw a plot in zone ย.7 first.',
        },
      ]);
      return;
    }

    if (!hasKey) {
      onOpenKeys();
      return;
    }

    const userEntry: ChatEntry = { id: `m-${++chatStore.seq}`, role: 'user', text };
    commitEntries([...chatStore.entries, userEntry]);
    setPrompt('');
    setRunning(true);
    setLiveTools([]);

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const stepTools: AgentToolEvent[] = [];

    try {
      const { runBuildingAgent } = await import('../ai/client');
      const res = await runBuildingAgent({
        modelId: model.id,
        apiKey,
        prompt: text,
        site,
        currentSpec: active ? specRef.current : null,
        history: chatStore.history,
        onSpecUpdate: (nextSpec) => {
          if (ctrl.signal.aborted) return;
          specRef.current = nextSpec;
          onApply(nextSpec);
        },
        evaluateSpec,
        onToolEvent: (ev) => {
          if (ctrl.signal.aborted) return;
          const idx = stepTools.findIndex((t) => t.id === ev.id);
          if (idx >= 0) stepTools[idx] = ev;
          else stepTools.push(ev);
          setLiveTools([...stepTools]);
        },
        signal: ctrl.signal,
      });

      if (abortRef.current !== ctrl) return;
      abortRef.current = null;
      chatStore.history = res.messages;
      commitEntries([
        ...chatStore.entries,
        {
          id: `m-${++chatStore.seq}`,
          role: 'assistant',
          text: res.reply,
          tools: res.toolEvents.length ? res.toolEvents : undefined,
        },
      ]);
    } catch (e) {
      if (abortRef.current !== ctrl) return;
      abortRef.current = null;
      const err = e as { name?: string; message?: string };
      if (err?.name === 'AbortError') {
        commitEntries([
          ...chatStore.entries,
          { id: `m-${++chatStore.seq}`, role: 'assistant', text: 'Stopped.', tools: stepTools.length ? [...stepTools] : undefined },
        ]);
      } else {
        let msg = err?.message || `Couldn't reach ${provider.label}.`;
        try {
          const { formatAiError } = await import('../ai/client');
          msg = formatAiError(e, model.provider, apiKey);
        } catch {
          /* keep fallback */
        }
        commitEntries([...chatStore.entries, { id: `m-${++chatStore.seq}`, role: 'error', text: msg }]);
      }
    } finally {
      setRunning(false);
      setLiveTools([]);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const badge = design ? designBadge(design) : null;
  const kpi = design && spec ? designKpiLine(design, spec.legalBasis) : null;

  return (
    <section className="float-card glass custom-pop" role="dialog" aria-label="Custom building assistant">
      <header className="cp-head">
        <span className="cp-title">
          <IconSparkles size={14} />
          <b>Custom AI</b>
        </span>
        <button
          type="button"
          className={`cp-model-btn${hasKey ? ' ready' : ''}`}
          title="Change model or API keys"
          onClick={onOpenKeys}
        >
          <IconKey size={12} />
          <span>{model.shortLabel}</span>
          <i className={`cp-dot${hasKey ? ' on' : ''}`} aria-hidden="true" />
        </button>
        <div className="cp-head-acts">
          {entries.length > 0 && (
            <button type="button" className="icon-btn cp-icon" title="New conversation" aria-label="New conversation" onClick={resetChat}>
              New
            </button>
          )}
          {active && spec && (
            <button
              type="button"
              className="icon-btn cp-icon"
              title="Remove custom building from map"
              aria-label="Remove custom building"
              onClick={onRemove}
            >
              <IconTrash />
            </button>
          )}
          <button type="button" className="icon-btn cp-icon" title="Close (Esc)" aria-label="Close" onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>
      </header>

      {active && spec && (
        <div className="cp-active">
          <span className="cp-active-name">{spec.name}</span>
          {kpi && <span className="cp-active-kpi">{kpi}</span>}
          {badge && <span className={`pill-badge ${badge.tone}`}>{badge.text}</span>}
        </div>
      )}

      <div className="cp-feed" ref={feedRef}>
        {entries.length === 0 && !running ? (
          <div className="cp-empty">
            <p>Describe what to build or change — updates live in 3D under Bangkok ย.7 rules.</p>
            <div className="cp-presets" aria-label="Zero-key starter ideas">
              {CUSTOM_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`chip${active && spec?.name === p.spec.name ? ' on' : ''}`}
                  title={`${p.spec.name}: ${p.spec.tagline}`}
                  onClick={() => pickPreset(p.spec)}
                >
                  {SHORT_PRESET_LABEL[p.id] ?? p.spec.name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {entries.map((m) => (
              <div key={m.id} className={`cp-msg ${m.role}`}>
                {m.tools && m.tools.length > 0 && (
                  <div className="cp-tools">
                    {m.tools.map((t) => (
                      <span key={t.id} className="cp-tool done">
                        <IconCheck /> {t.label}
                      </span>
                    ))}
                  </div>
                )}
                <p>{m.text}</p>
              </div>
            ))}
            {running && (
              <div className="cp-msg assistant live" role="status" aria-live="polite">
                {liveTools.length > 0 ? (
                  <div className="cp-tools">
                    {liveTools.map((t) => (
                      <span key={t.id} className={`cp-tool ${t.status}`}>
                        {t.status === 'running' ? <span className="spinner sm" aria-hidden="true" /> : <IconCheck />} {t.label}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="cp-thinking">
                    <span className="spinner sm" aria-hidden="true" /> {model.shortLabel} is working…
                  </span>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {!hasKey && (
        <button type="button" className="cp-key-banner" onClick={onOpenKeys}>
          <IconKey size={12} />
          <span>Add your {provider.keyLabel} to chat with {model.shortLabel}</span>
          <em>Set key →</em>
        </button>
      )}

      <div className="cp-input-row">
        <textarea
          ref={inputRef}
          className="cp-input"
          rows={2}
          value={prompt}
          disabled={running}
          placeholder={
            active && spec
              ? `Ask for a refinement to ${spec.name}…`
              : 'e.g. Tropical teak resort with koi pond & rooftop bar…'
          }
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {running ? (
          <button type="button" className="btn sm cp-stop" onClick={stop} title="Stop">
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="btn cp-send"
            disabled={!prompt.trim()}
            aria-label="Send"
            title={hasKey ? 'Send (Enter)' : 'Add API key first'}
            onClick={() => void send()}
          >
            <IconSend size={14} />
          </button>
        )}
      </div>
    </section>
  );
}
