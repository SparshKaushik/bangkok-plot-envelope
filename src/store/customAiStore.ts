// Persistent Zustand store for Custom AI chats, model selection, and active custom building spec.
// Saved locally in localStorage under `bkk-custom-ai-v1`.
// IMPORTANT: API keys are NEVER stored here — they stay strictly in React memory inside App.tsx.
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { ModelMessage } from 'ai';
import type { AgentToolEvent } from '../ai/client';
import { AI_MODELS, DEFAULT_MODEL_ID } from '../ai/models';
import { CustomBuildingSpecSchema, sanitizeCustomSpec, type CustomBuildingSpec } from '../engine/customSpec';

export const CUSTOM_AI_STORAGE_KEY = 'bkk-custom-ai-v1';

export interface ChatEntry {
  id: string;
  role: 'user' | 'assistant' | 'error';
  text: string;
  tools?: AgentToolEvent[];
}

interface CustomAiState {
  customSpec: CustomBuildingSpec | null;
  customActive: boolean;
  customSelected: boolean;
  modelId: string;
  entries: ChatEntry[];
  history: ModelMessage[];
  draft: string;
  applyCustomSpec(spec: CustomBuildingSpec): void;
  deactivateCustom(): void;
  setCustomSelected(selected: boolean): void;
  setModelId(modelId: string): void;
  setDraft(draft: string): void;
  appendEntry(entry: Omit<ChatEntry, 'id'>): void;
  setHistory(history: ModelMessage[]): void;
  resetChat(): void;
}

const MAX_ENTRIES = 80;
const MAX_HISTORY = 40;

const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(name) : null;
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(name, value);
    } catch {
      /* private mode / quota exceeded */
    }
  },
  removeItem: (name) => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(name);
    } catch {
      /* ignore */
    }
  },
};

function makeId(): string {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizePersistedSpec(raw: unknown): CustomBuildingSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = CustomBuildingSpecSchema.safeParse(raw);
  return parsed.success ? sanitizeCustomSpec(parsed.data) : null;
}

function sanitizePersistedModel(raw: unknown): string {
  return typeof raw === 'string' && AI_MODELS.some((m) => m.id === raw) ? raw : DEFAULT_MODEL_ID;
}

export const useCustomAiStore = create<CustomAiState>()(
  persist(
    (set) => ({
      customSpec: null,
      customActive: false,
      customSelected: false,
      modelId: DEFAULT_MODEL_ID,
      entries: [],
      history: [],
      draft: '',

      applyCustomSpec: (spec) =>
        set({
          customSpec: sanitizeCustomSpec(spec),
          customActive: true,
          customSelected: true,
        }),

      deactivateCustom: () =>
        set({
          customActive: false,
          customSelected: false,
        }),

      setCustomSelected: (customSelected) => set({ customSelected }),

      setModelId: (modelId) => set({ modelId: sanitizePersistedModel(modelId) }),

      setDraft: (draft) => set({ draft }),

      appendEntry: (entry) =>
        set((s) => ({
          entries: [...s.entries, { ...entry, id: makeId() }].slice(-MAX_ENTRIES),
        })),

      setHistory: (history) => set({ history: history.slice(-MAX_HISTORY) }),

      resetChat: () => set({ entries: [], history: [], draft: '' }),
    }),
    {
      name: CUSTOM_AI_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        customSpec: s.customSpec,
        customActive: s.customActive,
        customSelected: s.customSelected,
        modelId: s.modelId,
        entries: s.entries.slice(-MAX_ENTRIES),
        history: s.history.slice(-MAX_HISTORY),
        draft: s.draft,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<CustomAiState>;
        const spec = sanitizePersistedSpec(p.customSpec);
        const entries = Array.isArray(p.entries)
          ? p.entries
              .filter(
                (e): e is ChatEntry =>
                  !!e &&
                  typeof e === 'object' &&
                  typeof e.id === 'string' &&
                  (e.role === 'user' || e.role === 'assistant' || e.role === 'error') &&
                  typeof e.text === 'string',
              )
              .map((e) => ({
                ...e,
                tools: Array.isArray(e.tools)
                  ? e.tools.filter(
                      (t) =>
                        !!t &&
                        typeof t === 'object' &&
                        typeof t.id === 'string' &&
                        typeof t.tool === 'string' &&
                        typeof t.label === 'string' &&
                        (t.status === 'running' || t.status === 'done'),
                    )
                  : undefined,
              }))
              .slice(-MAX_ENTRIES)
          : [];
        const history = Array.isArray(p.history)
          ? (p.history.filter(
              (m) =>
                !!m &&
                typeof m === 'object' &&
                ((m as { role?: unknown }).role === 'user' || (m as { role?: unknown }).role === 'assistant') &&
                typeof (m as { content?: unknown }).content === 'string',
            ) as ModelMessage[]).slice(-MAX_HISTORY)
          : [];
        return {
          ...current,
          customSpec: spec,
          customActive: Boolean(spec && p.customActive),
          customSelected: Boolean(spec && p.customActive && p.customSelected),
          modelId: sanitizePersistedModel(p.modelId),
          entries,
          history,
          draft: typeof p.draft === 'string' ? p.draft : '',
        };
      },
    },
  ),
);
