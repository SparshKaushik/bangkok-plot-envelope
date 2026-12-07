// Compact, agentic Custom Building popover.
// The user describes what they want; the model uses live tool calls to create or incrementally refine the 3D building,
// showing each step as it happens and ending with a short summary. ArchitectBot is the assistant's face; a Thinking Orb
// ("shaping") marks the live step. Conversation history stays in module memory across popover open/close (never keys,
// never persisted to disk).
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ModelMessage } from 'ai';
import { ThinkingOrb } from 'thinking-orbs';
import type { AgentToolEvent, DesignFeedback, SiteBriefContext } from '../ai/client';
import { findModel, findProvider, type AiProviderId } from '../ai/models';
import type { CustomBuildingSpec } from '../engine/customSpec';
import type { Design } from '../engine/designs';
import { ArchitectBot } from './ArchitectBot';
import { designBadge, designKpiLine } from './DesignsCard';
import { IconArrowUp, IconCheck, IconChevron, IconClose, IconKey, IconNewChat, IconStop, IconTrash } from './icons';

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

/** Module-level conversation memory (survives closing/reopening the popover; cleared on reload or New chat). */
const chatStore: { entries: ChatEntry[]; history: ModelMessage[]; draft: string; seq: number } = {
  entries: [],
  history: [],
  draft: '',
  seq: 0,
};

const MAX_INPUT_PX = 132;

/** The page theme for the orb's ink: satellite keeps the dark HUD, so it resolves to dark too. */
function useDocTheme(): 'dark' | 'light' {
  const read = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const [theme, setTheme] = useState<'dark' | 'light'>(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return theme;
}

export function CustomStudioModal(props: CustomStudioProps) {
  const { spec, active, design, plotStatus, site, modelId, apiKeys, onOpenKeys, onApply, evaluateSpec, onRemove, onClose } = props;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const specRef = useRef<CustomBuildingSpec | null>(spec);
  specRef.current = spec;
  const theme = useDocTheme();

  const [entries, setEntries] = useState<ChatEntry[]>(() => chatStore.entries);
  const [prompt, setPrompt] = useState(() => chatStore.draft);
  const [running, setRunning] = useState(false);
  const [liveTools, setLiveTools] = useState<AgentToolEvent[]>([]);

  const model = findModel(modelId);
  const provider = findProvider(model.provider);
  const apiKey = apiKeys[model.provider] ?? '';
  const hasKey = apiKey.trim().length > 0;
  const canSend = prompt.trim().length > 0 && !running;

  useEffect(() => {
    chatStore.draft = prompt;
  }, [prompt]);

  // prompt-bar ergonomics: the textarea grows with its content up to a cap, then scrolls
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_PX)}px`;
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
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };

  const badge = design ? designBadge(design) : null;
  const kpi = design && spec ? designKpiLine(design, spec.legalBasis) : null;
  const empty = entries.length === 0 && !running;

  return (
    <section className="float-card glass custom-pop" role="dialog" aria-label="Custom building assistant">
      <header className="cp-head">
        {!empty && (
          <span className="cp-avatar">
            <ArchitectBot size={26} state={running ? 'shaping' : 'idle'} />
          </span>
        )}
        <span className="cp-title">
          <b>Custom AI</b>
          <small>{running ? 'Shaping your building…' : 'Massing agent · Bangkok ย.7'}</small>
        </span>
        <div className="cp-head-acts">
          {entries.length > 0 && (
            <button type="button" className="icon-btn cp-icon" title="New conversation" aria-label="New conversation" onClick={resetChat}>
              <IconNewChat />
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

      <div className={`cp-feed${empty ? ' is-empty' : ''}`} ref={feedRef}>
        {empty ? (
          <div className="cp-empty">
            <ArchitectBot size={56} />
            <div className="cp-empty-text">
              <b>{active && spec ? `Refine ${spec.name}` : 'What should we build here?'}</b>
              <p>Describe a building or a change. I edit the 3D massing live and keep it inside the ย.7 rules.</p>
            </div>
            {site && (
              <div className="cp-facts" aria-label="Plot facts">
                <span className="tnum">{Math.round(site.areaM2).toLocaleString('en-US')} m²</span>
                <span className="tnum">FAR {site.farCap}:1</span>
                <span>{site.highRiseAvailable ? 'High-rise OK' : site.midRiseAvailable ? 'Mid-rise ≤ 23 m' : 'Low-rise'}</span>
              </div>
            )}
          </div>
        ) : (
          <>
            {entries.map((m) => (
              <div key={m.id} className={`cp-msg ${m.role}`}>
                {m.role === 'assistant' && (
                  <span className="cp-msg-mark" aria-hidden="true">
                    <ArchitectBot size={18} track={false} />
                  </span>
                )}
                <div className="cp-msg-body">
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
              </div>
            ))}
            {running && (
              <div className="cp-msg assistant live" role="status" aria-live="polite">
                <span className="cp-msg-mark orb">
                  <ThinkingOrb state="shaping" size={20} theme={theme} aria-hidden="true" />
                </span>
                <div className="cp-msg-body">
                  <span className="cp-thinking">
                    {liveTools.some((t) => t.status === 'running') ? 'Updating the 3D model…' : `${model.shortLabel} is shaping…`}
                  </span>
                  {liveTools.length > 0 && (
                    <div className="cp-tools">
                      {liveTools.map((t) => (
                        <span key={t.id} className={`cp-tool ${t.status}`}>
                          {t.status === 'running' ? <i className="cp-tool-pulse" aria-hidden="true" /> : <IconCheck />} {t.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <form className="pb-wrap" onSubmit={onSubmit} autoComplete="off">
        {!hasKey && (
          <button type="button" className="pb-notice" onClick={onOpenKeys}>
            <IconKey size={12} />
            <span>
              Add your {provider.keyLabel} to chat with {model.shortLabel}
            </span>
            <em>Set key</em>
          </button>
        )}
        <div className={`pb${running ? ' busy' : ''}`}>
          <label className="sr-only" htmlFor="cp-prompt">
            Message the Custom AI
          </label>
          <textarea
            id="cp-prompt"
            ref={inputRef}
            className="pb-input"
            rows={1}
            value={prompt}
            placeholder={active && spec ? `Ask for a change to ${spec.name}…` : 'Describe a building for this plot…'}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="pb-bar">
            <button
              type="button"
              className={`pb-chip${hasKey ? ' ready' : ''}`}
              title="Change model or API keys"
              aria-label={`Model: ${model.label}${hasKey ? '' : ' (no key yet)'}. Change model or API keys`}
              onClick={onOpenKeys}
            >
              <i className={`pb-dot${hasKey ? ' on' : ''}`} aria-hidden="true" />
              <span>{model.shortLabel}</span>
              <IconChevron />
            </button>
            <span className="pb-hint" aria-hidden="true">
              <kbd>↵</kbd> send · <kbd>⇧</kbd>
              <kbd>↵</kbd> new line
            </span>
            {running ? (
              <button type="button" className="pb-send stop" onClick={stop} aria-label="Stop" title="Stop">
                <IconStop />
              </button>
            ) : (
              <button
                type="submit"
                className={`pb-send${canSend ? ' ready' : ''}`}
                disabled={!canSend}
                aria-label="Send"
                title={hasKey ? 'Send (Enter)' : 'Add an API key first'}
              >
                <IconArrowUp />
              </button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
