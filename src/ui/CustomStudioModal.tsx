// Compact, agentic Custom Building popover.
// The user describes what they want; the model uses live tool calls to create or incrementally refine the 3D building,
// showing each step as it happens and ending with a short summary. ArchitectBot is the assistant's face; a Thinking Orb
// ("shaping") marks the live step. Conversation history stays in module memory across popover open/close (never keys,
// never persisted to disk).
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ModelMessage } from 'ai';
import { ThinkingOrb } from 'thinking-orbs';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, KeyRoundIcon, MessageSquarePlusIcon, SquareIcon, Trash2Icon, XIcon } from 'lucide-react';
import type { AgentToolEvent, DesignFeedback, SiteBriefContext } from '../ai/client';
import { AI_MODELS, AI_PROVIDERS, findModel, findProvider, type AiProviderId } from '../ai/models';
import type { CustomBuildingSpec } from '../engine/customSpec';
import type { Design } from '../engine/designs';
import { ArchitectBot } from './ArchitectBot';
import { designBadge, designKpiLine } from './DesignsCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

export interface CustomStudioProps {
  spec: CustomBuildingSpec | null;
  active: boolean;
  design: Design | null;
  plotStatus: 'none' | 'unsupported' | 'ready';
  site: SiteBriefContext | null;
  modelId: string;
  apiKeys: Record<AiProviderId, string>;
  onModelChange(modelId: string): void;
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

const headIcon = 'relative size-[30px] [&_svg:not([class*=size-])]:size-[15px]';
const sendBtn = cn(
  'ml-0.5 size-[30px] border-0 shadow-[0_1px_2px_rgba(0,0,0,.3)] hover:not-disabled:opacity-86 active:not-disabled:translate-y-0 active:not-disabled:scale-[.93] max-[720px]:ml-auto',
  'disabled:border-0 disabled:bg-surface-3 disabled:text-faint disabled:opacity-100 disabled:shadow-none',
);

/**
 * The prompt bar's model pill (`● Sonnet 5.5 ▾`) and its popover: the five models grouped by provider, a check on the
 * selected one, an emerald dot where that provider's key is already in memory, and an `API keys…` footer item that opens
 * the keys dialog. Picking a model switches immediately and closes the popover. Arrow keys move through the items.
 */
function ModelSelect({
  modelId,
  apiKeys,
  onModelChange,
  onOpenKeys,
}: {
  modelId: string;
  apiKeys: Record<AiProviderId, string>;
  onModelChange(modelId: string): void;
  onOpenKeys(): void;
}) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  /** Set when the footer item hands off to the keys dialog, so closing doesn't pull focus back to the pill. */
  const toKeys = useRef(false);
  const model = findModel(modelId);
  const hasKey = apiKeys[model.provider].trim().length > 0;
  const keyCount = AI_PROVIDERS.filter((p) => apiKeys[p.id].trim().length > 0).length;

  const items = () => Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => (e.preventDefault(), all[(n + all.length) % all.length]?.focus());
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
  };
  const item =
    'h-8 w-full justify-start gap-2 rounded-lg border-0 px-2 text-[13px] font-medium text-ink-2 hover:not-disabled:bg-secondary hover:not-disabled:text-foreground focus-visible:bg-secondary focus-visible:text-foreground focus-visible:outline-none active:not-disabled:translate-y-0';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 border-border pr-2 pl-2.5 font-medium text-muted-foreground hover:not-disabled:text-foreground data-[state=open]:border-line-2 data-[state=open]:bg-secondary data-[state=open]:text-foreground [&_svg]:opacity-70"
          title="Choose the AI model"
          aria-label={`Model: ${model.label}${hasKey ? '' : ' (no key yet)'}. Choose model`}
        >
          <i
            aria-hidden="true"
            className={cn('size-1.5 shrink-0 rounded-full', hasKey ? 'bg-emerald shadow-[0_0_6px_var(--emerald)]' : 'bg-faint')}
          />
          <span>{model.shortLabel}</span>
          <ChevronDownIcon className={cn('size-3 transition-transform duration-150', open && 'rotate-180')} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-[248px] p-1"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (toKeys.current) e.preventDefault();
          toKeys.current = false;
        }}
      >
        <div ref={listRef} role="menu" aria-label="AI model" onKeyDown={onKeyDown}>
          {AI_PROVIDERS.map((p, gi) => {
            const ready = apiKeys[p.id].trim().length > 0;
            return (
              <div key={p.id} role="group" aria-labelledby={`ms-${p.id}`}>
                {gi > 0 && <Separator className="my-1" />}
                <div className="flex items-center justify-between px-2 pt-1.5 pb-1">
                  <span id={`ms-${p.id}`} className="text-[10.5px] font-semibold tracking-[.09em] text-muted-foreground uppercase">
                    {p.label}
                  </span>
                  <span className={cn('inline-flex items-center gap-1 text-[10.5px] font-medium', ready ? 'text-ok' : 'text-faint')}>
                    <i
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 rounded-full',
                        ready ? 'bg-emerald shadow-[0_0_5px_var(--emerald)]' : 'border border-solid border-line-3',
                      )}
                    />
                    {ready ? 'Key set' : 'No key'}
                  </span>
                </div>
                {AI_MODELS.filter((m) => m.provider === p.id).map((m) => {
                  const on = m.id === model.id;
                  return (
                    <Button
                      key={m.id}
                      variant="ghost"
                      role="menuitemradio"
                      aria-checked={on}
                      tabIndex={on ? 0 : -1}
                      className={cn(item, on && 'text-foreground')}
                      onClick={() => {
                        onModelChange(m.id);
                        setOpen(false);
                      }}
                    >
                      <i
                        aria-hidden="true"
                        className={cn('size-1.5 shrink-0 rounded-full', ready ? 'bg-emerald' : 'border border-solid border-line-3')}
                      />
                      <span className="flex-1 text-left">{m.shortLabel}</span>
                      {on && <CheckIcon className="size-3.5 text-foreground" />}
                    </Button>
                  );
                })}
              </div>
            );
          })}
          <Separator className="my-1" />
          <Button
            variant="ghost"
            role="menuitem"
            tabIndex={-1}
            className={item}
            onClick={() => {
              toKeys.current = true;
              setOpen(false);
              onOpenKeys();
            }}
          >
            <KeyRoundIcon className="size-3.5 text-ai" />
            <span className="flex-1 text-left">API keys…</span>
            <Badge variant={keyCount ? 'success' : 'outline'} className="px-1.5 text-[10px]">
              {keyCount}/{AI_PROVIDERS.length} set
            </Badge>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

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
  const { spec, active, design, plotStatus, site, modelId, apiKeys, onModelChange, onOpenKeys, onApply, evaluateSpec, onRemove, onClose } =
    props;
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
          <Button
            variant="ghost"
            size="icon"
            className={headIcon}
            title={`API keys · ${hasKey ? `${provider.label} key set` : `add your ${provider.keyLabel}`}`}
            aria-label={`API keys${hasKey ? '' : ` (no ${provider.label} key yet)`}`}
            onClick={onOpenKeys}
          >
            <KeyRoundIcon />
            <i
              aria-hidden="true"
              className={cn(
                'absolute top-[7px] right-[6px] size-[5px] rounded-full',
                hasKey ? 'bg-emerald shadow-[0_0_5px_var(--emerald)]' : 'bg-ai shadow-[0_0_5px_var(--ai-glow)]',
              )}
            />
          </Button>
          {entries.length > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className={headIcon}
              title="New conversation"
              aria-label="New conversation"
              onClick={resetChat}
            >
              <MessageSquarePlusIcon />
            </Button>
          )}
          {active && spec && (
            <Button
              variant="ghost"
              size="icon"
              className={headIcon}
              title="Remove custom building from map"
              aria-label="Remove custom building"
              onClick={onRemove}
            >
              <Trash2Icon />
            </Button>
          )}
          <Button variant="ghost" size="icon" className={headIcon} title="Close (Esc)" aria-label="Close" onClick={onClose}>
            <XIcon />
          </Button>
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
                          <CheckIcon /> {t.label}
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
                          {t.status === 'running' ? <i className="cp-tool-pulse" aria-hidden="true" /> : <CheckIcon />} {t.label}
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
          <Button
            variant="ai"
            className="h-auto w-full justify-start gap-[7px] rounded-xl border-dashed px-2.5 py-[7px] text-left text-[11.5px] leading-[1.35] font-normal text-ink-2 hover:not-disabled:border-solid hover:not-disabled:bg-ai-soft hover:not-disabled:text-foreground"
            onClick={onOpenKeys}
          >
            <KeyRoundIcon className="size-3" />
            <span className="min-w-0 flex-1 whitespace-normal">
              Add your {provider.keyLabel} to chat with {model.shortLabel}
            </span>
            <em className="font-semibold whitespace-nowrap text-ai-ink not-italic">Set key →</em>
          </Button>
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
            <ModelSelect modelId={model.id} apiKeys={apiKeys} onModelChange={onModelChange} onOpenKeys={onOpenKeys} />
            <span className="pb-hint" aria-hidden="true">
              <kbd>↵</kbd> send · <kbd>⇧</kbd>
              <kbd>↵</kbd> new line
            </span>
            {running ? (
              <Button variant="default" size="icon" className={sendBtn} onClick={stop} aria-label="Stop" title="Stop">
                <SquareIcon className="size-3 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                variant="default"
                size="icon"
                className={sendBtn}
                disabled={!canSend}
                aria-label="Send"
                title={hasKey ? 'Send (Enter)' : `Send · you'll be asked for your ${provider.keyLabel}`}
              >
                <ArrowUpIcon />
              </Button>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
