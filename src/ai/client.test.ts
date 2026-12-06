// Tests for the browser AI client. The network is stubbed at `fetch`, so every call runs the real AI SDK and provider
// request/response code against canned Claude, OpenAI and Gemini payloads; no real key or request ever leaves the test.
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import { APICallError, generateText, JSONParseError, RetryError, TypeValidationError } from 'ai';
import { CUSTOM_PRESETS, CustomBuildingSpecSchema, MASSING_STYLES, type CustomBuildingSpec } from '../engine/customSpec';
import {
  AI_PROVIDERS,
  AiClientError,
  buildSystemPrompt,
  buildUserPrompt,
  createProviderModel,
  formatAiError,
  generateCustomBuildingSpec,
  normalizeAiSpec,
  redactSecrets,
  specResponseSchema,
  type AiProviderId,
  type GenerateSpecArgs,
  type SiteBriefContext,
} from './client';

const PROVIDERS: AiProviderId[] = ['anthropic', 'openai', 'google'];
const KEYS: Record<AiProviderId, string> = {
  anthropic: 'sk-ant-api03-unit-test-key-0123456789abcdef',
  openai: 'sk-proj-unittestkey0123456789abcdefghij',
  google: 'AIzaSyUnitTestKey0123456789abcdefghijk',
};
const SITE: SiteBriefContext = {
  areaM2: 2400,
  zone: 'ย.7',
  roadsSummary: 'Soi Ari 4, an 8 m public road, along the north edge',
  stationSummary: 'BTS Ari 420 m away',
  farCap: 5,
  midRiseAvailable: true,
  highRiseAvailable: false,
  highRiseReason: 'no frontage on a public road at least 10 m wide',
};
const BRIEF = 'Tropical teak wellness resort with a rooftop pool and koi garden';
const HOTEL = CUSTOM_PRESETS[0].spec;
const MIXED = CUSTOM_PRESETS[1].spec;

const args = (provider: AiProviderId, extra: Partial<GenerateSpecArgs> = {}): GenerateSpecArgs => ({
  provider,
  apiKey: KEYS[provider],
  prompt: BRIEF,
  site: SITE,
  ...extra,
});

/** Await a promise that must reject, and return what it rejected with. */
async function rejection(promise: Promise<unknown>): Promise<AiClientError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(AiClientError);
    return err as AiClientError;
  }
  throw new Error('expected the promise to reject');
}

// ---------------------------------------------------------------------------------------------------------------------
// fetch stub

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
  // Parsed JSON request body; its shape differs per provider.
  body: any;
  signal: AbortSignal | null | undefined;
}

const requests: CapturedRequest[] = [];
let restoreFetch: (() => void) | undefined;

function stubFetch(respond: (req: CapturedRequest) => Response | Promise<Response>) {
  restoreFetch?.();
  requests.length = 0;
  // Bun's fetch type also carries `preconnect`, which a stub has no use for.
  const stub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: CapturedRequest = {
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal,
    };
    requests.push(req);
    return respond(req);
  };
  const spy = spyOn(globalThis, 'fetch').mockImplementation(stub as typeof fetch);
  restoreFetch = () => spy.mockRestore();
}

afterEach(() => {
  restoreFetch?.();
  restoreFetch = undefined;
});

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** A successful completion whose text is `text`, in each provider's wire format. */
function completion(provider: AiProviderId, text: string): Response {
  switch (provider) {
    case 'anthropic':
      return reply({
        type: 'message',
        id: 'msg_test',
        model: 'claude-sonnet-4-5',
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 900, output_tokens: 700 },
      });
    case 'openai':
      return reply({
        id: 'resp_test',
        created_at: 1765000000,
        model: 'gpt-5.2',
        output: [{ type: 'message', role: 'assistant', id: 'msg_test', content: [{ type: 'output_text', text, annotations: [] }] }],
        usage: { input_tokens: 900, output_tokens: 700 },
      });
    case 'google':
      return reply({
        candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 700, totalTokenCount: 1600 },
      });
  }
}

/** Model output at and past the schema's edges; sanitising must lift it to the legal minimums. */
function edgeOutput() {
  const raw = structuredClone(MIXED) as Record<string, any>;
  raw.program.groundFloorHeight = 3.5; // condo over shops needs ≥ 3.8 m
  raw.program.typicalFloorHeight = 2.6; // residential floors ≥ 2.75 m
  raw.program.avgUnitArea = 15; // condo units ≥ 20 m²
  raw.facade.primaryHex = '#D0B08E';
  raw.facade.windowBays = 4.4;
  raw.rationale = 'Lush biophilic planters soften every third floor. '.repeat(12);
  return raw;
}

// ---------------------------------------------------------------------------------------------------------------------

describe('AI_PROVIDERS', () => {
  it('lists Claude, OpenAI / Codex and Gemini, each with a default model from its own list', () => {
    expect(AI_PROVIDERS.map((p) => p.id)).toEqual(['anthropic', 'openai', 'google']);
    expect(AI_PROVIDERS.map((p) => p.label)).toEqual(['Claude', 'OpenAI / Codex', 'Gemini']);
    for (const p of AI_PROVIDERS) {
      expect(p.keyPlaceholder.length).toBeGreaterThan(0);
      expect(p.keyHint.length).toBeGreaterThan(0);
      expect(p.models.map((m) => m.id)).toContain(p.defaultModel);
      expect(new Set(p.models.map((m) => m.id)).size).toBe(p.models.length);
      for (const m of p.models) expect(m.label.length).toBeGreaterThan(0);
    }
  });

  it('offers the agreed model line-up', () => {
    const ids = Object.fromEntries(AI_PROVIDERS.map((p) => [p.id, { default: p.defaultModel, models: p.models.map((m) => m.id) }]));
    expect(ids.anthropic).toEqual({ default: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'] });
    expect(ids.openai).toEqual({ default: 'gpt-5.2', models: ['gpt-5.2', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'] });
    expect(ids.google).toEqual({ default: 'gemini-2.5-flash', models: ['gemini-2.5-flash', 'gemini-2.5-pro'] });
  });
});

describe('buildSystemPrompt', () => {
  it('describes the real plot: zone, area, FAR cap and buildable floor area, roads and transit', () => {
    const prompt = buildSystemPrompt(SITE);
    expect(prompt).toContain('2013 Bangkok Comprehensive Plan');
    expect(prompt).toContain('ย.7 (high-density residential)');
    expect(prompt).toContain('plot area 2,400 m²');
    expect(prompt).toContain('FAR cap 5, so at most about 12,000 m² of gross floor area');
    expect(prompt).toContain(`Roads: ${SITE.roadsSummary}`);
    expect(prompt).toContain(`Transit: ${SITE.stationSummary}`);
  });

  it('explains that every field renders in 3D and drives the compliance checks', () => {
    const prompt = buildSystemPrompt(SITE);
    expect(prompt).toContain('live 3D model');
    expect(prompt).toContain('deterministic Bangkok compliance checks');
    expect(prompt).toMatch(/distinctive, imaginative choices/);
  });

  it('steers a plot without high-rise toward a striking mid-rise and asks for the reason', () => {
    const prompt = buildSystemPrompt(SITE);
    expect(prompt).toContain('High-rise (23 m or taller): NOT allowed (no frontage on a public road at least 10 m wide).');
    expect(prompt).toContain('massing "courtyard-u" or "terraced-ziggurat"');
    expect(prompt).toContain('preferredRegime "B"');
    expect(prompt).toContain('why it stays mid-rise');
    expect(prompt).not.toContain('High-rise is allowed here');
  });

  it('opens up tower forms when high-rise is allowed', () => {
    const prompt = buildSystemPrompt({ ...SITE, highRiseAvailable: true, highRiseReason: undefined });
    expect(prompt).toContain('High-rise (23 m or taller): allowed.');
    expect(prompt).toContain('High-rise is allowed here');
    expect(prompt).toContain('"tower-podium"');
    expect(prompt).toContain('midTowerSkyGarden for towers of 10+ floors');
    expect(prompt).not.toContain('NOT allowed');
  });

  it('keeps a plot that fits neither regime compact and low', () => {
    const prompt = buildSystemPrompt({ ...SITE, midRiseAvailable: false });
    expect(prompt).toContain('Mid-rise (roof deck under 23 m): not available on this plot.');
    expect(prompt).toContain('maxStoreys 4 or fewer');
  });

  it('always carries the conversational refinement rules', () => {
    const prompt = buildSystemPrompt(SITE);
    expect(prompt).toContain('CONVERSATIONAL REFINEMENT');
    expect(prompt).toContain('<current_design>');
    expect(prompt).toContain('keep every field they did not ask to change');
  });

  it('degrades gracefully when site figures are missing', () => {
    const prompt = buildSystemPrompt({ ...SITE, areaM2: Number.NaN, roadsSummary: '  ', stationSummary: '' });
    expect(prompt).toContain('plot area unknown m²');
    expect(prompt).toContain('Roads: not specified');
    expect(prompt).toContain('Transit: not specified');
    expect(prompt).not.toContain('NaN');
  });
});

describe('buildUserPrompt', () => {
  it('wraps a fresh brief without any refinement context', () => {
    for (const previous of [undefined, null]) {
      const prompt = buildUserPrompt(`  ${BRIEF}  `, previous);
      expect(prompt).toContain(`<builder_brief>\n${BRIEF}\n</builder_brief>`);
      expect(prompt).not.toContain('<current_design>');
    }
  });

  it('includes the previous spec as JSON plus refinement instructions when refining', () => {
    const prompt = buildUserPrompt('Make the crown a stepped lantern', HOTEL);
    expect(prompt).toContain(`<current_design>\n${JSON.stringify(HOTEL, null, 2)}\n</current_design>`);
    expect(prompt).toContain('<builder_request>\nMake the crown a stepped lantern\n</builder_request>');
    expect(prompt).toContain('refining the current design');
    expect(prompt).toContain('Keep every field of <current_design> unchanged unless the request');
  });
});

describe('createProviderModel', () => {
  it('builds each provider with its default model, or a custom model id', async () => {
    const prefixes: Record<AiProviderId, string> = { anthropic: 'anthropic', openai: 'openai', google: 'google' };
    for (const info of AI_PROVIDERS) {
      const model = await createProviderModel(info.id, KEYS[info.id]);
      expect(model.modelId).toBe(info.defaultModel);
      expect(model.provider).toStartWith(prefixes[info.id]);
      expect((await createProviderModel(info.id, KEYS[info.id], '  ')).modelId).toBe(info.defaultModel);
    }
    expect((await createProviderModel('openai', KEYS.openai, ' o4-mini ')).modelId).toBe('o4-mini');
    expect((await createProviderModel('openai', KEYS.openai, 'gpt-5.1-codex')).modelId).toBe('gpt-5.1-codex');
    expect((await createProviderModel('google', KEYS.google, 'gemini-2.5-pro')).modelId).toBe('gemini-2.5-pro');
  });

  it('sends Claude requests with the direct-browser-access header and the trimmed key', async () => {
    stubFetch(() => completion('anthropic', 'pong'));
    await generateText({ model: await createProviderModel('anthropic', `  ${KEYS.anthropic}\n`), prompt: 'ping' });
    expect(requests[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(requests[0].headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(requests[0].headers['x-api-key']).toBe(KEYS.anthropic);
  });

  it('sends OpenAI requests to the Responses API with a bearer key', async () => {
    stubFetch(() => completion('openai', 'pong'));
    await generateText({ model: await createProviderModel('openai', KEYS.openai), prompt: 'ping' });
    expect(requests[0].url).toBe('https://api.openai.com/v1/responses');
    expect(requests[0].headers.authorization).toBe(`Bearer ${KEYS.openai}`);
  });

  it('sends Gemini requests with the key in a header, never in the URL', async () => {
    stubFetch(() => completion('google', 'pong'));
    await generateText({ model: await createProviderModel('google', KEYS.google), prompt: 'ping' });
    expect(requests[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(requests[0].headers['x-goog-api-key']).toBe(KEYS.google);
    expect(requests[0].url).not.toContain(KEYS.google);
  });
});

describe('specResponseSchema', () => {
  type Node = {
    properties?: Record<string, Node>;
    anyOf?: Node[];
    required?: string[];
    additionalProperties?: unknown;
    [k: string]: unknown;
  };
  const walk = (node: Node, visit: (n: Node, path: string) => void, path = '') => {
    visit(node, path);
    for (const [key, child] of Object.entries(node.properties ?? {})) walk(child, visit, path ? `${path}.${key}` : key);
    for (const branch of node.anyOf ?? []) walk(branch, visit, path);
  };

  it('is OpenAI strict-mode compatible: every property required, objects closed, no default or length keywords', () => {
    let objects = 0;
    walk(specResponseSchema() as Node, (node, path) => {
      for (const banned of ['default', 'minLength', 'maxLength']) expect({ path, has: banned in node }).toEqual({ path, has: false });
      if (node.properties) {
        objects++;
        expect(node.required).toEqual(Object.keys(node.properties));
        expect(node.additionalProperties).toBe(false);
      }
    });
    expect(objects).toBe(7); // the spec root plus program, massing, facade, crown, roof and openArea
  });

  it('keeps the spec enums and numeric ranges, and describes every field for the model', () => {
    const schema = specResponseSchema() as Node;
    const props = schema.properties!;
    expect(props.massing.properties!.style.enum).toEqual([...MASSING_STYLES]);
    expect(props.program.properties!.avgUnitArea).toMatchObject({ type: 'number', minimum: 15, maximum: 160 });
    expect(props.name.description).toContain('At most 40 characters.');
    const expectDescribed = (node: Node, path = '') => {
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        const at = path ? `${path}.${key}` : key;
        expect({ at, described: typeof child.description === 'string' && child.description.length > 0 }).toEqual({ at, described: true });
        expectDescribed(child, at);
      }
    };
    expectDescribed(schema);
  });
});

describe('normalizeAiSpec', () => {
  it('returns every built-in preset unchanged', () => {
    for (const preset of CUSTOM_PRESETS) expect(normalizeAiSpec(structuredClone(preset.spec))).toEqual(preset.spec);
  });

  it('parses, clamps and rounds out-of-range model values, then applies the legal minimums', () => {
    const raw = structuredClone(MIXED) as Record<string, any>;
    raw.name = '  Sky Garden Lofts  ';
    raw.rationale = 'word '.repeat(120);
    raw.program = { ...raw.program, groundFloorHeight: '3.5', typicalFloorHeight: 9, avgUnitArea: 500, unitLabel: 'Lofts' };
    raw.massing = { ...raw.massing, style: 'Tower Podium', maxStoreys: 60.4, towerDepth: 5, preferredRegime: 'c' };
    raw.facade = { ...raw.facade, primaryHex: '#ABCDEF', accentHex: 'teal', windowBays: 3.6, finSpacing: '2.4', greenWallEvery: -2 };
    raw.crown = { ...raw.crown, style: 'gothic-spire' };
    raw.openArea = { ...raw.openArea, pathLighting: 'false' };
    raw.program.stricterParkingPerSqm = 0;

    const spec = normalizeAiSpec(raw);
    expect(() => CustomBuildingSpecSchema.parse(spec)).not.toThrow();
    expect(spec.name).toBe('Sky Garden Lofts');
    expect(spec.rationale.length).toBeLessThanOrEqual(320);
    expect(spec.rationale).toEndWith('…');
    expect(spec.program).toMatchObject({
      groundFloorHeight: 3.8,
      typicalFloorHeight: 4.8,
      avgUnitArea: 160,
      unitLabel: 'lofts',
      stricterParkingPerSqm: null,
    });
    expect(spec.massing).toMatchObject({ style: 'tower-podium', maxStoreys: 45, towerDepth: 16, preferredRegime: 'C' });
    expect(spec.facade).toMatchObject({ primaryHex: '#abcdef', accentHex: '#8d6b43', windowBays: 4, finSpacing: 2.4, greenWallEvery: 0 });
    expect(spec.crown.style).toBe('illuminated-halo');
    expect(spec.openArea.pathLighting).toBe(false);
  });

  it('fills missing sections from the schema defaults', () => {
    const spec = normalizeAiSpec({ name: 'Quiet Block', tagline: 'A calm, efficient condo', legalBasis: 'condo' });
    expect(() => CustomBuildingSpecSchema.parse(spec)).not.toThrow();
    expect(spec.massing.style).toBe('auto');
    expect(spec.facade.cladding).toBe('tropical-teak');
    expect(spec.program.avgUnitArea).toBe(38);
  });

  it('removes street retail from offices before applying the office ground-floor minimum', () => {
    const raw = structuredClone(CUSTOM_PRESETS[3].spec) as Record<string, any>;
    raw.program = { ...raw.program, groundRetailShare: 0.4, groundFloorHeight: 3.9 };
    expect(normalizeAiSpec(raw).program).toMatchObject({ groundRetailShare: 0, groundFloorHeight: 4.0 });
  });

  it('rejects output with no usable name or legal basis', () => {
    expect(() => normalizeAiSpec({ tagline: 'A tower', legalBasis: 'castle' })).toThrow();
    expect(() => normalizeAiSpec('not even an object')).toThrow();
  });
});

describe('generateCustomBuildingSpec', () => {
  for (const provider of PROVIDERS) {
    it(`returns a sanitised spec from ${provider}`, async () => {
      stubFetch(() => completion(provider, JSON.stringify(edgeOutput())));
      const spec = await generateCustomBuildingSpec(args(provider));
      expect(requests).toHaveLength(1);
      expect(spec.name).toBe(MIXED.name);
      expect(spec.program).toMatchObject({ groundFloorHeight: 3.8, typicalFloorHeight: 2.75, avgUnitArea: 20 });
      expect(spec.facade).toMatchObject({ primaryHex: '#d0b08e', windowBays: 4 });
      expect(spec.rationale.length).toBeLessThanOrEqual(320);
      expect(() => CustomBuildingSpecSchema.parse(spec)).not.toThrow();
      const body = JSON.stringify(requests[0].body);
      expect(body).toContain('plot area 2,400 m²');
      expect(body).toContain(BRIEF);
    });
  }

  it('asks Claude for native structured output with a rate-limit-friendly request', async () => {
    stubFetch(() => completion('anthropic', JSON.stringify(HOTEL)));
    await generateCustomBuildingSpec(args('anthropic'));
    const { headers, body } = requests[0];
    expect(headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(body).toMatchObject({ model: 'claude-sonnet-4-5', temperature: 0.5, max_tokens: 4096 });
    expect(body.output_config.format.type).toBe('json_schema'); // constrained decoding, not a forced tool call
    expect(body.tools).toBeUndefined();
    expect(JSON.stringify(body.system)).toContain('senior Bangkok architect');
  });

  it('uses OpenAI strict structured outputs and leaves sampling to reasoning models', async () => {
    stubFetch(() => completion('openai', JSON.stringify(HOTEL)));
    await generateCustomBuildingSpec(args('openai'));
    const { body } = requests[0];
    expect(body.model).toBe('gpt-5.2');
    expect(body.temperature).toBeUndefined();
    expect(body.text.format).toMatchObject({ type: 'json_schema', strict: true, name: 'custom_building_spec' });
    expect(body.text.format.schema).toEqual(JSON.parse(JSON.stringify(specResponseSchema())));
  });

  it('makes warning-free requests with every model in the catalog', async () => {
    // The SDK reports unsupported or deprecated settings (e.g. temperature on a reasoning model) as warnings.
    const warnings: unknown[] = [];
    const previous = globalThis.AI_SDK_LOG_WARNINGS;
    globalThis.AI_SDK_LOG_WARNINGS = ((options: { warnings: unknown[] }) => {
      warnings.push(...options.warnings);
    }) as typeof globalThis.AI_SDK_LOG_WARNINGS;
    try {
      for (const info of AI_PROVIDERS) {
        for (const model of info.models) {
          stubFetch(() => completion(info.id, JSON.stringify(HOTEL)));
          expect(await generateCustomBuildingSpec(args(info.id, { model: model.id }))).toEqual(HOTEL);
          expect(requests[0].body.model ?? requests[0].url).toContain(model.id);
        }
      }
    } finally {
      globalThis.AI_SDK_LOG_WARNINGS = previous;
    }
    expect(warnings).toEqual([]);
  });

  it('sends temperature 0.5 to OpenAI models that support it', async () => {
    stubFetch(() => completion('openai', JSON.stringify(HOTEL)));
    await generateCustomBuildingSpec(args('openai', { model: 'gpt-4.1' }));
    expect(requests[0].body).toMatchObject({ model: 'gpt-4.1', temperature: 0.5 });
  });

  it('asks Gemini for JSON that follows the response schema', async () => {
    stubFetch(() => completion('google', JSON.stringify(HOTEL)));
    await generateCustomBuildingSpec(args('google', { model: 'gemini-2.5-pro' }));
    const { url, body } = requests[0];
    expect(url).toEndWith('/models/gemini-2.5-pro:generateContent');
    expect(body.generationConfig).toMatchObject({ temperature: 0.5, responseMimeType: 'application/json' });
    expect(body.generationConfig.responseJsonSchema.required).toEqual(Object.keys(specResponseSchema().properties ?? {}));
  });

  it('sends the previous design and the requested change when refining', async () => {
    const refined: CustomBuildingSpec = { ...HOTEL, crown: { ...HOTEL.crown, style: 'stepped-lantern' } };
    stubFetch(() => completion('anthropic', JSON.stringify(refined)));
    const spec = await generateCustomBuildingSpec(
      args('anthropic', { prompt: 'Swap the crown for a stepped lantern', previousSpec: HOTEL }),
    );
    expect(spec).toEqual(refined);
    const body = JSON.stringify(requests[0].body);
    expect(body).toContain('<current_design>');
    expect(body).toContain(HOTEL.tagline);
    expect(body).toContain('Swap the crown for a stepped lantern');
  });

  it('rejects a blank API key or brief before any network call', async () => {
    stubFetch(() => completion('anthropic', JSON.stringify(HOTEL)));
    const noKey = await rejection(generateCustomBuildingSpec(args('anthropic', { apiKey: '  \n ' })));
    expect(noKey).toMatchObject({ code: 'missing-key', provider: 'anthropic' });
    expect(noKey.message).toBe('Paste your Claude API key first. You can create one at console.anthropic.com.');
    const noBrief = await rejection(generateCustomBuildingSpec(args('google', { prompt: ' \t ' })));
    expect(noBrief.code).toBe('invalid-prompt');
    expect(noBrief.message).toStartWith('Describe the building you want first');
    const tooLong = await rejection(generateCustomBuildingSpec(args('openai', { prompt: 'x'.repeat(4001) })));
    expect(tooLong.message).toContain('under 4,000 characters');
    expect(requests).toHaveLength(0);
  });

  it('catches a key pasted for the wrong provider, or one with stray characters', async () => {
    stubFetch(() => completion('openai', JSON.stringify(HOTEL)));
    const wrong = await rejection(generateCustomBuildingSpec(args('openai', { apiKey: KEYS.anthropic })));
    expect(wrong.code).toBe('invalid-key');
    expect(wrong.message).toBe(
      'That looks like a Claude key, not an OpenAI key. Switch the provider to Claude, or paste a key from platform.openai.com.',
    );
    expect(wrong.message).not.toContain(KEYS.anthropic);
    const spaced = await rejection(generateCustomBuildingSpec(args('google', { apiKey: 'AIza Sy key with spaces' })));
    expect(spaced.message).toContain('spaces or unusual characters');
    expect(requests).toHaveLength(0);
  });

  it('propagates the AbortSignal to the network request and reports cancellation plainly', async () => {
    const controller = new AbortController();
    let markCalled = () => {};
    const called = new Promise<void>((resolve) => (markCalled = resolve));
    stubFetch(
      (req) =>
        new Promise<Response>((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(req.signal?.reason), { once: true });
          markCalled();
        }),
    );
    const pending = generateCustomBuildingSpec(args('google', { signal: controller.signal }));
    await called;
    expect(requests[0].signal?.aborted).toBe(false);
    controller.abort();
    const err = await rejection(pending);
    expect(err).toMatchObject({ name: 'AbortError', code: 'cancelled', message: 'Request cancelled.' });
    expect(requests[0].signal?.aborted).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('does not call the provider when the signal is already aborted', async () => {
    stubFetch(() => completion('openai', JSON.stringify(HOTEL)));
    const controller = new AbortController();
    controller.abort();
    const err = await rejection(generateCustomBuildingSpec(args('openai', { signal: controller.signal })));
    expect(err).toMatchObject({ name: 'AbortError', code: 'cancelled' });
    expect(requests).toHaveLength(0);
  });

  it('explains a rejected key (401) without retrying', async () => {
    stubFetch(() => reply({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    const err = await rejection(generateCustomBuildingSpec(args('anthropic')));
    expect(err).toMatchObject({ code: 'invalid-key', status: 401, provider: 'anthropic' });
    expect(err.message).toBe(
      "Claude rejected this API key, or it can't use this model. Check the key at console.anthropic.com and try again.",
    );
    expect(requests).toHaveLength(1);
  });

  it('explains a rate limit (429) once the retries are spent', async () => {
    stubFetch(() =>
      reply({ error: { message: 'Rate limit reached for gpt-5.2', type: 'requests', code: 'rate_limit_exceeded' } }, 429, {
        'retry-after-ms': '0',
      }),
    );
    const err = await rejection(generateCustomBuildingSpec(args('openai')));
    expect(err).toMatchObject({ code: 'rate-limit', status: 429 });
    expect(err.message).toContain('rate limit or usage quota');
    expect(requests).toHaveLength(3); // first try plus the SDK's two retries
  });

  it('never leaks the key when a provider echoes it back in an error', async () => {
    stubFetch(() => reply({ error: { code: 400, message: `Unexpected header value ${KEYS.google}`, status: 'INVALID_ARGUMENT' } }, 400));
    const err = await rejection(generateCustomBuildingSpec(args('google')));
    expect(err.code).toBe('unknown');
    expect(err.message).toBe('Something went wrong talking to Gemini: Unexpected header value [redacted key]');
    expect(err.message).not.toContain(KEYS.google);
    expect(JSON.stringify(err)).not.toContain(KEYS.google);
  });

  it('reports output that is not a usable design as a friendly, retryable error', async () => {
    stubFetch(() => completion('openai', 'Sorry, I can only help with residential projects.'));
    const err = await rejection(generateCustomBuildingSpec(args('openai')));
    expect(err.code).toBe('bad-output');
    expect(err.message).toBe('OpenAI replied, but not with a usable building design. Please try again or rephrase your request.');
  });

  it('reports network and CORS failures plainly', async () => {
    stubFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const err = await rejection(generateCustomBuildingSpec(args('anthropic')));
    expect(err.code).toBe('network');
    expect(err.message).toStartWith("Couldn't reach Claude.");
  });
});

describe('formatAiError', () => {
  const apiError = (statusCode: number | undefined, message: string) =>
    new APICallError({ message, url: 'https://api.example.test/v1', requestBodyValues: {}, statusCode });
  const cases: [string, unknown, AiProviderId, RegExp][] = [
    ['a 401', apiError(401, 'invalid x-api-key'), 'anthropic', /^Claude rejected this API key.*console\.anthropic\.com/],
    ['a 403', apiError(403, 'Project does not have access to model gpt-5.2'), 'openai', /^OpenAI rejected this API key/],
    [
      "Gemini's 400 for a bad key",
      apiError(400, 'API key not valid. Please pass a valid API key.'),
      'google',
      /^Gemini rejected this API key/,
    ],
    [
      'a 429 wrapped by the retry loop',
      new RetryError({ message: 'Failed after 3 attempts', reason: 'maxRetriesExceeded', errors: [apiError(429, 'Rate limit reached')] }),
      'openai',
      /rate limit or usage quota.*platform\.openai\.com/,
    ],
    [
      'an empty credit balance',
      apiError(400, 'Your credit balance is too low to access the Anthropic API.'),
      'anthropic',
      /billing isn't set up/,
    ],
    ['a 404 for an unknown model', apiError(404, 'model: claude-nope'), 'anthropic', /^This Claude model isn't available/],
    ['a 529 overload', apiError(529, 'Overloaded'), 'anthropic', /busy or temporarily down/],
    ['an abort', new DOMException('The operation was aborted.', 'AbortError'), 'google', /^Request cancelled\.$/],
    ['a timeout', new DOMException('The operation timed out.', 'TimeoutError'), 'google', /^Gemini took too long/],
    ["Chrome's CORS/network failure", new TypeError('Failed to fetch'), 'anthropic', /^Couldn't reach Claude/],
    ["Firefox's network failure", new TypeError('NetworkError when attempting to fetch resource.'), 'openai', /^Couldn't reach OpenAI/],
    ["Safari's network failure", new TypeError('Load failed'), 'google', /^Couldn't reach Gemini/],
    ['a refused connection', apiError(undefined, 'Cannot connect to API: ECONNREFUSED'), 'openai', /^Couldn't reach OpenAI/],
    [
      'a schema mismatch',
      new TypeValidationError({ value: {}, cause: new Error('name is required') }),
      'openai',
      /not with a usable building design/,
    ],
    [
      'malformed JSON',
      new JSONParseError({ text: '{oops', cause: new Error('Unexpected token') }),
      'google',
      /not with a usable building design/,
    ],
    [
      "Chrome's failed lazy chunk",
      new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/ai.js'),
      'anthropic',
      /^The AI tools didn't finish loading.*reload the page/,
    ],
    ["Safari's failed lazy chunk", new TypeError('Importing a module script failed.'), 'google', /^The AI tools didn't finish loading/],
  ];
  for (const [label, err, provider, expected] of cases) {
    it(`maps ${label}`, () => expect(formatAiError(err, provider)).toMatch(expected));
  }

  it('does not mistake a programming error for a network failure', () => {
    expect(formatAiError(new TypeError("Cannot read properties of undefined (reading 'x')"), 'openai')).toBe(
      "Something went wrong talking to OpenAI: Cannot read properties of undefined (reading 'x')",
    );
  });

  it('redacts the key from provider details, even when the detail is cut short', () => {
    const message = formatAiError(apiError(418, `Bad header ${KEYS.anthropic} ${'padding '.repeat(40)}`), 'anthropic', KEYS.anthropic);
    expect(message).toStartWith('Something went wrong talking to Claude: Bad header [redacted key] padding');
    expect(message).not.toContain(KEYS.anthropic);
    expect(message.length).toBeLessThan(220);
    expect(formatAiError(new Error(`boom ${KEYS.google}`), 'google')).toBe('Something went wrong talking to Gemini: boom [redacted key]');
  });

  it('passes AiClientError messages through and tolerates an unknown provider id', () => {
    expect(formatAiError(new AiClientError('timeout', 'Too slow.'), 'openai')).toBe('Too slow.');
    expect(formatAiError(new TypeError('Failed to fetch'), 'mystery' as AiProviderId)).toStartWith("Couldn't reach the AI provider.");
  });
});

describe('key safety', () => {
  it('client.ts never touches browser storage or cookies, and never logs', () => {
    const source = readFileSync(new URL('./client.ts', import.meta.url), 'utf8');
    // The console pattern matches calls such as console.log( but not the console.anthropic.com hostname in help text.
    const consoleCall = /\bconsole\s*\.\s*\w+\s*\(/;
    expect('console.log(apiKey)').toMatch(consoleCall);
    expect('Check the key at console.anthropic.com.').not.toMatch(consoleCall);
    for (const banned of [/localStorage/, /sessionStorage/, /document\.cookie/, consoleCall]) expect(source).not.toMatch(banned);
  });

  it('client.ts imports the AI SDK lazily, so it stays out of the initial bundle', () => {
    const source = readFileSync(new URL('./client.ts', import.meta.url), 'utf8');
    const eagerSdkImport = /^import(?!\s+type\b)[^;]*?from\s+['"](ai|@ai-sdk\/[\w-]+)['"]/m;
    expect("import { generateText } from 'ai';").toMatch(eagerSdkImport);
    expect("import type { JSONSchema7 } from 'ai';").not.toMatch(eagerSdkImport);
    expect(source).not.toMatch(eagerSdkImport);
    for (const lazy of ["import('ai')", "import('@ai-sdk/anthropic')", "import('@ai-sdk/openai')", "import('@ai-sdk/google')"]) {
      expect(source).toContain(lazy);
    }
  });

  it('never writes the API key to the console, on success or failure', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) => spyOn(console, method).mockImplementation(() => {}));
    try {
      stubFetch(() => completion('openai', JSON.stringify(HOTEL)));
      await generateCustomBuildingSpec(args('openai'));
      stubFetch(() =>
        reply({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } }, 401),
      );
      await rejection(generateCustomBuildingSpec(args('openai')));
      const show = (v: unknown) => (v instanceof Error ? `${v.message} ${v.stack}` : typeof v === 'string' ? v : JSON.stringify(v));
      const logged = spies.flatMap((spy) => spy.mock.calls.map((call) => call.map(show).join(' '))).join('\n');
      expect(logged).not.toContain(KEYS.openai);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('redactSecrets strips the exact key and anything shaped like a provider key', () => {
    expect(redactSecrets(`bad key ${KEYS.openai}!`, KEYS.openai)).toBe('bad key [redacted key]!');
    for (const key of Object.values(KEYS)) expect(redactSecrets(`echo ${key}`)).toBe('echo [redacted key]');
    expect(redactSecrets('proxy-token-123456789 rejected', 'proxy-token-123456789')).toBe('[redacted key] rejected');
    expect(redactSecrets('nothing secret here', 'short')).toBe('nothing secret here');
  });
});
