// Browser-only, agentic tool-calling AI client for custom Bangkok ย.7 buildings.
// Runs a multi-step Vercel AI SDK v7 loop (`generateText` + `tool()` + `stepCountIs`) where each tool call
// immediately patches the active `CustomBuildingSpec`, updates the 3D building live on the map, and returns the
// real deterministic Bangkok ย.7 compliance & area figures back to the model.
// API keys live only in React memory (never persisted or logged), and the SDK + providers load lazily on first run.
import type { ModelMessage } from 'ai';
import { z } from 'zod';
import {
  BALCONY_STYLES,
  CLADDING_STYLES,
  CROWN_STYLES,
  CUSTOM_PRESETS,
  CustomBuildingSpecSchema,
  FIN_FINISHES,
  GLOW_PALETTES,
  LANDSCAPE_THEMES,
  MASSING_STYLES,
  ROOF_AMENITIES,
  SPORTS_FEATURES,
  STREET_STYLES,
  WATER_FEATURES,
  sanitizeCustomSpec,
  type CustomBuildingSpec,
} from '../engine/customSpec';
import { findModel, findProvider, type AiProviderId } from './models';

export { AI_MODELS, AI_PROVIDERS, DEFAULT_MODEL_ID, findModel, findProvider } from './models';
export type { AiModelChoice, AiProviderId, AiProviderMeta } from './models';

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

/** Snapshot of deterministic Bangkok ย.7 calculation returned to the agent after every live tool update. */
export interface DesignFeedback {
  feasible: boolean;
  regime: 'B' | 'C';
  reason?: string;
  floors: number;
  gfaM2: number;
  heightM: number;
  units: number;
  unitLabel: string;
  farUsed: number;
  osrPct: number;
  failedChecks: string[];
}

export interface AgentToolEvent {
  id: string;
  tool: string;
  label: string;
  status: 'running' | 'done';
}

export interface RunBuildingAgentArgs {
  modelId: string;
  apiKey: string;
  prompt: string;
  site: SiteBriefContext;
  currentSpec: CustomBuildingSpec | null;
  /** Conversation history from earlier turns (user + assistant turns). */
  history: ModelMessage[];
  /** Called synchronously inside each tool call so the 3D building morphs live as the agent works. */
  onSpecUpdate(spec: CustomBuildingSpec): void;
  /** Evaluates a sanitized spec against the deterministic Bangkok ย.7 engine so the agent sees real compliance numbers. */
  evaluateSpec?(spec: CustomBuildingSpec): DesignFeedback | null;
  /** Optional live UI progress hook fired as each tool call starts and finishes. */
  onToolEvent?(event: AgentToolEvent): void;
  signal?: AbortSignal;
}

export interface RunBuildingAgentResult {
  reply: string;
  spec: CustomBuildingSpec | null;
  messages: ModelMessage[];
  toolEvents: AgentToolEvent[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Errors & secret redaction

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

export class AiClientError extends Error {
  readonly code: AiErrorCode;
  readonly provider?: AiProviderId;
  readonly status?: number;

  constructor(code: AiErrorCode, message: string, options: { provider?: AiProviderId; status?: number } = {}) {
    super(message);
    this.name = code === 'cancelled' ? 'AbortError' : 'AiClientError';
    this.code = code;
    this.provider = options.provider;
    this.status = options.status;
  }
}

const REDACTED = '[redacted key]';
const KEY_PATTERNS = [/sk-ant-[\w-]{8,}/g, /sk-[\w-]{20,}/g, /AIza[\w-]{20,}/g];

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
const NETWORK_FAILURE = /failed to fetch|networkerror|load failed|fetch failed|network request failed/i;
const CHUNK_LOAD_FAILURE = /dynamically imported module|importing a module script failed/i;

function isSdkError<Fields extends object = object>(e: unknown, name: string): e is Error & Fields {
  return typeof e === 'object' && e !== null && (e as Record<symbol, unknown>)[Symbol.for(`vercel.ai.error.${name}`)] === true;
}

function classifyAiError(err: unknown): { code: AiErrorCode; status?: number; detail?: string; chunkLoad?: boolean } {
  if (err instanceof AiClientError) return { code: err.code, status: err.status };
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
    if (/api[\s_-]?key/.test(text) && (status === 400 || status === undefined)) return { code: 'invalid-key', status };
    if (status === 404) return { code: 'model-unavailable', status };
    if (status === 408 || (status !== undefined && status >= 500)) return { code: 'provider-unavailable', status };
    if (status === undefined) return { code: 'network' };
    return { code: 'unknown', status, detail: e.message };
  }
  if (e instanceof z.ZodError) return { code: 'bad-output' };
  if (e instanceof TypeError && CHUNK_LOAD_FAILURE.test(e.message)) return { code: 'network', chunkLoad: true };
  if (e instanceof TypeError && NETWORK_FAILURE.test(e.message)) return { code: 'network' };
  return { code: 'unknown', detail: errorMessage(e) };
}

function clipText(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

function messageFor(code: AiErrorCode, provider: AiProviderId, detail?: string): string {
  const meta = findProvider(provider);
  const name = meta.label;
  switch (code) {
    case 'missing-key':
      return `Add your ${meta.keyLabel} in AI Keys first.`;
    case 'invalid-key':
      return `${name} rejected this API key, or it can't use this model. Check it at ${meta.consoleHost}.`;
    case 'invalid-prompt':
      return 'Describe the building or change you want first.';
    case 'cancelled':
      return 'Stopped.';
    case 'timeout':
      return `${name} timed out. Try again or pick a faster model.`;
    case 'rate-limit':
      return `${name} rate-limited or ran out of quota. Check billing at ${meta.consoleHost}.`;
    case 'model-unavailable':
      return `This ${name} model isn't enabled on your key. Pick another model in AI Keys.`;
    case 'provider-unavailable':
      return `${name} is temporarily busy. Try again in a moment.`;
    case 'network':
      return `Couldn't reach ${name}. Check your internet connection or VPN.`;
    case 'bad-output':
      return `${name} returned an unexpected answer. Try rephrasing.`;
    case 'unknown':
      return detail ? `${name} error: ${detail}` : `Something went wrong talking to ${name}.`;
  }
}

export function formatAiError(err: unknown, provider: AiProviderId, apiKey?: string): string {
  if (err instanceof AiClientError) return redactSecrets(err.message, apiKey);
  const { code, detail, chunkLoad } = classifyAiError(err);
  if (chunkLoad) return "The AI module didn't finish loading. Reload the page and try again.";
  const safeDetail = detail?.trim() ? clipText(redactSecrets(detail.trim(), apiKey), 150) : undefined;
  return redactSecrets(messageFor(code, provider, safeDetail), apiKey);
}

function toAiClientError(err: unknown, provider: AiProviderId, apiKey: string): AiClientError {
  if (err instanceof AiClientError) return err;
  const { code, status } = classifyAiError(err);
  return new AiClientError(code, formatAiError(err, provider, apiKey), { provider, status });
}

// ---------------------------------------------------------------------------------------------------------------------
// Provider instantiation (lazy-loaded)

const KEY_OWNERS: readonly [AiProviderId, RegExp][] = [
  ['anthropic', /^sk-ant-/],
  ['google', /^AIza/],
];

function checkApiKey(provider: AiProviderId, raw: unknown): string {
  const meta = findProvider(provider);
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!key) throw new AiClientError('missing-key', messageFor('missing-key', provider), { provider });
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new AiClientError('invalid-key', `That ${meta.keyLabel} has spaces or invalid characters. Copy it again.`, { provider });
  }
  const owner = KEY_OWNERS.find(([, pattern]) => pattern.test(key))?.[0];
  if (owner && owner !== provider) {
    const other = findProvider(owner).label;
    throw new AiClientError(
      'invalid-key',
      `That looks like a ${other} key, not a ${meta.label} key. Pick a ${other} model or paste a ${meta.label} key.`,
      { provider },
    );
  }
  return key;
}

const MAX_PROMPT_CHARS = 4000;

function checkPrompt(provider: AiProviderId, raw: unknown): string {
  const prompt = typeof raw === 'string' ? raw.trim() : '';
  if (!prompt) throw new AiClientError('invalid-prompt', messageFor('invalid-prompt', provider), { provider });
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AiClientError('invalid-prompt', `Keep your message under ${MAX_PROMPT_CHARS.toLocaleString('en-US')} characters.`, { provider });
  }
  return prompt;
}

export async function createProviderModel(modelId: string, apiKey: string) {
  const choice = findModel(modelId);
  const key = apiKey.trim();
  if (choice.provider === 'anthropic') {
    const { createAnthropic } = await import('@ai-sdk/anthropic');
    return createAnthropic({ apiKey: key, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(choice.id);
  }
  const { createGoogleGenerativeAI } = await import('@ai-sdk/google');
  return createGoogleGenerativeAI({ apiKey: key })(choice.id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers for clamping & building specs inside tools

const HEX = /^#[0-9a-fA-F]{6}$/;
const hexOr = (v: string | undefined, fallback: string) => (v && HEX.test(v.trim()) ? v.trim().toLowerCase() : fallback);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const numOr = (v: number | undefined, fallback: number, lo: number, hi: number, round = false) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  const c = clamp(v, lo, hi);
  return round ? Math.round(c) : c;
};
const strOr = (v: string | undefined, fallback: string, max: number) => {
  const t = v?.trim();
  return t ? clipText(t, max) : fallback;
};

/** Default starting spec when the user asks for an incremental change before any custom building exists. */
function defaultBaseSpec(site: SiteBriefContext): CustomBuildingSpec {
  const base = CUSTOM_PRESETS[0].spec;
  return sanitizeCustomSpec({
    ...base,
    massing: {
      ...base.massing,
      preferredRegime: site.highRiseAvailable ? 'auto' : 'B',
      style: site.highRiseAvailable ? 'tower-podium' : 'courtyard-u',
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// System prompt

export function buildAgentSystemPrompt(site: SiteBriefContext, currentSpec: CustomBuildingSpec | null): string {
  const area = Math.round(site.areaM2);
  const maxGfa = Math.round(site.areaM2 * site.farCap);
  const regimeNote = site.highRiseAvailable
    ? 'Both mid-rise (Regime B, ≤ 23 m) and high-rise (Regime C, 2:1 road-width slope) are available on this plot.'
    : site.midRiseAvailable
      ? `Only mid-rise (Regime B, ≤ 23 m) is allowed here. High-rise is blocked (${site.highRiseReason ?? 'road width < 10 m'}). Design a standout mid-rise and mention the cap briefly if the user asks for a tall tower.`
      : `Tight site (${site.highRiseReason ?? 'narrow road or tight setbacks'}): keep massing compact and low.`;

  const currentSummary = currentSpec
    ? `Active custom building: "${currentSpec.name}" (${currentSpec.legalBasis} rules, ${currentSpec.massing.style}, ${currentSpec.facade.cladding} cladding, ${currentSpec.crown.style} crown, ${currentSpec.roof.amenity} roof, ${currentSpec.openArea.waterFeature} + ${currentSpec.openArea.sportsFeature}).`
    : 'No custom building is on the map yet.';

  return [
    'You are an interactive Bangkok architectural massing assistant inside a live 3D Bangkok 2013 Comprehensive Plan (zone ย.7) tool.',
    '',
    'SITE FACTS:',
    `- Zone: ${site.zone || 'ย.7'} | Plot: ${area.toLocaleString('en-US')} m² | FAR cap: ${site.farCap}:1 (~${maxGfa.toLocaleString('en-US')} m² max GFA)`,
    `- Roads: ${site.roadsSummary || 'unknown'} | Transit: ${site.stationSummary || 'none nearby'}`,
    `- Regimes: ${regimeNote}`,
    `- ${currentSummary}`,
    '',
    'HOW TO WORK:',
    '- Always use your tools to make changes directly on the 3D building. Every tool call updates the 3D model LIVE while you work and returns the exact reconciled Bangkok ย.7 floor count, GFA, units, and compliance checks.',
    '- When there is no custom building yet (or the user asks for a completely new building), call `create_building` (or `apply_preset` followed by tweaks).',
    '- When the user asks for a refinement or small tweak to the current building, ONLY call the small surgical update tool(s) needed (`update_massing_and_floors`, `update_facade_and_crown`, `update_roof_and_grounds`) — do not reset unrelated features.',
    '- Keep your final message SHORT (1–2 crisp, plain-English sentences) summarizing what changed on the 3D model and mentioning any Bangkok ย.7 legal limit that adjusted it (e.g. 23 m mid-rise cap). No bullet lists or markdown walls.',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Tool schemas & factory

const LEGAL_BASIS = ['condo', 'mixed', 'dorm', 'hotel', 'office'] as const;
const REGIME_PREF = ['auto', 'B', 'C'] as const;
const PRESET_IDS = ['tropical-resort', 'biophilic-bridge', 'coliving-lofts', 'signature-hq'] as const;

const createBuildingInput = z.object({
  name: z.string().describe('Short catchy building name (e.g. "Siam Teak Retreat").'),
  tagline: z.string().describe('One-line builder pitch.'),
  legalBasis: z.enum(LEGAL_BASIS).describe('Bangkok ย.7 legal category: condo, mixed, dorm, hotel, or office.'),
  rationale: z.string().optional().describe('One short sentence explaining the Bangkok ย.7 rule choice.'),
  massingStyle: z.enum(MASSING_STYLES).optional().describe('3D silhouette: auto, courtyard-u, terraced-ziggurat, tower-podium, or sculpted-step.'),
  preferredRegime: z.enum(REGIME_PREF).optional().describe('auto, B (mid-rise ≤ 23 m), or C (high-rise).'),
  maxStoreys: z.number().int().min(2).max(45).nullable().optional().describe('Optional floor cap (2–45) or null to fill allowed envelope.'),
  towerDepth: z.number().min(16).max(30).optional().describe('Tower plate depth in metres (16–30).'),
  crownStepFloors: z.number().int().min(0).max(4).optional().describe('Top crown step-back floors (0–4).'),
  midTowerSkyGarden: z.boolean().optional().describe('Carve a lush open sky-garden band mid-tower.'),
  skyBridge: z.boolean().optional().describe('Connect twin/multi towers with a glazed sky-bridge.'),
  groundFloorHeight: z.number().min(3.5).max(7.0).optional().describe('Ground floor height in metres (3.5–7.0).'),
  typicalFloorHeight: z.number().min(2.6).max(4.8).optional().describe('Typical floor height in metres (2.6–4.8).'),
  groundRetailShare: z.number().min(0).max(0.75).optional().describe('Ground street-front retail/café share (0–0.75; 0 for office).'),
  avgUnitArea: z.number().min(15).max(160).optional().describe('Average unit/room size in m² (15–160).'),
  unitLabel: z.string().optional().describe('Unit noun e.g. units, suites, lofts, rooms, offices.'),
  cladding: z.enum(CLADDING_STYLES).optional().describe('Facade cladding material.'),
  primaryHex: z.string().optional().describe('Main facade #rrggbb hex color.'),
  accentHex: z.string().optional().describe('Trim/fin #rrggbb hex color.'),
  balcony: z.enum(BALCONY_STYLES).optional().describe('Balcony/shading style.'),
  finFinish: z.enum(FIN_FINISHES).optional().describe('Vertical fin finish.'),
  glow: z.enum(GLOW_PALETTES).optional().describe('Evening window glow palette.'),
  streetLevel: z.enum(STREET_STYLES).optional().describe('Ground street-level frontage style.'),
  awningHex: z.string().optional().describe('Awning/canopy #rrggbb hex color.'),
  greenWallEvery: z.number().int().min(0).max(5).optional().describe('Hanging planter bands every N floors (0 = off, 2–5 = active).'),
  crownStyle: z.enum(CROWN_STYLES).optional().describe('Rooftop crown style.'),
  crownAccentHex: z.string().optional().describe('Crown frame #rrggbb hex color.'),
  crownGlowHex: z.string().optional().describe('Evening crown glow #rrggbb hex color.'),
  roofAmenity: z.enum(ROOF_AMENITIES).optional().describe('Rooftop amenity.'),
  roofPavilion: z.boolean().optional().describe('Shaded pergola / bar pavilion on roof deck.'),
  waterFeature: z.enum(WATER_FEATURES).optional().describe('Ground/podium water feature.'),
  sportsFeature: z.enum(SPORTS_FEATURES).optional().describe('Ground/podium sports or social feature.'),
  landscape: z.enum(LANDSCAPE_THEMES).optional().describe('Landscaping palette.'),
  pavilions: z.boolean().optional().describe('Shaded garden sala / cabanas.'),
  pathLighting: z.boolean().optional().describe('Warm glowing garden path bollards.'),
});

const updateMassingInput = z.object({
  name: z.string().optional().describe('Optional updated building name.'),
  legalBasis: z.enum(LEGAL_BASIS).optional().describe('Change Bangkok ย.7 rule basis (condo, mixed, dorm, hotel, office).'),
  massingStyle: z.enum(MASSING_STYLES).optional().describe('Silhouette: auto, courtyard-u, terraced-ziggurat, tower-podium, sculpted-step.'),
  preferredRegime: z.enum(REGIME_PREF).optional().describe('auto, B (mid-rise ≤ 23 m), or C (high-rise).'),
  maxStoreys: z.number().int().min(2).max(45).nullable().optional().describe('Set floor cap (2–45) or null to let envelope decide.'),
  towerDepth: z.number().min(16).max(30).optional().describe('Tower plate depth (16–30 m).'),
  crownStepFloors: z.number().int().min(0).max(4).optional().describe('Crown step-back floors (0–4).'),
  midTowerSkyGarden: z.boolean().optional().describe('Toggle mid-tower sky garden.'),
  skyBridge: z.boolean().optional().describe('Toggle glazed twin-tower sky-bridge.'),
  groundFloorHeight: z.number().min(3.5).max(7.0).optional().describe('Ground floor height in metres.'),
  typicalFloorHeight: z.number().min(2.6).max(4.8).optional().describe('Typical floor height in metres.'),
  groundRetailShare: z.number().min(0).max(0.75).optional().describe('Ground retail/café share (0–0.75).'),
  avgUnitArea: z.number().min(15).max(160).optional().describe('Average unit/room size in m².'),
  unitLabel: z.string().optional().describe('Unit noun (units, suites, lofts, rooms, offices).'),
});

const updateFacadeInput = z.object({
  cladding: z.enum(CLADDING_STYLES).optional().describe('Facade cladding: tropical-teak, terracotta-breeze, raw-concrete, curtain-glass, neo-arches, biophilic-green.'),
  primaryHex: z.string().optional().describe('Main facade #rrggbb hex color.'),
  accentHex: z.string().optional().describe('Accent/fin #rrggbb hex color.'),
  balcony: z.enum(BALCONY_STYLES).optional().describe('Balcony style: deep, staggered, juliet, brise-soleil, none.'),
  finFinish: z.enum(FIN_FINISHES).optional().describe('Vertical fin finish.'),
  glow: z.enum(GLOW_PALETTES).optional().describe('Evening window glow palette.'),
  streetLevel: z.enum(STREET_STYLES).optional().describe('Ground-floor frontage style.'),
  awningHex: z.string().optional().describe('Ground-floor awning #rrggbb hex color.'),
  greenWallEvery: z.number().int().min(0).max(5).optional().describe('Hanging greenery every N floors (0 = off, 2–5 = active).'),
  crownStyle: z.enum(CROWN_STYLES).optional().describe('Crown style: illuminated-halo, vertical-fins, thai-pavilion, timber-trellis, stepped-lantern, minimal.'),
  crownAccentHex: z.string().optional().describe('Crown frame #rrggbb hex color.'),
  crownGlowHex: z.string().optional().describe('Crown glow #rrggbb hex color.'),
});

const updateRoofGroundsInput = z.object({
  roofAmenity: z.enum(ROOF_AMENITIES).optional().describe('Rooftop amenity: infinity-pool, rooftop-bar, sky-forest, solar-chillers, jogging-loop, pickleball-court, minimal.'),
  roofPavilion: z.boolean().optional().describe('Shaded pergola / bar pavilion on roof deck.'),
  waterFeature: z.enum(WATER_FEATURES).optional().describe('Water feature: resort-pool, lap-pool, koi-pond, fountain-plaza, none.'),
  sportsFeature: z.enum(SPORTS_FEATURES).optional().describe('Sports/social feature: pickleball-court, half-basketball, jogging-loop, amphitheatre-lawn, cafe-terrace, none.'),
  landscape: z.enum(LANDSCAPE_THEMES).optional().describe('Landscape theme: tropical-palms, zen-courtyard, mediterranean, urban-plaza.'),
  pavilions: z.boolean().optional().describe('Toggle shaded garden pavilions/cabanas.'),
  pathLighting: z.boolean().optional().describe('Toggle warm glowing path bollards.'),
});

const applyPresetInput = z.object({
  presetId: z.enum(PRESET_IDS).describe('Built-in preset id: tropical-resort, biophilic-bridge, coliving-lofts, or signature-hq.'),
});

function summarizeLabel(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case 'get_current_design':
      return 'Checked plot & rules';
    case 'apply_preset': {
      const p = CUSTOM_PRESETS.find((x) => x.id === input.presetId);
      return p ? `Loaded ${p.spec.name}` : 'Loaded preset';
    }
    case 'create_building':
      return `Created ${strOr(input.name as string | undefined, 'custom building', 40)}`;
    case 'update_massing_and_floors': {
      const parts: string[] = [];
      if (input.massingStyle) parts.push(String(input.massingStyle));
      if (input.maxStoreys !== undefined) parts.push(input.maxStoreys === null ? 'auto height' : `${input.maxStoreys} fl cap`);
      if (input.midTowerSkyGarden !== undefined) parts.push(input.midTowerSkyGarden ? 'sky garden' : 'no sky garden');
      if (input.skyBridge !== undefined) parts.push(input.skyBridge ? 'sky-bridge' : 'no sky-bridge');
      if (input.legalBasis) parts.push(`${input.legalBasis} rules`);
      if (input.groundRetailShare !== undefined) parts.push('ground retail');
      return parts.length ? `Updated form: ${parts.join(', ')}` : 'Updated massing & floors';
    }
    case 'update_facade_and_crown': {
      const parts: string[] = [];
      if (input.cladding) parts.push(String(input.cladding));
      if (input.balcony) parts.push(`${input.balcony} balconies`);
      if (input.greenWallEvery !== undefined) parts.push(Number(input.greenWallEvery) > 0 ? 'green walls' : 'no green walls');
      if (input.crownStyle) parts.push(`${input.crownStyle} crown`);
      return parts.length ? `Updated facade: ${parts.join(', ')}` : 'Updated facade & crown';
    }
    case 'update_roof_and_grounds': {
      const parts: string[] = [];
      if (input.roofAmenity) parts.push(`roof ${input.roofAmenity}`);
      if (input.waterFeature) parts.push(String(input.waterFeature));
      if (input.sportsFeature) parts.push(String(input.sportsFeature));
      if (input.landscape) parts.push(String(input.landscape));
      return parts.length ? `Updated amenities: ${parts.join(', ')}` : 'Updated roof & grounds';
    }
    default:
      return toolName;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Main agent runner

const REQUEST_TIMEOUT_MS = 90_000;

export async function runBuildingAgent(args: RunBuildingAgentArgs): Promise<RunBuildingAgentResult> {
  const choice = findModel(args.modelId);
  const provider = choice.provider;
  const apiKey = checkApiKey(provider, args.apiKey);
  const prompt = checkPrompt(provider, args.prompt);

  if (args.signal?.aborted) {
    throw new AiClientError('cancelled', messageFor('cancelled', provider), { provider });
  }

  let workingSpec: CustomBuildingSpec | null = args.currentSpec ? sanitizeCustomSpec(args.currentSpec) : null;
  const toolEvents: AgentToolEvent[] = [];
  let seq = 0;

  const commitSpec = (nextRaw: CustomBuildingSpec) => {
    const clean = sanitizeCustomSpec(CustomBuildingSpecSchema.parse(nextRaw));
    workingSpec = clean;
    args.onSpecUpdate(clean);
    const feedback = args.evaluateSpec?.(clean) ?? null;
    return {
      ok: true,
      applied: {
        name: clean.name,
        legalBasis: clean.legalBasis,
        massing: clean.massing,
        program: clean.program,
        facade: clean.facade,
        crown: clean.crown,
        roof: clean.roof,
        openArea: clean.openArea,
      },
      bangkokY7Result: feedback,
    };
  };

  const trackTool = async <T>(toolName: string, input: Record<string, unknown>, fn: () => T): Promise<T> => {
    const ev: AgentToolEvent = { id: `t-${++seq}`, tool: toolName, label: summarizeLabel(toolName, input), status: 'running' };
    toolEvents.push(ev);
    args.onToolEvent?.({ ...ev });
    const out = fn();
    ev.status = 'done';
    args.onToolEvent?.({ ...ev });
    return out;
  };

  try {
    const [{ generateText, tool, stepCountIs }, model] = await Promise.all([
      import('ai'),
      createProviderModel(choice.id, apiKey),
    ]);

    const tools = {
      get_current_design: tool({
        description: 'Inspect the site rules and the currently active custom building spec + live Bangkok ย.7 metrics.',
        inputSchema: z.object({}),
        execute: async () =>
          trackTool('get_current_design', {}, () => ({
            site: args.site,
            currentSpec: workingSpec,
            bangkokY7Result: workingSpec ? (args.evaluateSpec?.(workingSpec) ?? null) : null,
          })),
      }),

      apply_preset: tool({
        description: 'Load one of the 4 curated Bangkok architectural presets onto the 3D map immediately.',
        inputSchema: applyPresetInput,
        execute: async (input) =>
          trackTool('apply_preset', input, () => {
            const preset = CUSTOM_PRESETS.find((p) => p.id === input.presetId) ?? CUSTOM_PRESETS[0];
            return commitSpec(preset.spec);
          }),
      }),

      create_building: tool({
        description: 'Create a brand new custom building design and immediately render it in 3D on the plot.',
        inputSchema: createBuildingInput,
        execute: async (input) =>
          trackTool('create_building', input, () => {
            const base = defaultBaseSpec(args.site);
            const spec: CustomBuildingSpec = {
              name: strOr(input.name, 'Custom Concept', 40),
              tagline: strOr(input.tagline, 'Tailored to your Bangkok ย.7 site', 140),
              legalBasis: input.legalBasis,
              rationale: strOr(input.rationale, 'Checked deterministically against Bangkok 2013 ย.7 rules.', 320),
              massing: {
                style: input.massingStyle ?? (args.site.highRiseAvailable ? 'tower-podium' : 'courtyard-u'),
                preferredRegime: input.preferredRegime ?? (args.site.highRiseAvailable ? 'auto' : 'B'),
                maxStoreys:
                  input.maxStoreys === null || input.maxStoreys === undefined
                    ? null
                    : Math.round(clamp(input.maxStoreys, 2, 45)),
                towerDepth: numOr(input.towerDepth, base.massing.towerDepth, 16, 30),
                crownStepFloors: numOr(input.crownStepFloors, base.massing.crownStepFloors, 0, 4, true),
                midTowerSkyGarden: input.midTowerSkyGarden ?? false,
                skyBridge: input.skyBridge ?? false,
              },
              program: {
                groundFloorHeight: numOr(input.groundFloorHeight, base.program.groundFloorHeight, 3.5, 7.0),
                typicalFloorHeight: numOr(input.typicalFloorHeight, base.program.typicalFloorHeight, 2.6, 4.8),
                avgUnitArea: numOr(input.avgUnitArea, base.program.avgUnitArea, 15, 160),
                netToGross: base.program.netToGross,
                unitLabel: strOr(input.unitLabel, base.program.unitLabel, 16),
                groundRetailShare: numOr(input.groundRetailShare, input.legalBasis === 'mixed' ? 0.55 : 0, 0, 0.75),
                stricterParkingPerSqm: base.program.stricterParkingPerSqm,
              },
              facade: {
                cladding: input.cladding ?? base.facade.cladding,
                balcony: input.balcony ?? base.facade.balcony,
                primaryHex: hexOr(input.primaryHex, base.facade.primaryHex),
                accentHex: hexOr(input.accentHex, base.facade.accentHex),
                finFinish: input.finFinish ?? base.facade.finFinish,
                finSpacing: base.facade.finSpacing,
                windowBays: base.facade.windowBays,
                glow: input.glow ?? base.facade.glow,
                streetLevel: input.streetLevel ?? (input.legalBasis === 'mixed' ? 'shopfront-awnings' : base.facade.streetLevel),
                awningHex: hexOr(input.awningHex, base.facade.awningHex),
                greenWallEvery: numOr(input.greenWallEvery, 0, 0, 5, true),
              },
              crown: {
                style: input.crownStyle ?? base.crown.style,
                accentHex: hexOr(input.crownAccentHex, base.crown.accentHex),
                glowHex: hexOr(input.crownGlowHex, base.crown.glowHex),
              },
              roof: {
                amenity: input.roofAmenity ?? base.roof.amenity,
                pavilion: input.roofPavilion ?? true,
              },
              openArea: {
                landscape: input.landscape ?? base.openArea.landscape,
                waterFeature: input.waterFeature ?? base.openArea.waterFeature,
                sportsFeature: input.sportsFeature ?? base.openArea.sportsFeature,
                pavilions: input.pavilions ?? true,
                pathLighting: input.pathLighting ?? true,
              },
            };
            return commitSpec(spec);
          }),
      }),

      update_massing_and_floors: tool({
        description: 'Incrementally adjust building form, height/floors, sky garden, sky-bridge, legal basis, or floor program live in 3D.',
        inputSchema: updateMassingInput,
        execute: async (input) =>
          trackTool('update_massing_and_floors', input, () => {
            const cur = workingSpec ?? defaultBaseSpec(args.site);
            const next: CustomBuildingSpec = {
              ...cur,
              name: input.name !== undefined ? strOr(input.name, cur.name, 40) : cur.name,
              legalBasis: input.legalBasis ?? cur.legalBasis,
              massing: {
                ...cur.massing,
                style: input.massingStyle ?? cur.massing.style,
                preferredRegime: input.preferredRegime ?? cur.massing.preferredRegime,
                maxStoreys:
                  input.maxStoreys === null
                    ? null
                    : input.maxStoreys !== undefined
                      ? Math.round(clamp(input.maxStoreys, 2, 45))
                      : cur.massing.maxStoreys,
                towerDepth: numOr(input.towerDepth, cur.massing.towerDepth, 16, 30),
                crownStepFloors: numOr(input.crownStepFloors, cur.massing.crownStepFloors, 0, 4, true),
                midTowerSkyGarden: input.midTowerSkyGarden ?? cur.massing.midTowerSkyGarden,
                skyBridge: input.skyBridge ?? cur.massing.skyBridge,
              },
              program: {
                ...cur.program,
                groundFloorHeight: numOr(input.groundFloorHeight, cur.program.groundFloorHeight, 3.5, 7.0),
                typicalFloorHeight: numOr(input.typicalFloorHeight, cur.program.typicalFloorHeight, 2.6, 4.8),
                avgUnitArea: numOr(input.avgUnitArea, cur.program.avgUnitArea, 15, 160),
                groundRetailShare: numOr(input.groundRetailShare, cur.program.groundRetailShare, 0, 0.75),
                unitLabel: input.unitLabel !== undefined ? strOr(input.unitLabel, cur.program.unitLabel, 16) : cur.program.unitLabel,
              },
            };
            return commitSpec(next);
          }),
      }),

      update_facade_and_crown: tool({
        description: 'Incrementally update facade cladding, colors, balconies, green walls, awnings, or rooftop crown live in 3D.',
        inputSchema: updateFacadeInput,
        execute: async (input) =>
          trackTool('update_facade_and_crown', input, () => {
            const cur = workingSpec ?? defaultBaseSpec(args.site);
            const next: CustomBuildingSpec = {
              ...cur,
              facade: {
                ...cur.facade,
                cladding: input.cladding ?? cur.facade.cladding,
                balcony: input.balcony ?? cur.facade.balcony,
                primaryHex: hexOr(input.primaryHex, cur.facade.primaryHex),
                accentHex: hexOr(input.accentHex, cur.facade.accentHex),
                finFinish: input.finFinish ?? cur.facade.finFinish,
                glow: input.glow ?? cur.facade.glow,
                streetLevel: input.streetLevel ?? cur.facade.streetLevel,
                awningHex: hexOr(input.awningHex, cur.facade.awningHex),
                greenWallEvery: numOr(input.greenWallEvery, cur.facade.greenWallEvery, 0, 5, true),
              },
              crown: {
                ...cur.crown,
                style: input.crownStyle ?? cur.crown.style,
                accentHex: hexOr(input.crownAccentHex, cur.crown.accentHex),
                glowHex: hexOr(input.crownGlowHex, cur.crown.glowHex),
              },
            };
            return commitSpec(next);
          }),
      }),

      update_roof_and_grounds: tool({
        description: 'Incrementally update rooftop amenities and open-area garden features (water, sports, landscaping, pavilions, lighting) live in 3D.',
        inputSchema: updateRoofGroundsInput,
        execute: async (input) =>
          trackTool('update_roof_and_grounds', input, () => {
            const cur = workingSpec ?? defaultBaseSpec(args.site);
            const next: CustomBuildingSpec = {
              ...cur,
              roof: {
                ...cur.roof,
                amenity: input.roofAmenity ?? cur.roof.amenity,
                pavilion: input.roofPavilion ?? cur.roof.pavilion,
              },
              openArea: {
                ...cur.openArea,
                landscape: input.landscape ?? cur.openArea.landscape,
                waterFeature: input.waterFeature ?? cur.openArea.waterFeature,
                sportsFeature: input.sportsFeature ?? cur.openArea.sportsFeature,
                pavilions: input.pavilions ?? cur.openArea.pavilions,
                pathLighting: input.pathLighting ?? cur.openArea.pathLighting,
              },
            };
            return commitSpec(next);
          }),
      }),
    };

    const nextMessages: ModelMessage[] = [...args.history, { role: 'user', content: prompt }];

    const result = await generateText({
      model,
      system: buildAgentSystemPrompt(args.site, workingSpec),
      messages: nextMessages,
      tools,
      stopWhen: stepCountIs(8),
      maxOutputTokens: 2048,
      maxRetries: 2,
      abortSignal: args.signal,
      timeout: REQUEST_TIMEOUT_MS,
    });

    const replyText = result.text.trim() || (workingSpec ? `Updated ${workingSpec.name} on your plot.` : 'Done.');
    // Keep compact clean user/assistant history for the next conversational turn (avoid carrying giant tool JSON blobs).
    const updatedHistory: ModelMessage[] = [...nextMessages, { role: 'assistant', content: replyText }];

    return {
      reply: replyText,
      spec: workingSpec,
      messages: updatedHistory,
      toolEvents,
    };
  } catch (err) {
    if (args.signal?.aborted) {
      throw new AiClientError('cancelled', messageFor('cancelled', provider), { provider });
    }
    throw toAiClientError(err, provider, apiKey);
  }
}
