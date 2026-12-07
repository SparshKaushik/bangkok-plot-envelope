import { afterEach, describe, expect, it } from 'bun:test';
import {
  AI_MODELS,
  AI_PROVIDERS,
  AiClientError,
  buildAgentSystemPrompt,
  createProviderModel,
  findModel,
  formatAiError,
  redactSecrets,
  runBuildingAgent,
  type AgentToolEvent,
  type SiteBriefContext,
} from './client';
import type { CustomBuildingSpec } from '../engine/customSpec';
import { CUSTOM_PRESETS } from '../engine/customSpec.fixtures';

const SITE: SiteBriefContext = {
  areaM2: 3521,
  zone: 'ย.7',
  roadsSummary: 'Sukhumvit Road (public, 40.0 m wide, 50 m frontage)',
  stationSummary: 'BTS Bearing, 240 m from the plot (platform)',
  farCap: 5,
  midRiseAvailable: true,
  highRiseAvailable: true,
};

const NARROW_SITE: SiteBriefContext = {
  areaM2: 1351,
  zone: 'ย.7',
  roadsSummary: 'Soi Sam Thahan (public, 6.0 m wide, 32 m frontage)',
  stationSummary: 'No rail station within 3 km',
  farCap: 5,
  midRiseAvailable: true,
  highRiseAvailable: false,
  highRiseReason: 'Road width is under 10 m',
};

const FAKE_KEYS = {
  anthropic: 'sk-ant-api03-UnitTestKey0123456789abcdef',
  google: 'AIzaSyUnitTestKey0123456789abcdefghijk',
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('AI_MODELS & AI_PROVIDERS', () => {
  it('exposes the exact 5 requested models', () => {
    expect(AI_MODELS.map((m) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-4-hydrogen',
    ]);
    expect(AI_MODELS.map((m) => m.shortLabel)).toEqual([
      'Opus 5.5',
      'Sonnet 5.5',
      'Gemini 4 Neon',
      'Gemini 4 Carbon',
      'Gemini 4 Hydrogen',
    ]);
  });

  it('maps each model to Claude or Gemini cleanly', () => {
    expect(AI_PROVIDERS.map((p) => p.id)).toEqual(['anthropic', 'google']);
    expect(findModel('claude-opus-5-5').provider).toBe('anthropic');
    expect(findModel('claude-sonnet-5-5').provider).toBe('anthropic');
    expect(findModel('gemini-4-neon').provider).toBe('google');
    expect(findModel('gemini-4-carbon').provider).toBe('google');
    expect(findModel('gemini-4-hydrogen').provider).toBe('google');
  });
});

describe('buildAgentSystemPrompt', () => {
  it('embeds real site rules, FAR cap, and active building context', () => {
    const p = buildAgentSystemPrompt(SITE, CUSTOM_PRESETS[0].spec);
    expect(p).toContain('3,521 m²');
    expect(p).toContain('FAR cap: 5:1');
    expect(p).toContain('Sukhumvit Road');
    expect(p).toContain('Tropical Wellness Resort');
    expect(p).toContain('update_facade_and_crown');
  });

  it('warns the agent when high-rise is blocked on a narrow soi', () => {
    const p = buildAgentSystemPrompt(NARROW_SITE, null);
    expect(p).toContain('Only mid-rise');
    expect(p).toContain('Road width is under 10 m');
  });
});

describe('createProviderModel', () => {
  it('sends Claude requests with direct browser access header and trimmed key', async () => {
    let seenHeaders: Headers | null = null;
    let seenBody = '';
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders = new Headers(init?.headers);
      seenBody = String(init?.body ?? '');
      return jsonResponse({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-opus-5-5',
        content: [{ type: 'text', text: 'Done.' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 5 },
      });
    }) as typeof fetch;

    const model = await createProviderModel('claude-opus-5-5', `  ${FAKE_KEYS.anthropic}  `);
    const { generateText } = await import('ai');
    await generateText({ model, prompt: 'hi', maxOutputTokens: 32 });
    expect(seenHeaders!.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(seenHeaders!.get('x-api-key')).toBe(FAKE_KEYS.anthropic);
    expect(seenBody).toContain('claude-opus-5-5');
  });

  it('sends Gemini requests with key in header, never in the URL', async () => {
    let seenUrl = '';
    let seenHeaders: Headers | null = null;
    globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(url);
      seenHeaders = new Headers(init?.headers);
      return jsonResponse({
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'Done.' }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
      });
    }) as typeof fetch;

    const model = await createProviderModel('gemini-4-neon', FAKE_KEYS.google);
    const { generateText } = await import('ai');
    await generateText({ model, prompt: 'hi', maxOutputTokens: 32 });
    expect(seenUrl).toContain('gemini-4-neon');
    expect(seenUrl).not.toContain(FAKE_KEYS.google);
    expect(seenHeaders!.get('x-goog-api-key')).toBe(FAKE_KEYS.google);
  });
});

describe('runBuildingAgent (agentic tool-calling loop)', () => {
  it('executes incremental tool calls live, fires onSpecUpdate + onToolEvent, and returns a short reply', async () => {
    let call = 0;
    const seenBodies: unknown[] = [];
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      call++;
      seenBodies.push(JSON.parse(String(init?.body ?? '{}')));
      if (call === 1) {
        // Step 1: Claude calls two surgical update tools
        return jsonResponse({
          id: 'msg_step1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'update_facade_and_crown',
              input: { cladding: 'terracotta-breeze', greenWallEvery: 3, crownStyle: 'illuminated-halo' },
            },
            {
              type: 'tool_use',
              id: 'toolu_2',
              name: 'update_roof_and_grounds',
              input: { roofAmenity: 'rooftop-bar', waterFeature: 'koi-pond', sportsFeature: 'pickleball-court' },
            },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 100, output_tokens: 60 },
        });
      }
      // Step 2: Final short message after receiving Bangkok ย.7 tool results
      return jsonResponse({
        id: 'msg_step2',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        content: [
          {
            type: 'text',
            text: 'Switched the facade to terracotta breeze-block with hanging green walls, added a glowing halo crown, rooftop bar, koi pond, and pickleball court.',
          },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: 180, output_tokens: 35 },
      });
    }) as typeof fetch;

    const liveSpecs: CustomBuildingSpec[] = [];
    const events: AgentToolEvent[] = [];

    const res = await runBuildingAgent({
      modelId: 'claude-sonnet-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'Make it terracotta with green walls every 3 floors, glowing halo, rooftop bar, koi pond and pickleball court',
      site: SITE,
      currentSpec: CUSTOM_PRESETS[0].spec,
      history: [],
      onSpecUpdate: (s) => liveSpecs.push(s),
      evaluateSpec: () => ({
        feasible: true,
        regime: 'C',
        floors: 19,
        gfaM2: 17020,
        heightM: 64.5,
        units: 194,
        unitLabel: 'suites',
        farUsed: 4.83,
        osrPct: 12.1,
        failedChecks: [],
      }),
      onToolEvent: (ev) => events.push(ev),
    });

    expect(call).toBe(2);
    // The agent works only through create/update tools: no preset loader is exposed to the model.
    const toolNames = ((seenBodies[0] as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);
    expect(toolNames).toContain('create_building');
    expect(toolNames).toContain('update_facade_and_crown');
    expect(toolNames.some((n) => n.includes('preset'))).toBe(false);
    expect(liveSpecs.length).toBe(2);
    expect(liveSpecs[0].facade.cladding).toBe('terracotta-breeze');
    expect(liveSpecs[0].facade.greenWallEvery).toBe(3);
    expect(liveSpecs[0].crown.style).toBe('illuminated-halo');
    expect(liveSpecs[1].roof.amenity).toBe('rooftop-bar');
    expect(liveSpecs[1].openArea.waterFeature).toBe('koi-pond');
    expect(liveSpecs[1].openArea.sportsFeature).toBe('pickleball-court');
    expect(res.spec?.facade.cladding).toBe('terracotta-breeze');
    expect(res.spec?.openArea.sportsFeature).toBe('pickleball-court');
    expect(res.toolEvents.map((t) => t.tool)).toEqual(['update_facade_and_crown', 'update_roof_and_grounds']);
    expect(res.toolEvents.every((t) => t.status === 'done')).toBe(true);
    expect(events.some((e) => e.status === 'running')).toBe(true);
    expect(res.reply).toContain('terracotta');
    expect(res.messages).toHaveLength(2);
    expect(res.messages[0].role).toBe('user');
    expect(res.messages[1].role).toBe('assistant');
    // Confirm deterministic Bangkok ย.7 metrics were fed back to the model in step 2
    expect(JSON.stringify(seenBodies[1])).toContain('17020');
  });

  it('works with Gemini 4 Neon tool calls and preserves conversation history across turns', async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call++;
      if (call === 1) {
        return jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      name: 'update_massing_and_floors',
                      args: { maxStoreys: 12, midTowerSkyGarden: true },
                    },
                  },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20, totalTokenCount: 70 },
        });
      }
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: 'Capped the tower at 12 floors and carved a mid-tower sky garden.' }],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 15, totalTokenCount: 105 },
      });
    }) as unknown as typeof fetch;

    const liveSpecs: CustomBuildingSpec[] = [];
    const res = await runBuildingAgent({
      modelId: 'gemini-4-neon',
      apiKey: FAKE_KEYS.google,
      prompt: 'Cap it at 12 floors and add a sky garden',
      site: SITE,
      currentSpec: CUSTOM_PRESETS[1].spec,
      history: [
        { role: 'user', content: 'Load the sky-bridge concept' },
        { role: 'assistant', content: 'Loaded Biophilic Sky-Bridge.' },
      ],
      onSpecUpdate: (s) => liveSpecs.push(s),
    });

    expect(call).toBe(2);
    expect(liveSpecs[0].massing.maxStoreys).toBe(12);
    expect(liveSpecs[0].massing.midTowerSkyGarden).toBe(true);
    expect(res.messages).toHaveLength(4);
    expect(res.reply).toContain('12 floors');
  });

  it('starts an incremental tweak from the neutral built-in spec when no custom building exists yet', async () => {
    let call = 0;
    globalThis.fetch = (async (_url: RequestInfo | URL, _init?: RequestInit) => {
      call++;
      if (call === 1)
        return jsonResponse({
          id: 'msg_a',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-5-5',
          content: [{ type: 'tool_use', id: 'toolu_a', name: 'update_roof_and_grounds', input: { roofAmenity: 'sky-forest' } }],
          stop_reason: 'tool_use',
          usage: { input_tokens: 10, output_tokens: 10 },
        });
      return jsonResponse({
        id: 'msg_b',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5-5',
        content: [{ type: 'text', text: 'Added a rooftop sky forest.' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 10 },
      });
    }) as typeof fetch;

    const res = await runBuildingAgent({
      modelId: 'claude-sonnet-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'Add a rooftop forest',
      site: SITE,
      currentSpec: null,
      history: [],
      onSpecUpdate: () => {},
    });
    expect(res.spec?.name).toBe('Custom Concept');
    expect(res.spec?.roof.amenity).toBe('sky-forest');
    expect(res.spec?.massing.style).toBe(SITE.highRiseAvailable ? 'tower-podium' : 'courtyard-u');
  });

  it('rejects missing key, wrong-provider key, and blank prompt before any network call', async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as unknown as typeof fetch;

    await expect(
      runBuildingAgent({
        modelId: 'claude-opus-5-5',
        apiKey: '',
        prompt: 'build a resort',
        site: SITE,
        currentSpec: null,
        history: [],
        onSpecUpdate: () => {},
      }),
    ).rejects.toMatchObject({ code: 'missing-key' });

    await expect(
      runBuildingAgent({
        modelId: 'claude-opus-5-5',
        apiKey: FAKE_KEYS.google,
        prompt: 'build a resort',
        site: SITE,
        currentSpec: null,
        history: [],
        onSpecUpdate: () => {},
      }),
    ).rejects.toMatchObject({ code: 'invalid-key' });

    await expect(
      runBuildingAgent({
        modelId: 'gemini-4-carbon',
        apiKey: FAKE_KEYS.google,
        prompt: '   ',
        site: SITE,
        currentSpec: null,
        history: [],
        onSpecUpdate: () => {},
      }),
    ).rejects.toMatchObject({ code: 'invalid-prompt' });

    expect(called).toBe(false);
  });

  it('redacts API keys from any error message', () => {
    const raw = `Invalid key ${FAKE_KEYS.anthropic} and ${FAKE_KEYS.google}`;
    const cleaned = redactSecrets(raw, FAKE_KEYS.anthropic);
    expect(cleaned).not.toContain(FAKE_KEYS.anthropic);
    expect(cleaned).not.toContain(FAKE_KEYS.google);

    const err = new AiClientError('unknown', `Echo: ${FAKE_KEYS.google}`);
    expect(formatAiError(err, 'google', FAKE_KEYS.google)).not.toContain(FAKE_KEYS.google);
  });
});
