// Dedicated AI Keys dialog: memory-only API keys for Anthropic (Claude) and Google AI (Gemini). Model choice lives in the
// Custom AI prompt bar's model popover; this dialog is keys only.
// Keys live only in App's React state — never written to localStorage, sessionStorage, cookies or the URL.
import { useState } from 'react';
import { CheckIcon, EyeIcon, EyeOffIcon, LockIcon, ShieldCheckIcon } from 'lucide-react';
import { AI_MODELS, AI_PROVIDERS, findModel, type AiProviderId } from '../ai/models';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { Modal } from './Modal';

export interface AiKeysDialogProps {
  open: boolean;
  /** The selected model, so the card for its provider is highlighted as the one that's needed. */
  modelId: string;
  apiKeys: Record<AiProviderId, string>;
  onApiKeyChange(provider: AiProviderId, key: string): void;
  onClose(): void;
}

export function AiKeysDialog({ open, modelId, apiKeys, onApiKeyChange, onClose }: AiKeysDialogProps) {
  const [reveal, setReveal] = useState<Record<AiProviderId, boolean>>({ anthropic: false, google: false });
  const activeModel = findModel(modelId);

  return (
    <Modal
      open={open}
      title="AI keys"
      subtitle="Bring your own key to design custom buildings by chat"
      onClose={onClose}
      className="w-[min(520px,100%)]"
      // Back to the Custom AI composer when it is still open underneath (the item that opened us has unmounted).
      onCloseAutoFocus={(e) => {
        const composer = document.getElementById('cp-prompt');
        if (composer) {
          e.preventDefault();
          composer.focus({ preventScroll: true });
        }
      }}
      footer={
        <>
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <LockIcon className="size-3.25" /> Held in browser memory only · cleared on reload
          </span>
          <Button variant="default" size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <form className="m-0 flex flex-col gap-2.5" onSubmit={(e) => (e.preventDefault(), onClose())} autoComplete="off">
        {AI_PROVIDERS.map((p) => {
          const val = apiKeys[p.id];
          const hasKey = val.trim().length > 0;
          const needed = activeModel.provider === p.id;
          const models = AI_MODELS.filter((m) => m.provider === p.id).map((m) => m.shortLabel);
          const shown = reveal[p.id];
          return (
            <section
              key={p.id}
              aria-labelledby={`ak-${p.id}-label`}
              className={cn(
                'flex flex-col gap-2 rounded-xl border border-solid border-border bg-muted p-3 elev-spec transition-colors',
                needed && 'border-line-3',
              )}
            >
              <div className="flex items-center gap-2">
                <label id={`ak-${p.id}-label`} htmlFor={`ak-${p.id}`} className="text-[13px] font-semibold">
                  {p.keyLabel}
                </label>
                {hasKey ? (
                  <Badge variant="success">
                    <CheckIcon /> Ready
                  </Badge>
                ) : (
                  needed && <Badge variant="ai">Needed for {activeModel.shortLabel}</Badge>
                )}
                <a
                  className="ml-auto text-[11.5px] whitespace-nowrap text-link no-underline hover:underline"
                  href={p.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {p.consoleHost} ↗
                </a>
              </div>
              <div className="flex items-center gap-1">
                <Input
                  id={`ak-${p.id}`}
                  type={shown ? 'text' : 'password'}
                  value={val}
                  placeholder={p.keyPlaceholder}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-form-type="other"
                  className="font-mono tracking-[0.02em]"
                  onChange={(e) => onApiKeyChange(p.id, e.target.value)}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={shown ? `Hide ${p.label} key` : `Show ${p.label} key`}
                  aria-pressed={shown}
                  title={shown ? 'Hide key' : 'Show key'}
                  onClick={() => setReveal((r) => ({ ...r, [p.id]: !r[p.id] }))}
                >
                  {shown ? <EyeOffIcon /> : <EyeIcon />}
                </Button>
                {hasKey && (
                  <Button variant="secondary" size="sm" onClick={() => onApiKeyChange(p.id, '')}>
                    Clear
                  </Button>
                )}
              </div>
              <span className="text-[11.5px] text-muted-foreground">For {models.join(', ').replace(/, ([^,]*)$/, ' and $1')}</span>
            </section>
          );
        })}
        <Separator className="my-1" />
        <div className="flex items-start gap-2 rounded-xl border border-solid border-border bg-muted px-3 py-2.5 text-[11.5px] leading-[1.45] text-ink-2">
          <ShieldCheckIcon className="mt-px size-4 shrink-0 text-ok" />
          <span>
            <b className="font-semibold text-foreground">Never stored anywhere.</b> Your key stays in React memory for this tab only and is
            sent directly from your browser to Anthropic or Google — never to localStorage, sessionStorage, cookies, the share link or any
            intermediary server.
          </span>
        </div>
        {/* lets Enter in a key field submit (= Done) */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
