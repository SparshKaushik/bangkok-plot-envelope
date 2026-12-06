// Typed contract for the multi-provider browser AI SDK client; full implementation lands from the AI client worktree.
import type { CustomBuildingSpec } from '../engine/customSpec';

export type AiProviderId = 'anthropic' | 'openai' | 'google';

export interface AiProviderInfo {
  id: AiProviderId;
  label: string;
  keyPlaceholder: string;
  keyHint: string;
  defaultModel: string;
  models: { id: string; label: string }[];
}

export const AI_PROVIDERS: readonly AiProviderInfo[] = [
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

export interface SiteBriefContext {
  areaM2: number;
  zone: string;
  roadsSummary: string;
  stationSummary: string;
  farCap: number;
  midRiseAvailable: boolean;
  highRiseAvailable: boolean;
  highRiseReason?: string;
}

export interface GenerateSpecArgs {
  provider: AiProviderId;
  apiKey: string;
  model?: string;
  prompt: string;
  site: SiteBriefContext;
  previousSpec?: CustomBuildingSpec | null;
  signal?: AbortSignal;
}

export async function generateCustomBuildingSpec(_args: GenerateSpecArgs): Promise<CustomBuildingSpec> {
  throw new Error('AI client not yet wired');
}
