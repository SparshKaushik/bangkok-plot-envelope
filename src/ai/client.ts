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
  CustomBuildingSpecSchema,
  ELEMENT_ANCHORS,
  ELEMENT_KINDS,
  ELEMENT_MATERIALS,
  FACADE_PATTERNS,
  FIN_FINISHES,
  GLOW_PALETTES,
  LANDSCAPE_THEMES,
  MASSING_STYLES,
  ROOF_AMENITIES,
  SPORTS_FEATURES,
  STREET_STYLES,
  REPEAT_AXES,
  WATER_FEATURES,
  elementsOf,
  sanitizeCustomSpec,
  sculptOf,
  type CustomBuildingSpec,
  type CustomElement,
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
  warnings?: string[];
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

/**
 * Neutral built-in starting point, used only when the model asks for an incremental tweak (or fills gaps in
 * `create_building`) before any custom building exists. Every field not listed takes its schema default.
 */
const FALLBACK_BASE_SPEC: CustomBuildingSpec = sanitizeCustomSpec({
  name: 'Custom Concept',
  tagline: 'A tailored massing for this Bangkok ย.7 plot',
  legalBasis: 'condo',
  rationale: 'Checked deterministically against Bangkok 2013 ย.7 rules.',
  program: {},
  massing: {},
  facade: {},
  crown: {},
  roof: {},
  openArea: {},
});

/** Default starting spec when the user asks for an incremental change before any custom building exists. */
function defaultBaseSpec(site: SiteBriefContext): CustomBuildingSpec {
  const base = FALLBACK_BASE_SPEC;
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

/** A one-line summary of a spec for the system prompt: programme, form, sculpting, materials and elements. */
function describeSpec(spec: CustomBuildingSpec): string {
  const sc = sculptOf(spec);
  const sculpt: string[] = [];
  if (sc.twistPerFloorDeg) sculpt.push(`${sc.twistPerFloorDeg}°/floor twist`);
  if (sc.taperTopRatio !== 1) sculpt.push(`top ratio ${sc.taperTopRatio}`);
  if (sc.cornerChamferM) sculpt.push(`${sc.cornerChamferM} m chamfers`);
  if (sc.towerCount) sculpt.push(`${sc.towerCount} tower${sc.towerCount === 1 ? '' : 's'}`);
  if (sc.tiers.length) sculpt.push(`${sc.tiers.length} tier${sc.tiers.length === 1 ? '' : 's'}`);
  const els = elementsOf(spec);
  const pattern = spec.facade.pattern && spec.facade.pattern !== 'standard' ? `, ${spec.facade.pattern} pattern` : '';
  return `"${spec.name}" (${spec.legalBasis} rules, ${spec.massing.style}${sculpt.length ? ` sculpted with ${sculpt.join(', ')}` : ''}, ${spec.facade.cladding} cladding${pattern}, ${spec.crown.style} crown, ${spec.roof.amenity} roof, ${spec.openArea.waterFeature} + ${spec.openArea.sportsFeature}${els.length ? `; elements: ${els.map((e) => `${e.id} (${e.kind} @ ${e.anchor})`).join(', ')}` : ''}).`;
}

export function buildAgentSystemPrompt(site: SiteBriefContext, currentSpec: CustomBuildingSpec | null): string {
  const area = Math.round(site.areaM2);
  const maxGfa = Math.round(site.areaM2 * site.farCap);
  const regimeNote = site.highRiseAvailable
    ? 'Both mid-rise (Regime B, ≤ 23 m) and high-rise (Regime C, 2:1 road-width slope) are available on this plot.'
    : site.midRiseAvailable
      ? `Only mid-rise (Regime B, ≤ 23 m) is allowed here. High-rise is blocked (${site.highRiseReason ?? 'road width < 10 m'}). Design a standout mid-rise and mention the cap briefly if the user asks for a tall tower.`
      : `Tight site (${site.highRiseReason ?? 'narrow road or tight setbacks'}): keep massing compact and low.`;

  const currentSummary = currentSpec ? `Active custom building: ${describeSpec(currentSpec)}` : 'No custom building is on the map yet.';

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
    '- When there is no custom building yet (or the user asks for a completely new building), call `create_building` with a full, specific concept.',
    '- When the user asks for a refinement or small tweak to the current building, ONLY call the small surgical update tool(s) needed (`update_massing_and_floors`, `update_facade_and_crown`, `update_roof_and_grounds`) — do not reset unrelated features.',
    '- Use `sculpt_custom_elements` to add, replace, remove or clear freeform 3D elements by `id` (re-using an id updates that element in place), so later turns can tweak a single dome or colonnade surgically.',
    '',
    'CREATIVE FREEDOM — you are NOT limited to presets:',
    '- Sculpt the massing itself: `twistPerFloorDeg` (−12–12° per floor) for twisting towers, `taperTopRatio` (0.45–1.15) for obelisks or flared crowns, `cornerChamferM` (0–8 m) for octagonal / diamond plans, `towerCount` (1–4) for a monolith, twins or a pavilion cluster, and up to 6 `tiers` (height fractions with scale, offset, rotation, sky garden and their own facade colour) for cantilevered sky-boxes, shifted Jenga blocks, recessed waists, stepped terraces and multi-tone stacks.',
    '- Dress it boldly: facade `pattern` (diagrid exoskeleton, ribbon, vertical-louvres, horizontal-fins, arched, perforated, checker), a distinct `podiumHex`, a `glassHex` tint (emerald, bronze, champagne, obsidian, cobalt…), `glassOpacity` and `slabEdgeHex` bands, on top of cladding, fins, balconies and crowns.',
    '- Add bespoke elements: domes, arches, spires, fin arrays, cantilevered decks, sky-bridges, pergolas, glass atriums, pools, tree groves, helipads and sculptures, anchored to the ground, podium, mid-tower or roof, in stone, teak, glass, metal, concrete, glowing, water or foliage, repeated along x / y or in a radial ring (colonnades, lantern rows, palm rings).',
    '- Think inventive contemporary Bangkok: twisting towers, Jenga sky-boxes, diagrid exoskeletons, arched stone colonnades, rooftop glass domes, bamboo / teak pavilions, floating sky decks, bespoke palettes and site features.',
    '- Be daring: the deterministic engine clips every sculpted floor to the setbacks and the 2:1 road-width plane at its own height, keeps FAR, open space and parking legal (backing the sculpt off if a check would fail), and fits every element on the plot and under the height limits. Read the returned figures and notes, and adapt.',
    '- Keep rooftop & podium elements grounded: NEVER float items in mid-air off a roof edge or over the open gap between twin towers (use zOffsetM: 0 and keep xFrac/yFrac over an actual roof slab). Always inspect `bangkokY7Result.warnings` after tool calls — if any element is flagged as floating in air, immediately reposition, shrink, or remove it before replying.',
    '- Keep your final message SHORT (1–2 crisp, plain-English sentences) summarizing what changed on the 3D model and mentioning any Bangkok ย.7 legal limit that adjusted it (e.g. 23 m mid-rise cap). No bullet lists or markdown walls.',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Tool schemas & factory

const LEGAL_BASIS = ['condo', 'mixed', 'dorm', 'hotel', 'office'] as const;
const REGIME_PREF = ['auto', 'B', 'C'] as const;

const hexField = (what: string) => z.string().nullable().optional().describe(`${what} as #rrggbb (null resets to the default).`);

const tierInput = z.object({
  fromFrac: z.number().min(0).max(1).describe('Bottom of the zone as a fraction of the sculptable floors (0 = just above the podium).'),
  toFrac: z.number().min(0).max(1).describe('Top of the zone (exclusive; 1 = the roof).'),
  scaleX: z.number().min(0.45).max(1.25).optional().describe('Plan scale along the street (0.45–1.25).'),
  scaleY: z.number().min(0.45).max(1.25).optional().describe('Plan scale across the depth (0.45–1.25).'),
  offsetXFrac: z.number().min(-0.35).max(0.35).optional().describe('Shift along the street, fraction of the half-length (−0.35–0.35): cantilevers, Jenga shifts.'),
  offsetYFrac: z.number().min(-0.35).max(0.35).optional().describe('Shift across the depth, fraction of the half-depth (−0.35–0.35).'),
  rotationDeg: z.number().min(-45).max(45).optional().describe('Plan rotation of the zone (−45–45°).'),
  skyGarden: z.boolean().optional().describe('Open the zone’s first floor as a planted sky garden.'),
  facadeHex: z.string().optional().describe('Facade colour of this zone (#rrggbb): multi-tone stacks.'),
});

const sculptFields = {
  twistPerFloorDeg: z.number().min(-12).max(12).optional().describe('Progressive plan rotation per floor in degrees (−12–12; 0 = none): twisting towers.'),
  taperTopRatio: z.number().min(0.45).max(1.15).optional().describe('Top-floor plan scale vs. the bottom (0.45–1.15; < 1 tapers, > 1 flares; 1 = straight).'),
  cornerChamferM: z.number().min(0).max(8).optional().describe('Corner chamfer in metres (0–8): octagonal / diamond plans.'),
  towerCount: z.number().int().min(1).max(4).nullable().optional().describe('Number of towers (1–4) or null for automatic.'),
  tiers: z.array(tierInput).max(6).nullable().optional().describe('Custom vertical zones (max 6; replaces the current list; null or [] clears).'),
};

const facadeExtraFields = {
  pattern: z.enum(FACADE_PATTERNS).optional().describe('Facade pattern: standard, diagrid (3D exoskeleton), ribbon, vertical-louvres, horizontal-fins, arched, perforated, checker.'),
  podiumHex: hexField('Podium / base colour distinct from the tower'),
  glassHex: hexField('Glazing tint (emerald, bronze, champagne, obsidian, cobalt…)'),
  glassOpacity: z.number().min(0.35).max(0.95).optional().describe('Opacity of glass rails, bridges and glass elements (0.35–0.95).'),
  slabEdgeHex: hexField('Expressed floor-slab band colour'),
};

const elementInput = z.object({
  id: z.string().describe('Short stable id, e.g. "roof-dome" or "colonnade" (re-use it to update this element later).'),
  kind: z.enum(ELEMENT_KINDS).optional().describe('box, cylinder, arch, dome, spire, fin-array, cantilever-deck, sky-bridge, pergola, glass-atrium, water-pool, tree-grove, helipad, sculpture.'),
  anchor: z.enum(ELEMENT_ANCHORS).optional().describe('ground (the site), podium (podium roof), mid (mid-tower floor), roof (top roof deck).'),
  xFrac: z.number().min(-0.9).max(0.9).optional().describe('Offset along the street as a fraction of the anchor’s half-length (−0.9–0.9).'),
  yFrac: z.number().min(-0.9).max(0.9).optional().describe('Offset into the plot as a fraction of the anchor’s half-depth (−0.9 = street side, 0.9 = back).'),
  zOffsetM: z.number().min(-6).max(24).optional().describe('Vertical offset from the anchor level in metres (−6–24).'),
  widthM: z.number().min(0.25).max(40).optional().describe('Width in metres (0.25–40).'),
  depthM: z.number().min(0.25).max(40).optional().describe('Depth in metres (0.25–40).'),
  heightM: z.number().min(0.15).max(35).optional().describe('Height in metres (0.15–35).'),
  rotationDeg: z.number().min(-180).max(180).optional().describe('Plan rotation (−180–180°).'),
  colorHex: z.string().optional().describe('Colour #rrggbb.'),
  material: z.enum(ELEMENT_MATERIALS).optional().describe('stone, wood, glass, metal, concrete, emissive, water, foliage.'),
  opacity: z.number().min(0.2).max(1).optional().describe('Opacity (0.2–1).'),
  repeatCount: z.number().int().min(1).max(12).optional().describe('Copies (1–12): colonnades, lantern rows, palm rings.'),
  repeatAxis: z.enum(REPEAT_AXES).optional().describe('x (along the street), y (into the plot) or radial (a ring).'),
  spacingM: z.number().min(0.5).max(60).nullable().optional().describe('Spacing between copies, or the ring radius (null = automatic).'),
});
type ElementInput = z.infer<typeof elementInput>;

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
  roofGreenery: z.boolean().optional().describe('Include plants/shrubs/trees on roofs and upper terraces (set false for clean treeless roofs).'),
  waterFeature: z.enum(WATER_FEATURES).optional().describe('Ground/podium water feature.'),
  sportsFeature: z.enum(SPORTS_FEATURES).optional().describe('Ground/podium sports or social feature.'),
  landscape: z.enum(LANDSCAPE_THEMES).optional().describe('Landscaping palette.'),
  pavilions: z.boolean().optional().describe('Shaded garden sala / cabanas.'),
  pathLighting: z.boolean().optional().describe('Warm glowing garden path bollards.'),
  deckTrees: z.boolean().optional().describe('Include potted trees & shrubs on podium roof decks and elevated terraces (set false to remove trees from podium/deck roofs).'),
  ...sculptFields,
  ...facadeExtraFields,
  customElements: z.array(elementInput).max(24).optional().describe('Freeform 3D elements (max 24).'),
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
  ...sculptFields,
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
  ...facadeExtraFields,
});

const updateRoofGroundsInput = z.object({
  roofAmenity: z.enum(ROOF_AMENITIES).optional().describe('Rooftop amenity: infinity-pool, rooftop-bar, sky-forest, solar-chillers, jogging-loop, pickleball-court, minimal.'),
  roofPavilion: z.boolean().optional().describe('Shaded pergola / bar pavilion on roof deck.'),
  roofGreenery: z.boolean().optional().describe('Toggle roof greenery/trees/planters on all roofs & upper terraces (false removes all trees/shrubs from roofs).'),
  waterFeature: z.enum(WATER_FEATURES).optional().describe('Water feature: resort-pool, lap-pool, koi-pond, fountain-plaza, none.'),
  sportsFeature: z.enum(SPORTS_FEATURES).optional().describe('Sports/social feature: pickleball-court, half-basketball, jogging-loop, amphitheatre-lawn, cafe-terrace, none.'),
  landscape: z.enum(LANDSCAPE_THEMES).optional().describe('Landscape theme: tropical-palms, zen-courtyard, mediterranean, urban-plaza.'),
  pavilions: z.boolean().optional().describe('Toggle shaded garden pavilions/cabanas.'),
  pathLighting: z.boolean().optional().describe('Toggle warm glowing path bollards.'),
  deckTrees: z.boolean().optional().describe('Toggle potted trees/shrubs on podium roof decks & sky terraces (false removes them).'),
  customElements: z.array(elementInput).max(24).optional().describe('Optional: add or update (by id) site / roof elements such as pools, groves, pergolas or helipads.'),
});

const sculptElementsInput = z.object({
  mode: z
    .enum(['add', 'replace', 'remove', 'clear'])
    .describe('add: add new elements or update existing ones by id (only the given fields change); replace: the list becomes exactly `elements`; remove: delete the `ids`; clear: delete all.'),
  elements: z.array(elementInput).max(24).optional().describe('Elements for add / replace.'),
  ids: z.array(z.string()).optional().describe('Element ids to remove.'),
});

const ELEMENT_DEFAULTS: Omit<CustomElement, 'id'> = {
  kind: 'box',
  anchor: 'ground',
  xFrac: 0,
  yFrac: 0,
  zOffsetM: 0,
  widthM: 6,
  depthM: 6,
  heightM: 4,
  rotationDeg: 0,
  colorHex: '#d8cbb4',
  material: 'stone',
  opacity: 1,
  repeatCount: 1,
  repeatAxis: 'x',
  spacingM: null,
};

/** One tool element merged over an existing element (or the defaults); only the fields the model sent change. */
function mergeElement(input: ElementInput, cur?: CustomElement): CustomElement {
  const base: CustomElement = cur ?? { id: input.id, ...ELEMENT_DEFAULTS };
  const pick = <K extends keyof ElementInput & keyof CustomElement>(k: K) => (input[k] !== undefined && input[k] !== null ? input[k] : base[k]);
  return {
    ...base,
    id: strOr(input.id, base.id, 24),
    kind: input.kind ?? base.kind,
    anchor: input.anchor ?? base.anchor,
    xFrac: pick('xFrac') as number,
    yFrac: pick('yFrac') as number,
    zOffsetM: pick('zOffsetM') as number,
    widthM: pick('widthM') as number,
    depthM: pick('depthM') as number,
    heightM: pick('heightM') as number,
    rotationDeg: pick('rotationDeg') as number,
    colorHex: hexOr(input.colorHex, base.colorHex),
    material: input.material ?? base.material,
    opacity: pick('opacity') as number,
    repeatCount: pick('repeatCount') as number,
    repeatAxis: input.repeatAxis ?? base.repeatAxis,
    spacingM: input.spacingM === null ? null : input.spacingM !== undefined ? input.spacingM : base.spacingM,
  };
}

/** Add new elements or update existing ones by id (ids match case-insensitively). */
function upsertElements(cur: readonly CustomElement[], inputs: readonly ElementInput[]): CustomElement[] {
  const out = cur.slice();
  for (const inp of inputs) {
    const key = inp.id.trim().toLowerCase();
    const at = out.findIndex((e) => e.id.toLowerCase() === key);
    if (at >= 0) out[at] = mergeElement(inp, out[at]);
    else out.push(mergeElement(inp));
  }
  return out;
}

/** The massing with the sculpting fields the model sent applied (null tiers / towerCount clear them). */
function applySculpt<M extends CustomBuildingSpec['massing']>(m: M, input: Partial<Record<keyof typeof sculptFields, unknown>>): M {
  const i = input as { twistPerFloorDeg?: number; taperTopRatio?: number; cornerChamferM?: number; towerCount?: number | null; tiers?: z.infer<typeof tierInput>[] | null };
  const cur = sculptOf({ massing: m });
  return {
    ...m,
    twistPerFloorDeg: numOr(i.twistPerFloorDeg, cur.twistPerFloorDeg, -12, 12),
    taperTopRatio: numOr(i.taperTopRatio, cur.taperTopRatio, 0.45, 1.15),
    cornerChamferM: numOr(i.cornerChamferM, cur.cornerChamferM, 0, 8),
    towerCount: i.towerCount === null ? null : i.towerCount !== undefined ? numOr(i.towerCount, 1, 1, 4, true) : cur.towerCount,
    tiers:
      i.tiers === null
        ? []
        : i.tiers !== undefined
          ? i.tiers.slice(0, 6).map((t) => ({
              fromFrac: numOr(t.fromFrac, 0, 0, 1),
              toFrac: numOr(t.toFrac, 1, 0, 1),
              scaleX: numOr(t.scaleX, 1, 0.45, 1.25),
              scaleY: numOr(t.scaleY, 1, 0.45, 1.25),
              offsetXFrac: numOr(t.offsetXFrac, 0, -0.35, 0.35),
              offsetYFrac: numOr(t.offsetYFrac, 0, -0.35, 0.35),
              rotationDeg: numOr(t.rotationDeg, 0, -45, 45),
              skyGarden: !!t.skyGarden,
              facadeHex: t.facadeHex && HEX.test(t.facadeHex.trim()) ? t.facadeHex.trim().toLowerCase() : null,
            }))
          : cur.tiers,
  };
}

/** The facade with the material fields the model sent applied (null colours reset to the default). */
function applyFacadeExtras<F extends CustomBuildingSpec['facade']>(f: F, input: Partial<Record<keyof typeof facadeExtraFields, unknown>>): F {
  const i = input as { pattern?: F['pattern']; podiumHex?: string | null; glassHex?: string | null; glassOpacity?: number; slabEdgeHex?: string | null };
  const hex = (v: string | null | undefined, curV: string | null | undefined) => (v === null ? null : v !== undefined ? hexOr(v, curV ?? '') || null : (curV ?? null));
  return {
    ...f,
    pattern: i.pattern ?? f.pattern ?? 'standard',
    podiumHex: hex(i.podiumHex, f.podiumHex),
    glassHex: hex(i.glassHex, f.glassHex),
    glassOpacity: numOr(i.glassOpacity, f.glassOpacity ?? 0.78, 0.35, 0.95),
    slabEdgeHex: hex(i.slabEdgeHex, f.slabEdgeHex),
  };
}

function summarizeLabel(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case 'get_current_design':
      return 'Checked plot & rules';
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
      if (input.twistPerFloorDeg !== undefined) parts.push('twist');
      if (input.taperTopRatio !== undefined) parts.push('taper');
      if (input.cornerChamferM !== undefined) parts.push('chamfers');
      if (input.towerCount !== undefined) parts.push(input.towerCount === null ? 'auto towers' : `${input.towerCount} towers`);
      if (input.tiers !== undefined) parts.push('tiers');
      return parts.length ? `Updated form: ${parts.join(', ')}` : 'Updated massing & floors';
    }
    case 'update_facade_and_crown': {
      const parts: string[] = [];
      if (input.cladding) parts.push(String(input.cladding));
      if (input.balcony) parts.push(`${input.balcony} balconies`);
      if (input.greenWallEvery !== undefined) parts.push(Number(input.greenWallEvery) > 0 ? 'green walls' : 'no green walls');
      if (input.crownStyle) parts.push(`${input.crownStyle} crown`);
      if (input.pattern) parts.push(`${input.pattern} pattern`);
      if (input.glassHex !== undefined) parts.push('glass tint');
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
    case 'sculpt_custom_elements': {
      const els = (input.elements as { id?: string; kind?: string }[] | undefined) ?? [];
      const ids = (input.ids as string[] | undefined) ?? [];
      const names = els.map((e) => e.kind ?? e.id ?? 'element').slice(0, 3);
      switch (input.mode) {
        case 'clear':
          return 'Cleared custom elements';
        case 'remove':
          return `Removed ${ids.length ? ids.slice(0, 3).join(', ') : 'elements'}`;
        case 'replace':
          return `Set elements: ${names.join(', ') || 'none'}`;
        default:
          return `Sculpted ${names.join(', ') || 'elements'}`;
      }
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
        customElements: clean.customElements ?? [],
      },
      bangkokY7Result: feedback,
    };
  };

  const trackTool = async <T>(toolName: string, input: Record<string, unknown>, fn: () => T): Promise<T> => {
    const ev: AgentToolEvent = { id: `t-${++seq}`, tool: toolName, label: summarizeLabel(toolName, input), status: 'running' };
    toolEvents.push(ev);
    args.onToolEvent?.({ ...ev });
    try {
      return fn();
    } finally {
      ev.status = 'done';
      args.onToolEvent?.({ ...ev });
    }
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
                greenery: input.roofGreenery ?? true,
              },
              openArea: {
                landscape: input.landscape ?? base.openArea.landscape,
                waterFeature: input.waterFeature ?? base.openArea.waterFeature,
                sportsFeature: input.sportsFeature ?? base.openArea.sportsFeature,
                pavilions: input.pavilions ?? true,
                pathLighting: input.pathLighting ?? true,
                deckTrees: input.deckTrees ?? true,
              },
              customElements: upsertElements([], input.customElements ?? []),
            };
            spec.massing = applySculpt({ ...spec.massing, twistPerFloorDeg: 0, taperTopRatio: 1, cornerChamferM: 0, towerCount: null, tiers: [] }, input);
            spec.facade = applyFacadeExtras({ ...spec.facade, pattern: 'standard', podiumHex: null, glassHex: null, glassOpacity: 0.78, slabEdgeHex: null }, input);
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
            next.massing = applySculpt(next.massing, input);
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
            next.facade = applyFacadeExtras(next.facade, input);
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
                greenery: input.roofGreenery ?? cur.roof.greenery,
              },
              openArea: {
                ...cur.openArea,
                landscape: input.landscape ?? cur.openArea.landscape,
                waterFeature: input.waterFeature ?? cur.openArea.waterFeature,
                sportsFeature: input.sportsFeature ?? cur.openArea.sportsFeature,
                pavilions: input.pavilions ?? cur.openArea.pavilions,
                pathLighting: input.pathLighting ?? cur.openArea.pathLighting,
                deckTrees: input.deckTrees ?? cur.openArea.deckTrees,
              },
              customElements: input.customElements ? upsertElements(elementsOf(cur), input.customElements) : cur.customElements,
            };
            return commitSpec(next);
          }),
      }),

      sculpt_custom_elements: tool({
        description:
          'Add, update (by id), replace, remove or clear freeform 3D architectural elements (domes, arches, spires, fin arrays, cantilevered decks, sky-bridges, pergolas, glass atriums, pools, groves, helipads, sculptures; repeatable as colonnades or rings) live in 3D.',
        inputSchema: sculptElementsInput,
        execute: async (input) =>
          trackTool('sculpt_custom_elements', input, () => {
            const cur = workingSpec ?? defaultBaseSpec(args.site);
            const have = elementsOf(cur);
            const drop = new Set((input.ids ?? []).map((x) => x.trim().toLowerCase()));
            const els =
              input.mode === 'clear'
                ? []
                : input.mode === 'remove'
                  ? have.filter((e) => !drop.has(e.id.toLowerCase()))
                  : input.mode === 'replace'
                    ? upsertElements([], input.elements ?? [])
                    : upsertElements(have, input.elements ?? []);
            return commitSpec({ ...cur, customElements: els.slice(0, 24) });
          }),
      }),
    };

    const nextMessages: ModelMessage[] = [...args.history, { role: 'user', content: prompt }];

    const result = await generateText({
      model,
      system: buildAgentSystemPrompt(args.site, workingSpec),
      messages: nextMessages,
      tools,
      stopWhen: stepCountIs(10),
      maxOutputTokens: 16384,
      maxRetries: 2,
      abortSignal: args.signal,
      timeout: { totalMs: 240_000, stepMs: REQUEST_TIMEOUT_MS },
      ...(provider === 'google'
        ? { providerOptions: { google: { thinkingConfig: { thinkingLevel: 'low' } } } }
        : {}),
    });

    const text = result.text.trim();
    if (!text && toolEvents.length === 0) {
      const name = findProvider(provider).label;
      if (result.finishReason === 'length') {
        throw new AiClientError(
          'bad-output',
          `${name} ran out of response tokens before updating the building. Please try again.`,
          { provider },
        );
      }
      throw new AiClientError(
        'bad-output',
        `${name} finished without editing the building (${result.finishReason || 'empty response'}). Try again or pick another model.`,
        { provider },
      );
    }

    const replyText =
      text ||
      (workingSpec
        ? `Updated ${workingSpec.name}: ${toolEvents.map((t) => t.label).join('; ')}.`
        : toolEvents.map((t) => t.label).join('; '));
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
