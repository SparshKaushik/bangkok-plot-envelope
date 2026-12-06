// Browser-only, multi-provider AI client: turns a builder's plain-English brief into a validated CustomBuildingSpec.
// Claude, OpenAI and Gemini are called straight from the browser through the Vercel AI SDK with the builder's own key,
// which is used for the request only and never persisted or logged. Output is schema-constrained, clamped into bounds
// and passed through sanitizeCustomSpec; the deterministic ย.7 engine still enforces every legal rule on the result.
// The SDK and each provider are imported on first use, so they stay out of the initial app bundle.
import type { JSONSchema7 } from 'ai';
import { z } from 'zod';
import { CustomBuildingSpecSchema, sanitizeCustomSpec, type CustomBuildingSpec } from '../engine/customSpec';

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
      { id: 'o4-mini', label: 'o4-mini (reasoning)' },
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

// ---------------------------------------------------------------------------------------------------------------------
// Errors

export type AiErrorCode =
  | 'missing-key'
  | 'invalid-key'
  | 'invalid-prompt'
  | 'cancelled'
  | 'timeout'
  | 'rate-limit'
  | 'model-unavailable'
  | 'provider-unavailable'
  | 'network'
  | 'bad-output'
  | 'unknown';

/** Error thrown by this client. `message` is short, plain English and safe to show; it never contains the API key. */
export class AiClientError extends Error {
  readonly code: AiErrorCode;
  readonly provider?: AiProviderId;
  /** HTTP status from the provider, when there was one. */
  readonly status?: number;

  constructor(code: AiErrorCode, message: string, options: { provider?: AiProviderId; status?: number } = {}) {
    super(message);
    // Cancellations look like a native abort so UI code can ignore them with the usual `name === 'AbortError'` check.
    this.name = code === 'cancelled' ? 'AbortError' : 'AiClientError';
    this.code = code;
    this.provider = options.provider;
    this.status = options.status;
  }
}

const PROVIDER_HELP: Record<AiProviderId, { name: string; console: string }> = {
  anthropic: { name: 'Claude', console: 'console.anthropic.com' },
  openai: { name: 'OpenAI', console: 'platform.openai.com' },
  google: { name: 'Gemini', console: 'aistudio.google.com' },
};
const UNKNOWN_HELP = { name: 'the AI provider', console: "your AI provider's console" };

const REDACTED = '[redacted key]';
const KEY_PATTERNS = [/sk-ant-[\w-]{8,}/g, /sk-[\w-]{20,}/g, /AIza[\w-]{20,}/g];

/** Remove the given API key, and anything shaped like a Claude, OpenAI or Gemini key, from text before it is shown. */
export function redactSecrets(text: string, apiKey?: string): string {
  let out = text;
  const key = apiKey?.trim();
  if (key && key.length >= 8) out = out.split(key).join(REDACTED);
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const errorName = (e: unknown): string | undefined =>
  (isRecord(e) || e instanceof Error) && typeof e.name === 'string' ? e.name : undefined;
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : typeof e === 'string' ? e : '');
/** Browser wording for a blocked or failed request: Chrome, Firefox, Safari, then Node/Bun and React Native. */
const NETWORK_FAILURE = /failed to fetch|networkerror|load failed|fetch failed|network request failed/i;
/** A lazily loaded app chunk failed to download (offline, or a newer deploy replaced it): Chrome/Firefox, then Safari. */
const CHUNK_LOAD_FAILURE = /dynamically imported module|importing a module script failed/i;
const CHUNK_LOAD_MESSAGE = "The AI tools didn't finish loading. Check your internet connection, reload the page and try again.";
const BAD_OUTPUT_ERRORS = ['AI_NoObjectGeneratedError', 'AI_NoOutputGeneratedError', 'AI_TypeValidationError', 'AI_JSONParseError'];

/**
 * AI SDK errors carry a `Symbol.for('vercel.ai.error.<name>')` brand, which is exactly what their static `isInstance()`
 * checks. Testing the brand directly means classifying an error never forces the lazily loaded SDK into the bundle.
 */
function isSdkError<Fields extends object = object>(e: unknown, name: string): e is Error & Fields {
  return typeof e === 'object' && e !== null && (e as Record<symbol, unknown>)[Symbol.for(`vercel.ai.error.${name}`)] === true;
}

interface ClassifiedError {
  code: AiErrorCode;
  status?: number;
  detail?: string;
  chunkLoad?: boolean;
}

function classifyAiError(err: unknown): ClassifiedError {
  if (err instanceof AiClientError) return { code: err.code, status: err.status };
  // 429 and 5xx responses are retried first; the SDK then wraps the last failure in a RetryError.
  const e = isSdkError<{ lastError: unknown }>(err, 'AI_RetryError') ? err.lastError : err;
  const name = errorName(e);
  if (name === 'TimeoutError') return { code: 'timeout' };
  if (name === 'AbortError' || name === 'ResponseAborted') return { code: 'cancelled' };
  if (isSdkError<{ statusCode?: number; responseBody?: string }>(e, 'AI_APICallError')) {
    const status = e.statusCode;
    const text = `${e.message} ${e.responseBody ?? ''}`.toLowerCase();
    if (status === 401 || status === 403) return { code: 'invalid-key', status };
    if (status === 429 || /credit balance|insufficient_quota|exceeded your current quota|billing/.test(text)) {
      return { code: 'rate-limit', status };
    }
    // Gemini answers a bad or expired key with 400 INVALID_ARGUMENT rather than 401.
    if (/api[\s_-]?key/.test(text) && (status === 400 || status === undefined)) return { code: 'invalid-key', status };
    if (status === 404) return { code: 'model-unavailable', status };
    if (status === 408 || (status !== undefined && status >= 500)) return { code: 'provider-unavailable', status };
    if (status === undefined) return { code: 'network' };
    return { code: 'unknown', status, detail: e.message };
  }
  if (BAD_OUTPUT_ERRORS.some((sdkName) => isSdkError(e, sdkName)) || e instanceof z.ZodError) return { code: 'bad-output' };
  if (e instanceof TypeError && CHUNK_LOAD_FAILURE.test(e.message)) return { code: 'network', chunkLoad: true };
  if (e instanceof TypeError && NETWORK_FAILURE.test(e.message)) return { code: 'network' };
  return { code: 'unknown', detail: errorMessage(e) };
}

function messageFor(code: AiErrorCode, help: { name: string; console: string }, detail?: string): string {
  const { name } = help;
  switch (code) {
    case 'missing-key':
      return `Paste your ${name} API key first. You can create one at ${help.console}.`;
    case 'invalid-key':
      return `${name} rejected this API key, or it can't use this model. Check the key at ${help.console} and try again.`;
    case 'invalid-prompt':
      return 'Describe the building you want first, for example "tropical teak resort with a rooftop pool".';
    case 'cancelled':
      return 'Request cancelled.';
    case 'timeout':
      return `${name} took too long to answer. Please try again, or pick a faster model.`;
    case 'rate-limit':
      return `${name} says this key has hit its rate limit or usage quota, or billing isn't set up. Wait a minute and try again, or check plan and billing at ${help.console}.`;
    case 'model-unavailable':
      return `This ${name} model isn't available for your API key. Pick another model and try again.`;
    case 'provider-unavailable':
      return `${name} is busy or temporarily down. Please try again in a minute.`;
    case 'network':
      return `Couldn't reach ${name}. Check your internet connection, and that no VPN, firewall or ad blocker is blocking it, then try again.`;
    case 'bad-output':
      return `${name} replied, but not with a usable building design. Please try again or rephrase your request.`;
    case 'unknown':
      return detail ? `Something went wrong talking to ${name}: ${detail}` : `Something went wrong talking to ${name}. Please try again.`;
  }
}

/**
 * Turn any error from an AI call into one short, plain-English sentence for builders. Covers rejected keys (401/403),
 * rate limits, quota and billing (429), cancellations, timeouts, network/CORS failures and unusable model output. The
 * result never contains the API key: pass it as `apiKey` to redact exact echoes; key-shaped tokens are always removed.
 */
export function formatAiError(err: unknown, provider: AiProviderId, apiKey?: string): string {
  if (err instanceof AiClientError) return redactSecrets(err.message, apiKey);
  const help = PROVIDER_HELP[provider] ?? UNKNOWN_HELP;
  const { code, detail, chunkLoad } = classifyAiError(err);
  if (chunkLoad) return CHUNK_LOAD_MESSAGE;
  // Redact before clipping so a key cut in half can't slip past the exact-match redaction.
  const safeDetail = detail?.trim() ? clipText(redactSecrets(detail.trim(), apiKey), 160) : undefined;
  return redactSecrets(messageFor(code, help, safeDetail), apiKey);
}

function toAiClientError(err: unknown, provider: AiProviderId, apiKey: string): AiClientError {
  if (err instanceof AiClientError) return err;
  const { code, status } = classifyAiError(err);
  return new AiClientError(code, formatAiError(err, provider, apiKey), { provider, status });
}

// ---------------------------------------------------------------------------------------------------------------------
// Providers

const KEY_OWNERS: readonly [AiProviderId, RegExp][] = [
  ['anthropic', /^sk-ant-/],
  ['google', /^AIza/],
  ['openai', /^sk-(?!ant-)/],
];

function providerInfo(provider: AiProviderId): AiProviderInfo {
  const info = AI_PROVIDERS.find((p) => p.id === provider);
  if (!info) throw new AiClientError('unknown', 'Pick Claude, OpenAI or Gemini as the AI provider.');
  return info;
}

function resolveModelId(info: AiProviderInfo, modelId?: string): string {
  return modelId?.trim() || info.defaultModel;
}

function checkApiKey(info: AiProviderInfo, raw: unknown): string {
  const help = PROVIDER_HELP[info.id];
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) throw new AiClientError('missing-key', messageFor('missing-key', help), { provider: info.id });
  // Header values must be printable ASCII; a stray space or smart quote would otherwise surface as a vague fetch error.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new AiClientError(
      'invalid-key',
      `That ${help.name} API key has spaces or unusual characters in it. Copy it again from ${help.console}.`,
      { provider: info.id },
    );
  }
  const owner = KEY_OWNERS.find(([, pattern]) => pattern.test(key))?.[0];
  if (owner && owner !== info.id) {
    const other = PROVIDER_HELP[owner].name;
    const a = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
    throw new AiClientError(
      'invalid-key',
      `That looks like ${a(other)} key, not ${a(help.name)} key. Switch the provider to ${other}, or paste a key from ${help.console}.`,
      { provider: info.id },
    );
  }
  return key;
}

const MAX_PROMPT_CHARS = 4000;

function checkPrompt(info: AiProviderInfo, raw: unknown): string {
  const prompt = typeof raw === 'string' ? raw.trim() : '';
  if (!prompt) throw new AiClientError('invalid-prompt', messageFor('invalid-prompt', PROVIDER_HELP[info.id]), { provider: info.id });
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AiClientError(
      'invalid-prompt',
      `Please shorten your description to under ${MAX_PROMPT_CHARS.toLocaleString('en-US')} characters.`,
      { provider: info.id },
    );
  }
  return prompt;
}

/**
 * Build the AI SDK model for a provider with the builder's key. Claude needs the
 * `anthropic-dangerous-direct-browser-access` header, otherwise Anthropic refuses browser (CORS) requests from static
 * hosting. OpenAI models go through the Responses API. Unknown model IDs are passed through as custom models. Each
 * provider package is imported on first use, so builders only download the one they pick.
 */
export async function createProviderModel(provider: AiProviderId, apiKey: string, modelId?: string) {
  const info = providerInfo(provider);
  const key = apiKey.trim();
  const id = resolveModelId(info, modelId);
  switch (info.id) {
    case 'anthropic': {
      const { createAnthropic } = await import('@ai-sdk/anthropic');
      return createAnthropic({ apiKey: key, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(id);
    }
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai');
      return createOpenAI({ apiKey: key })(id);
    }
    case 'google': {
      const { createGoogle } = await import('@ai-sdk/google');
      return createGoogle({ apiKey: key })(id);
    }
  }
}

/** OpenAI reasoning models (GPT-5 family, o-series, Codex) ignore sampling settings, so only send them where honoured. */
function supportsTemperature(provider: AiProviderId, modelId: string): boolean {
  return provider !== 'openai' || /^(gpt-4|gpt-3\.5|chatgpt-4o)/i.test(modelId);
}

// ---------------------------------------------------------------------------------------------------------------------
// Response schema and lenient normalisation

/** Minimal JSON Schema node shape for the draft-7 output of z.toJSONSchema used below. */
interface SchemaNode {
  type?: string;
  description?: string;
  properties?: Record<string, SchemaNode>;
  anyOf?: SchemaNode[];
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  [keyword: string]: unknown;
}

/** What each field means and looks like, attached to the schema the model fills in. Bounds and enums come from the schema. */
const FIELD_NOTES: Record<string, string> = {
  name: 'Concept title for the card: 2–4 evocative words, e.g. "Tropical Wellness Resort".',
  tagline: 'One vivid, builder-friendly sentence that sells the concept.',
  legalBasis:
    'Bangkok legal use class that sets the statutory rules: condo = for-sale apartments; mixed = condo over street-front shops; dorm = dormitory, serviced apartments or co-living; hotel = hotel keys and suites; office = offices.',
  rationale:
    'One or two plain-English sentences on why this concept suits this plot, naming the site constraint or Bangkok rule that shaped it.',
  program: 'Floor heights, unit sizes and efficiency.',
  'program.groundFloorHeight': 'Ground floor-to-floor height in metres. Taller reads as a grander lobby or double-height shopfronts.',
  'program.typicalFloorHeight': 'Typical floor-to-floor height in metres: about 3.0 apartments, 3.2–3.5 hotel, 3.8–4.2 office.',
  'program.avgUnitArea':
    'Average unit, suite or room size in m². Bangkok condos run about 25–45 m²; condo units of 60 m² or more each need a parking bay.',
  'program.netToGross': 'Net saleable or lettable area ÷ gross floor area: about 0.62 resort hotel, 0.75 condo, 0.82 office.',
  'program.unitLabel': 'One short plural lowercase word for the KPIs, e.g. "units", "suites", "lofts", "keys", "studios".',
  'program.groundRetailShare':
    'Share of the ground floor (after the lobby) given to street-front shops and cafés: 0 = none, 0.65 = a lively retail street. Use 0 for office.',
  'program.stricterParkingPerSqm':
    'Optional developer parking target stricter than the law: 1 bay per this many m² of usable area. null = statutory minimum (usual).',
  massing: 'Overall form and tower options.',
  'massing.style':
    'Silhouette: auto = engine picks the best fit; courtyard-u = mid-rise U wrapped around a garden court; terraced-ziggurat = stepped terraces with roof gardens; tower-podium = slender tower(s) on a podium; sculpted-step = towers with sculpted set-backs.',
  'massing.maxStoreys': 'Optional storey cap for a deliberately low or boutique scheme; null = fill the legal envelope.',
  'massing.towerDepth': 'Tower floor-plate depth in metres: 16–20 slim and daylit, 22–24 typical residential, 26–30 deep office plates.',
  'massing.crownStepFloors': 'How many top floors step back to sculpt the crown of a high-rise tower (0 = flat top).',
  'massing.midTowerSkyGarden': 'Carve an open landscaped sky-garden floor partway up towers of 10 or more floors.',
  'massing.skyBridge': 'Link twin or multi-tower clusters with an enclosed sky-bridge (high-rise towers only).',
  'massing.preferredRegime':
    'Height regime: B = mid-rise with the roof under 23 m; C = high-rise (only if this plot qualifies); auto = tallest feasible.',
  facade: 'Exterior expression. Colours should form one palette.',
  'facade.cladding':
    'Main facade: tropical-teak = warm timber louvres; terracotta-breeze = Thai terracotta breeze-block screens; raw-concrete = board-formed concrete; curtain-glass = sleek reflective glazing; neo-arches = arched colonnade bays; biophilic-green = planted, vine-covered facade.',
  'facade.balcony':
    'Balconies: deep = generous outdoor living; staggered = alternating, sculptural; juliet = shallow rails; brise-soleil = sun-shading screens; none = flush facade.',
  'facade.primaryHex': 'Primary wall and slab colour, #rrggbb.',
  'facade.accentHex': 'Secondary trim and mullion accent colour, #rrggbb.',
  'facade.finFinish': 'Material of the vertical fins (slab = plain painted concrete).',
  'facade.finSpacing': 'Vertical fin spacing in metres: about 1.8–2.6 for a crisp rhythm, 4–6 for a calm facade.',
  'facade.windowBays': 'Window bays per 12 m of facade: 2 = wide loft glazing … 6 = tight studio rhythm.',
  'facade.glow': 'Colour of the lit windows at night.',
  'facade.streetLevel': 'Ground-floor frontage: shop awnings, a hotel-style porte-cochère drop-off, a shaded colonnade or a glass lobby.',
  'facade.awningHex': 'Awning and canopy accent colour at street level, #rrggbb.',
  'facade.greenWallEvery': 'Planter troughs with cascading greenery every N floors: 0 = off, 2–4 = lush.',
  crown: 'Rooftop crown sculpture and lighting.',
  'crown.style':
    'illuminated-halo = glowing LED ring; vertical-fins = tall fin crown; thai-pavilion = layered Thai roof pavilion; timber-trellis = open timber pergola; stepped-lantern = stacked glowing lantern; minimal = clean parapet.',
  'crown.accentHex': 'Crown frame and accent colour, #rrggbb.',
  'crown.glowHex': 'Crown LED light colour, #rrggbb.',
  roof: 'Roof-deck amenity.',
  'roof.amenity': 'Main roof-deck feature (sky-forest = rooftop trees; solar-chillers = solar farm and plant).',
  'roof.pavilion': 'Add a shaded pergola or bar pavilion on the roof deck.',
  openArea: 'Ground-level garden; it also counts toward the legal open-space minimum.',
  'openArea.landscape': 'Garden theme.',
  'openArea.waterFeature': 'Water feature in the garden.',
  'openArea.sportsFeature': 'Active or social feature in the garden.',
  'openArea.pavilions': 'Timber gazebos and shaded pergolas in the garden.',
  'openArea.pathLighting': 'Warm evening bollard and path lighting.',
};

let specSchemaCache: SchemaNode | undefined;
/** Input-side JSON Schema of CustomBuildingSpecSchema: the source of truth for every range, length and enum below. */
function specJsonSchema(): SchemaNode {
  specSchemaCache ??= z.toJSONSchema(CustomBuildingSpecSchema, { target: 'draft-7', io: 'input' }) as unknown as SchemaNode;
  return specSchemaCache;
}

function toResponseSchema(node: SchemaNode, path: string): SchemaNode {
  const {
    default: _default,
    minLength: _minLength,
    maxLength,
    properties,
    anyOf,
    required: _required,
    additionalProperties: _extra,
    ...rest
  } = node;
  const out: SchemaNode = { ...rest };
  const notes = [FIELD_NOTES[path], maxLength !== undefined ? `At most ${maxLength} characters.` : undefined].filter(Boolean);
  if (notes.length > 0) out.description = notes.join(' ');
  if (properties) {
    out.properties = Object.fromEntries(
      Object.entries(properties).map(([key, child]) => [key, toResponseSchema(child, path ? `${path}.${key}` : key)]),
    );
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  if (anyOf) out.anyOf = anyOf.map((branch) => toResponseSchema(branch, ''));
  return out;
}

let responseSchemaCache: JSONSchema7 | undefined;
/**
 * JSON Schema sent to the model: every property required, closed objects, no `default`, and string lengths moved into
 * the descriptions. That is what OpenAI strict mode demands (it rejects optional properties) and it keeps Claude on
 * native constrained decoding (the SDK falls back to tool calls above 10 optional properties); Gemini accepts it as is.
 */
export function specResponseSchema(): JSONSchema7 {
  responseSchemaCache ??= toResponseSchema(specJsonSchema(), '') as JSONSchema7;
  return responseSchemaCache;
}

function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentenceEnd = head.lastIndexOf('. ');
  if (sentenceEnd >= max * 0.6) return head.slice(0, sentenceEnd + 1);
  const room = head.slice(0, max - 1);
  const wordEnd = room.lastIndexOf(' ');
  return `${(wordEnd >= max * 0.6 ? room.slice(0, wordEnd) : room).replace(/[\s,;:.–—-]+$/, '')}…`;
}

const normaliseToken = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');

/** Coerce a value toward its schema node. `undefined` means "unusable", which lets the field's Zod default apply. */
function coerceToSchema(value: unknown, node: SchemaNode): unknown {
  if (node.anyOf) {
    const allowsNull = node.anyOf.some((branch) => branch.type === 'null');
    // Models use 0 or a negative number to mean "off" for optional caps such as maxStoreys or stricterParkingPerSqm.
    if (allowsNull && (value === null || (typeof value === 'number' && value <= 0))) return null;
    const branch = node.anyOf.find((b) => b.type !== 'null');
    return branch ? coerceToSchema(value, branch) : value;
  }
  if (node.enum) {
    if (node.enum.includes(value)) return value;
    return typeof value === 'string'
      ? node.enum.find((option) => typeof option === 'string' && normaliseToken(option) === normaliseToken(value))
      : undefined;
  }
  switch (node.type) {
    case 'object': {
      const source = isRecord(value) ? value : {};
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        const coerced = coerceToSchema(source[key], child);
        if (coerced !== undefined) out[key] = coerced;
      }
      return out;
    }
    case 'number':
    case 'integer': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
      if (!Number.isFinite(n)) return undefined;
      const clamped = Math.min(node.maximum ?? Infinity, Math.max(node.minimum ?? -Infinity, n));
      return node.type === 'integer' ? Math.round(clamped) : clamped;
    }
    case 'string': {
      if (typeof value !== 'string') return undefined;
      const s = value.trim();
      if (node.minLength !== undefined && s.length < node.minLength) return undefined;
      return node.maxLength !== undefined ? clipText(s, node.maxLength) : s;
    }
    case 'boolean':
      return typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : undefined;
    default:
      return value;
  }
}

/**
 * Leniently turn raw model JSON into a safe CustomBuildingSpec. Numbers are parsed and clamped into the schema ranges,
 * over-long text is trimmed at a sentence or word, near-miss enum values are matched (anything else falls back to the
 * default), then sanitizeCustomSpec applies the Bangkok legal minimums. Throws only if a required field is unusable.
 */
export function normalizeAiSpec(raw: unknown): CustomBuildingSpec {
  const coerced = coerceToSchema(raw, specJsonSchema());
  // Offices carry no street retail; zero it before sanitising so the office (not shop) ground-floor minimum applies.
  if (isRecord(coerced) && coerced.legalBasis === 'office' && isRecord(coerced.program)) coerced.program.groundRetailShare = 0;
  return sanitizeCustomSpec(coerced);
}

function validateSpec(value: unknown): { success: true; value: CustomBuildingSpec } | { success: false; error: Error } {
  try {
    return { success: true, value: normalizeAiSpec(value) };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Prompts

const fmtInt = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n).toLocaleString('en-US') : 'unknown');
const fmtRatio = (n: number) => (Number.isFinite(n) && n > 0 ? String(Number(n.toFixed(2))) : 'unknown');
const orUnknown = (s: string | undefined) => s?.trim() || 'not specified';

function heightGuidance(site: SiteBriefContext): string {
  if (site.highRiseAvailable) {
    return 'High-rise is allowed here: "tower-podium" or "sculpted-step" with preferredRegime "C" or "auto" suit tall, iconic briefs. Add midTowerSkyGarden for towers of 10+ floors and skyBridge for twin-tower clusters. A boutique or low-key brief can still choose a mid-rise form with preferredRegime "B".';
  }
  if (site.midRiseAvailable) {
    return 'High-rise is NOT allowed here, so design a striking mid-rise: preferredRegime "B", massing "courtyard-u" or "terraced-ziggurat", maxStoreys 7 or fewer (roof deck under 23 m), midTowerSkyGarden and skyBridge false. If the brief asks for a tower, say briefly in the rationale why it stays mid-rise.';
  }
  return 'Neither high-rise nor a full mid-rise block fits this plot, so keep it compact and low: preferredRegime "B", massing "courtyard-u" or "terraced-ziggurat", maxStoreys 4 or fewer, midTowerSkyGarden and skyBridge false, and explain the constraint in the rationale.';
}

/** System prompt: the architect persona, how the spec is used, this plot's real constraints and the refinement rules. */
export function buildSystemPrompt(site: SiteBriefContext): string {
  const zone = site.zone?.trim() || 'ย.7';
  const zoneLabel = zone === 'ย.7' ? 'ย.7 (high-density residential)' : zone;
  const maxGfa = Number.isFinite(site.areaM2 * site.farCap) ? site.areaM2 * site.farCap : NaN;
  const highRise = site.highRiseAvailable
    ? 'allowed'
    : `NOT allowed${site.highRiseReason?.trim() ? ` (${site.highRiseReason.trim()})` : ''}`;
  return [
    'You are a senior Bangkok architect and development strategist working inside a plot-feasibility tool.',
    `A real-estate developer (the builder) is designing one custom building on a real plot in zone ${zoneLabel} of the 2013 Bangkok Comprehensive Plan. Turn their brief into one CustomBuildingSpec JSON object.`,
    '',
    'HOW YOUR SPEC IS USED',
    '- Every field is visible in a live 3D model: silhouette, cladding, balconies, fins, colours, night glow, street frontage, crown, rooftop amenity, garden, water and sports features.',
    '- The same fields drive deterministic Bangkok compliance checks: setbacks, the 2:1 road height plane, FAR, open space, parking, EIA thresholds, and minimum floor heights and unit sizes. The engine enforces the law and trims the building to the legal envelope, so design with these rules, not against them.',
    '',
    'THIS PLOT',
    `- Zone ${zone}, plot area ${fmtInt(site.areaM2)} m². FAR cap ${fmtRatio(site.farCap)}, so at most about ${fmtInt(maxGfa)} m² of gross floor area.`,
    `- Roads: ${orUnknown(site.roadsSummary)}`,
    `- Transit: ${orUnknown(site.stationSummary)}`,
    `- Mid-rise (roof deck under 23 m): ${site.midRiseAvailable ? 'allowed' : 'not available on this plot'}.`,
    `- High-rise (23 m or taller): ${highRise}.`,
    '',
    'DESIGN PRINCIPLES',
    "1. Bring the builder's words to life. Make distinctive, imaginative choices that tell one story across every visual field: cladding, balcony style, fin finish, colours, glow, street frontage, crown, roof amenity, landscape, water and sports features, sky-garden and sky-bridge. Colours form one harmonious palette as #rrggbb hex. Avoid bland defaults unless the builder asks for restraint.",
    '2. Choose the legal basis that matches the use: condo (for-sale apartments), mixed (condo over street-front shops), dorm (dormitory, serviced apartments, co-living), hotel (keys and suites) or office.',
    `3. Fit the height to this plot. ${heightGuidance(site)}`,
    '4. Design around the rules the engine checks: residential, mixed and dorm schemes keep 30% of the land as open space (hotel and office 10%), so make the garden, water and sports features count; condo units of 60 m² or more each need a parking bay; 80 or more units, or 4,000 m² or more of usable area, triggers an EIA, so boutique briefs can stay under it; floors need at least 2.6 m for rooms, 3.0 m for offices and 3.5 m for shops; condo units are at least 20 m² and dorm rooms at least 12 m²; more than 5,000 m² of shops or offices needs a road at least 16 m wide (over 10,000 m², a 30 m road or a nearby station).',
    '5. Write for builders, not lawyers: name = 2–4 evocative words; tagline = one vivid sentence; rationale = one or two plain-English sentences naming the site constraint or rule that shaped the design.',
    '',
    'CONVERSATIONAL REFINEMENT',
    'When the message includes a <current_design>, the builder is refining that design. Start from it, keep every field they did not ask to change, apply their edits precisely (plus only the knock-on changes needed to keep the design coherent), keep the name unless they want a new concept, and update the tagline and rationale to reflect the change.',
    '',
    'OUTPUT',
    'Return only the CustomBuildingSpec JSON object. Fill every field and use the exact enum values from the schema.',
  ].join('\n');
}

/** User message: the brief, or, when refining, the current design JSON plus the requested changes. */
export function buildUserPrompt(prompt: string, previousSpec?: CustomBuildingSpec | null): string {
  const brief = prompt.trim();
  if (!previousSpec) {
    return ["Design one custom building for this plot from the builder's brief.", '<builder_brief>', brief, '</builder_brief>'].join('\n');
  }
  return [
    'The builder is refining the current design in conversation.',
    '<current_design>',
    JSON.stringify(previousSpec, null, 2),
    '</current_design>',
    '',
    "The builder's requested changes:",
    '<builder_request>',
    brief,
    '</builder_request>',
    '',
    'Return the complete updated spec. Keep every field of <current_design> unchanged unless the request, or a knock-on change needed to keep the design coherent, requires editing it.',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Generation

const SAMPLING_TEMPERATURE = 0.5;
/** Anthropic sizes its output-token rate limit from max_tokens, so cap it near the ~1k-token spec instead of the 64k model max. */
const ANTHROPIC_MAX_OUTPUT_TOKENS = 4096;
/** Stop waiting on a stalled provider; reasoning models can legitimately take a minute or two. */
const REQUEST_TIMEOUT_MS = 180_000;

/**
 * Ask the chosen provider for a CustomBuildingSpec that brings the builder's brief to life on this plot, or refines
 * `previousSpec` when given. Resolves with a sanitised spec; rejects with an AiClientError whose message is plain
 * English and free of the API key (`name === 'AbortError'` when `signal` cancelled the request).
 */
export async function generateCustomBuildingSpec(args: GenerateSpecArgs): Promise<CustomBuildingSpec> {
  const info = providerInfo(args.provider);
  const apiKey = checkApiKey(info, args.apiKey);
  const prompt = checkPrompt(info, args.prompt);
  const modelId = resolveModelId(info, args.model);
  if (args.signal?.aborted) throw new AiClientError('cancelled', messageFor('cancelled', PROVIDER_HELP[info.id]), { provider: info.id });

  try {
    // The SDK core and the chosen provider load in parallel the first time; later calls reuse the cached modules.
    const [{ generateText, jsonSchema, Output }, model] = await Promise.all([import('ai'), createProviderModel(info.id, apiKey, modelId)]);
    const { output } = await generateText({
      model,
      instructions: buildSystemPrompt(args.site),
      prompt: buildUserPrompt(prompt, args.previousSpec),
      output: Output.object({
        name: 'custom_building_spec',
        description: 'One complete custom building concept for this Bangkok plot.',
        schema: jsonSchema<CustomBuildingSpec>(specResponseSchema(), { validate: validateSpec }),
      }),
      abortSignal: args.signal,
      timeout: REQUEST_TIMEOUT_MS,
      ...(supportsTemperature(info.id, modelId) ? { temperature: SAMPLING_TEMPERATURE } : {}),
      ...(info.id === 'anthropic' ? { maxOutputTokens: ANTHROPIC_MAX_OUTPUT_TOKENS } : {}),
    });
    return output;
  } catch (err) {
    // A caller abort can reject with any reason value, so trust the signal over the error's shape.
    if (args.signal?.aborted) throw new AiClientError('cancelled', messageFor('cancelled', PROVIDER_HELP[info.id]), { provider: info.id });
    throw toAiClientError(err, info.id, apiKey);
  }
}
