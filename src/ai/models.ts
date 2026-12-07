// Lightweight AI provider & model catalog (zero SDK imports so UI components never pull the Vercel AI SDK early).
export type AiProviderId = 'anthropic' | 'google';

export interface AiModelChoice {
  id: string;
  label: string;
  shortLabel: string;
  provider: AiProviderId;
}

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  keyLabel: string;
  keyPlaceholder: string;
  keyHint: string;
  consoleUrl: string;
  consoleHost: string;
}

export const AI_MODELS: readonly AiModelChoice[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', shortLabel: 'Opus 5.5', provider: 'anthropic' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', shortLabel: 'Sonnet 5.5', provider: 'anthropic' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', shortLabel: 'Gemini 4 Neon', provider: 'google' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', shortLabel: 'Gemini 4 Carbon', provider: 'google' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', shortLabel: 'Gemini 4 Hydrogen', provider: 'google' },
];

export const DEFAULT_MODEL_ID = 'claude-sonnet-5-5';

export const AI_PROVIDERS: readonly AiProviderMeta[] = [
  {
    id: 'anthropic',
    label: 'Claude',
    keyLabel: 'Anthropic API key',
    keyPlaceholder: 'sk-ant-…',
    keyHint: 'Used for Opus 5.5 and Sonnet 5.5',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    consoleHost: 'console.anthropic.com',
  },
  {
    id: 'google',
    label: 'Gemini',
    keyLabel: 'Google AI API key',
    keyPlaceholder: 'AIza…',
    keyHint: 'Used for Gemini 4 Neon, Carbon and Hydrogen',
    consoleUrl: 'https://aistudio.google.com/apikey',
    consoleHost: 'aistudio.google.com',
  },
];

export function findModel(modelId: string): AiModelChoice {
  return AI_MODELS.find((m) => m.id === modelId) ?? AI_MODELS[1];
}

export function findProvider(providerId: AiProviderId): AiProviderMeta {
  return AI_PROVIDERS.find((p) => p.id === providerId) ?? AI_PROVIDERS[0];
}
