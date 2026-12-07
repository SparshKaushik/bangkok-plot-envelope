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
import { sculptOf } from '../engine/customSpec';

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

  it('tells the model it is not limited to presets, names the sculpting tools, and keeps the legal guarantee', () => {
    const p = buildAgentSystemPrompt(SITE, CUSTOM_PRESETS[0].spec);
    expect(p).toContain('NOT limited to presets');
    for (const word of ['sculpt_custom_elements', 'twistPerFloorDeg', 'taperTopRatio', 'tiers', 'diagrid', 'glassHex', 'dome', 'cantilever']) expect(p).toContain(word);
    expect(p).toMatch(/clips every sculpted floor to the setbacks and the 2:1/);
    expect(p).toMatch(/1–2 crisp/);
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

  it('sends generous maxOutputTokens + low thinkingLevel to Gemini 4 and throws instead of saying "Done." on empty MAX_TOKENS', async () => {
    let seenBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenBody = JSON.parse(String(init?.body ?? '{}'));
      return jsonResponse({
        candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'MAX_TOKENS' }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 2048, totalTokenCount: 2148 },
      });
    }) as unknown as typeof fetch;

    await expect(
      runBuildingAgent({
        modelId: 'gemini-4-neon',
        apiKey: FAKE_KEYS.google,
        prompt: 'make a twin tower with a bridge',
        site: SITE,
        currentSpec: null,
        history: [],
        onSpecUpdate: () => {},
      }),
    ).rejects.toMatchObject({ code: 'bad-output' });

    const cfg = (seenBody as unknown as { generationConfig?: { maxOutputTokens?: number; thinkingConfig?: { thinkingLevel?: string } } })
      ?.generationConfig;
    expect(cfg?.maxOutputTokens).toBeGreaterThanOrEqual(16384);
    expect(cfg?.thinkingConfig?.thinkingLevel).toBe('low');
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

// ------------------------------------------------------------------------------------------- creative tools

type ClaudeStep = { tools?: { name: string; input: Record<string, unknown> }[]; text?: string };

/** A fake Claude endpoint that plays the given steps in order, recording each request body. */
function claudeScript(steps: ClaudeStep[], bodies: unknown[] = []) {
  let i = 0;
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    const step = steps[Math.min(i, steps.length - 1)];
    i++;
    const content = step.tools
      ? step.tools.map((t, k) => ({ type: 'tool_use', id: `toolu_${i}_${k}`, name: t.name, input: t.input }))
      : [{ type: 'text', text: step.text ?? 'Done.' }];
    return jsonResponse({
      id: `msg_${i}`,
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content,
      stop_reason: step.tools ? 'tool_use' : 'end_turn',
      usage: { input_tokens: 10, output_tokens: 10 },
    });
  }) as typeof fetch;
  return () => i;
}

describe('runBuildingAgent: sculpting, materials and freeform elements across turns', () => {
  it('sculpts tiers and twist, restyles the glass and adds / updates / removes / replaces / clears elements live', async () => {
    const live: CustomBuildingSpec[] = [];
    const bodies: unknown[] = [];
    // ---- turn 1: sculpt the tower, add a roof dome and a colonnade, restyle the facade
    claudeScript(
      [
        {
          tools: [
            {
              name: 'update_massing_and_floors',
              input: {
                twistPerFloorDeg: 3,
                taperTopRatio: 0.8,
                cornerChamferM: 2.5,
                towerCount: 1,
                tiers: [{ fromFrac: 0.4, toFrac: 0.6, scaleX: 1.2, offsetXFrac: 0.3, skyGarden: true, facadeHex: '#B0613D' }],
              },
            },
            {
              name: 'sculpt_custom_elements',
              input: {
                mode: 'add',
                elements: [
                  { id: 'roof-dome', kind: 'dome', anchor: 'roof', widthM: 10, depthM: 10, heightM: 6, material: 'glass', colorHex: '#9fd0e8' },
                  { id: 'colonnade', kind: 'cylinder', anchor: 'ground', yFrac: -0.7, widthM: 1, depthM: 1, heightM: 5, repeatCount: 8, repeatAxis: 'x' },
                ],
              },
            },
            { name: 'update_facade_and_crown', input: { pattern: 'diagrid', glassHex: '#1F6F5C', glassOpacity: 0.6, podiumHex: '#3b3b3f', slabEdgeHex: 'bogus' } },
          ],
        },
        { text: 'Twisted the tower with a cantilevered terracotta sky-box, a glass roof dome, a stone colonnade and an emerald diagrid skin.' },
      ],
      bodies,
    );
    const r1 = await runBuildingAgent({
      modelId: 'claude-opus-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'Make it a twisting tower with a terracotta sky-box, a roof dome, a colonnade and an emerald diagrid',
      site: SITE,
      currentSpec: CUSTOM_PRESETS[0].spec,
      history: [],
      onSpecUpdate: (sp) => live.push(sp),
      evaluateSpec: () => ({ feasible: true, regime: 'C', floors: 19, gfaM2: 16000, heightM: 64, units: 180, unitLabel: 'suites', farUsed: 4.5, osrPct: 12, failedChecks: [] }),
    });
    const toolNames = ((bodies[0] as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);
    for (const n of ['get_current_design', 'create_building', 'update_massing_and_floors', 'update_facade_and_crown', 'update_roof_and_grounds', 'sculpt_custom_elements'])
      expect(toolNames).toContain(n);
    expect(live.length).toBe(3);
    // the massing update leaves the program and facade alone, and clamps / normalises the tier
    expect(sculptOf(live[0])).toMatchObject({ twistPerFloorDeg: 3, taperTopRatio: 0.8, cornerChamferM: 2.5, towerCount: 1 });
    expect(live[0].massing.tiers![0]).toMatchObject({ fromFrac: 0.4, toFrac: 0.6, scaleX: 1.2, scaleY: 1, offsetXFrac: 0.3, skyGarden: true, facadeHex: '#b0613d' });
    expect(live[0].facade).toEqual(CUSTOM_PRESETS[0].spec.facade);
    // elements arrive live, with stable ids, keeping the sculpt
    expect(live[1].customElements!.map((e) => e.id)).toEqual(['roof-dome', 'colonnade']);
    expect(live[1].customElements![1]).toMatchObject({ kind: 'cylinder', repeatCount: 8, repeatAxis: 'x', material: 'stone' });
    expect(sculptOf(live[1]).twistPerFloorDeg).toBe(3);
    // materials: valid colours lower-cased, an invalid one left at its default
    expect(live[2].facade).toMatchObject({ pattern: 'diagrid', glassHex: '#1f6f5c', glassOpacity: 0.6, podiumHex: '#3b3b3f', slabEdgeHex: null });
    expect(live[2].customElements!.length).toBe(2);
    expect(r1.spec!.facade.pattern).toBe('diagrid');
    expect(r1.toolEvents.map((t) => t.label)).toEqual(expect.arrayContaining([expect.stringMatching(/twist/), expect.stringMatching(/Sculpted dome, cylinder/), expect.stringMatching(/diagrid pattern/)]));
    expect(JSON.stringify(bodies[1])).toContain('16000');

    // ---- turn 2: tweak the dome by id, drop the colonnade, add a helipad; the history carries on
    live.length = 0;
    claudeScript([
      {
        tools: [
          { name: 'sculpt_custom_elements', input: { mode: 'add', elements: [{ id: 'roof-dome', colorHex: '#c9a54a', material: 'metal', heightM: 8 }, { id: 'helipad', kind: 'helipad', anchor: 'roof', yFrac: 0.4 }] } },
          { name: 'sculpt_custom_elements', input: { mode: 'remove', ids: ['COLONNADE'] } },
        ],
      },
      { text: 'Gilded the dome, removed the colonnade and added a rooftop helipad.' },
    ]);
    const r2 = await runBuildingAgent({
      modelId: 'claude-opus-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'Make the dome gold and taller, drop the colonnade, add a helipad',
      site: SITE,
      currentSpec: r1.spec,
      history: r1.messages,
      onSpecUpdate: (sp) => live.push(sp),
    });
    expect(live.length).toBe(2);
    const dome = live[0].customElements!.find((e) => e.id === 'roof-dome')!;
    // a surgical update: only the sent fields change
    expect(dome).toMatchObject({ kind: 'dome', anchor: 'roof', widthM: 10, heightM: 8, colorHex: '#c9a54a', material: 'metal' });
    expect(live[0].customElements!.map((e) => e.id)).toEqual(['roof-dome', 'colonnade', 'helipad']);
    expect(live[1].customElements!.map((e) => e.id)).toEqual(['roof-dome', 'helipad']);
    expect(r2.messages).toHaveLength(4);
    expect(sculptOf(r2.spec!).tiers.length).toBe(1);
    expect(r2.spec!.facade.glassHex).toBe('#1f6f5c');

    // ---- turn 3: replace the whole set, then clear it, then clear the sculpting
    live.length = 0;
    claudeScript([
      {
        tools: [
          { name: 'sculpt_custom_elements', input: { mode: 'replace', elements: [{ id: 'grove', kind: 'tree-grove', anchor: 'ground', widthM: 12, depthM: 8, heightM: 7, material: 'foliage' }] } },
          { name: 'sculpt_custom_elements', input: { mode: 'clear' } },
          { name: 'update_massing_and_floors', input: { tiers: null, towerCount: null, twistPerFloorDeg: 0 } },
        ],
      },
      { text: 'Back to a calm straight tower without extras.' },
    ]);
    const r3 = await runBuildingAgent({
      modelId: 'claude-opus-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'Try just a grove… actually no extras at all, and drop the sculpting',
      site: SITE,
      currentSpec: r2.spec,
      history: r2.messages,
      onSpecUpdate: (sp) => live.push(sp),
    });
    expect(live[0].customElements!.map((e) => e.id)).toEqual(['grove']);
    expect(live[1].customElements).toEqual([]);
    expect(sculptOf(live[2])).toMatchObject({ twistPerFloorDeg: 0, towerCount: null, tiers: [] });
    // untouched sculpt settings survive
    expect(sculptOf(live[2])).toMatchObject({ taperTopRatio: 0.8, cornerChamferM: 2.5 });
    expect(r3.reply).toContain('calm');
  });

  it('create_building takes the full creative brief in one call; Gemini can sculpt too', async () => {
    const live: CustomBuildingSpec[] = [];
    claudeScript([
      {
        tools: [
          {
            name: 'create_building',
            input: {
              name: 'Jenga Lantern',
              tagline: 'Shifted sky-boxes over a stone arcade',
              legalBasis: 'condo',
              twistPerFloorDeg: -2,
              tiers: [
                { fromFrac: 0.2, toFrac: 0.5, offsetXFrac: 0.25 },
                { fromFrac: 0.5, toFrac: 0.8, offsetXFrac: -0.25, facadeHex: '#30353b' },
              ],
              pattern: 'vertical-louvres',
              glassHex: '#8a6a3a',
              customElements: [{ id: 'arcade', kind: 'arch', anchor: 'ground', yFrac: -0.8, widthM: 5, depthM: 1.5, heightM: 6, repeatCount: 5 }],
            },
          },
        ],
      },
      { text: 'Created Jenga Lantern.' },
    ]);
    const res = await runBuildingAgent({
      modelId: 'claude-sonnet-5-5',
      apiKey: FAKE_KEYS.anthropic,
      prompt: 'A Jenga tower with a stone arcade',
      site: SITE,
      currentSpec: null,
      history: [],
      onSpecUpdate: (sp) => live.push(sp),
    });
    expect(live.length).toBe(1);
    expect(sculptOf(res.spec!)).toMatchObject({ twistPerFloorDeg: -2, taperTopRatio: 1, cornerChamferM: 0 });
    expect(res.spec!.massing.tiers!.map((t) => t.offsetXFrac)).toEqual([0.25, -0.25]);
    expect(res.spec!.facade).toMatchObject({ pattern: 'vertical-louvres', glassHex: '#8a6a3a', glassOpacity: 0.78, podiumHex: null });
    expect(res.spec!.customElements![0]).toMatchObject({ id: 'arcade', kind: 'arch', repeatCount: 5, material: 'stone' });

    // Gemini 4: the same tools, function-call style
    let call = 0;
    globalThis.fetch = (async () => {
      call++;
      if (call === 1)
        return jsonResponse({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: 'sculpt_custom_elements', args: { mode: 'add', elements: [{ id: 'spire', kind: 'spire', anchor: 'roof', heightM: 14, material: 'metal' }] } } }],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
        });
      return jsonResponse({
        candidates: [{ content: { role: 'model', parts: [{ text: 'Added a metal spire.' }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
      });
    }) as unknown as typeof fetch;
    const g = await runBuildingAgent({
      modelId: 'gemini-4-carbon',
      apiKey: FAKE_KEYS.google,
      prompt: 'Add a spire',
      site: SITE,
      currentSpec: res.spec,
      history: res.messages,
      onSpecUpdate: () => {},
    });
    expect(g.spec!.customElements!.map((e) => e.id)).toEqual(['arcade', 'spire']);
    expect(g.spec!.massing.tiers!.length).toBe(2);
  });
});
