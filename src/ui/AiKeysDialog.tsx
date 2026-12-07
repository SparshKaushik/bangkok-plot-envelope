// Centered dialog for choosing the AI model and entering memory-only API keys (Claude / Gemini).
// Keys live only in App's React state — never written to localStorage, sessionStorage, cookies or the URL.
import { useState } from 'react';
import { AI_MODELS, AI_PROVIDERS, findModel, type AiProviderId } from '../ai/models';
import { Modal } from './Modal';
import { IconCheck, IconEye, IconLock } from './icons';

export interface AiKeysDialogProps {
  modelId: string;
  apiKeys: Record<AiProviderId, string>;
  onModelChange(modelId: string): void;
  onApiKeyChange(provider: AiProviderId, key: string): void;
  onClose(): void;
}

export function AiKeysDialog({ modelId, apiKeys, onModelChange, onApiKeyChange, onClose }: AiKeysDialogProps) {
  const [reveal, setReveal] = useState<Record<AiProviderId, boolean>>({ anthropic: false, google: false });
  const activeModel = findModel(modelId);

  return (
    <Modal
      title="AI model & keys"
      subtitle="Pick a model and add its key to design custom buildings by chat"
      onClose={onClose}
      footer={
        <>
          <span className="ak-privacy-foot">
            <IconLock size={13} /> Held in browser memory only · cleared on reload
          </span>
          <button type="button" className="btn primary sm" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <div className="ak-body">
        <section className="ak-sec">
          <div className="ak-label">Model</div>
          <div className="ak-models" role="radiogroup" aria-label="AI model">
            {AI_MODELS.map((m) => {
              const selected = m.id === activeModel.id;
              const ready = apiKeys[m.provider].trim().length > 0;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`ak-model${selected ? ' on' : ''}`}
                  onClick={() => onModelChange(m.id)}
                >
                  <span className="ak-model-name">{m.shortLabel}</span>
                  <span className="ak-model-sub">
                    {m.provider === 'anthropic' ? 'Claude' : 'Gemini'}
                    {ready && <i className="st-key-dot" title="Key added" />}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="ak-sec">
          <div className="ak-label">API keys</div>
          <form className="ak-keys" onSubmit={(e) => (e.preventDefault(), onClose())} autoComplete="off">
            {AI_PROVIDERS.map((p) => {
              const val = apiKeys[p.id];
              const hasKey = val.trim().length > 0;
              const needed = activeModel.provider === p.id;
              return (
                <div key={p.id} className={`ak-key-card${needed ? ' active' : ''}`}>
                  <div className="ak-key-head">
                    <label htmlFor={`ak-${p.id}`}>
                      <b>{p.keyLabel}</b>
                      {hasKey && (
                        <span className="ak-key-ok">
                          <IconCheck /> Ready
                        </span>
                      )}
                    </label>
                    <a href={p.consoleUrl} target="_blank" rel="noopener noreferrer">
                      Get key ↗
                    </a>
                  </div>
                  <div className="st-key-row">
                    <input
                      id={`ak-${p.id}`}
                      type={reveal[p.id] ? 'text' : 'password'}
                      value={val}
                      placeholder={p.keyPlaceholder}
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      onChange={(e) => onApiKeyChange(p.id, e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={reveal[p.id] ? `Hide ${p.label} key` : `Show ${p.label} key`}
                      aria-pressed={reveal[p.id]}
                      title={reveal[p.id] ? 'Hide key' : 'Show key'}
                      onClick={() => setReveal((r) => ({ ...r, [p.id]: !r[p.id] }))}
                    >
                      <IconEye />
                    </button>
                    {hasKey && (
                      <button type="button" className="btn sm" onClick={() => onApiKeyChange(p.id, '')}>
                        Clear
                      </button>
                    )}
                  </div>
                  <span className="ak-key-hint">{p.keyHint}</span>
                </div>
              );
            })}
          </form>
        </section>

        <div className="st-privacy">
          <IconLock size={14} />
          <span>
            <b>Never stored anywhere.</b> Your key stays in React memory for this tab only and is sent directly from your browser to
            Anthropic or Google — never to any intermediary server, storage, cookie, or share link.
          </span>
        </div>
      </div>
    </Modal>
  );
}
