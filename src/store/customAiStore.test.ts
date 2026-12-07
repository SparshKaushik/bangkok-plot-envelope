import { beforeEach, describe, expect, it } from 'bun:test';
import { CUSTOM_PRESETS } from '../engine/customSpec.fixtures';
import { CUSTOM_AI_STORAGE_KEY, useCustomAiStore } from './customAiStore';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
}

describe('useCustomAiStore (Zustand localStorage persistence)', () => {
  beforeEach(() => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
    useCustomAiStore.setState({
      customSpec: null,
      customActive: false,
      customSelected: false,
      modelId: 'claude-sonnet-5-5',
      entries: [],
      history: [],
      draft: '',
    });
  });

  it('persists chats, model choice, draft and active custom spec to localStorage — never API keys', () => {
    const spec = CUSTOM_PRESETS[0].spec;
    useCustomAiStore.getState().setModelId('claude-opus-5-5');
    useCustomAiStore.getState().applyCustomSpec(spec);
    useCustomAiStore.getState().appendEntry({ role: 'user', text: 'Remove trees from the roof' });
    useCustomAiStore.getState().appendEntry({
      role: 'assistant',
      text: 'Cleared all roof and podium deck trees.',
      tools: [{ id: 't-1', tool: 'update_roof_and_grounds', label: 'Updated roof & grounds', status: 'done' }],
    });
    useCustomAiStore.getState().setHistory([
      { role: 'user', content: 'Remove trees from the roof' },
      { role: 'assistant', content: 'Cleared all roof and podium deck trees.' },
    ]);
    useCustomAiStore.getState().setDraft('Now add a rooftop café');

    const raw = localStorage.getItem(CUSTOM_AI_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(raw!).not.toContain('apiKey');
    expect(raw!).not.toContain('sk-ant');
    expect(raw!).not.toContain('AIza');

    const parsed = JSON.parse(raw!);
    expect(parsed.state.modelId).toBe('claude-opus-5-5');
    expect(parsed.state.customSpec.name).toBe(spec.name);
    expect(parsed.state.customActive).toBe(true);
    expect(parsed.state.entries).toHaveLength(2);
    expect(parsed.state.history).toHaveLength(2);
    expect(parsed.state.draft).toBe('Now add a rooftop café');
  });

  it('rehydrates saved state cleanly and resets chat without wiping the model choice', async () => {
    const spec = CUSTOM_PRESETS[1].spec;
    useCustomAiStore.getState().setModelId('gemini-4-neon');
    useCustomAiStore.getState().applyCustomSpec(spec);
    useCustomAiStore.getState().appendEntry({ role: 'user', text: 'Twin towers' });

    // Capture persisted snapshot, wipe store memory, restore snapshot (simulating fresh page load) and rehydrate
    const saved = localStorage.getItem(CUSTOM_AI_STORAGE_KEY)!;
    useCustomAiStore.setState({
      customSpec: null,
      customActive: false,
      customSelected: false,
      modelId: 'claude-sonnet-5-5',
      entries: [],
      history: [],
      draft: '',
    });
    localStorage.setItem(CUSTOM_AI_STORAGE_KEY, saved);
    await useCustomAiStore.persist.rehydrate();

    const s = useCustomAiStore.getState();
    expect(s.modelId).toBe('gemini-4-neon');
    expect(s.customSpec?.name).toBe(spec.name);
    expect(s.customActive).toBe(true);
    expect(s.entries).toHaveLength(1);

    s.resetChat();
    expect(useCustomAiStore.getState().entries).toHaveLength(0);
    expect(useCustomAiStore.getState().modelId).toBe('gemini-4-neon');
  });
});
