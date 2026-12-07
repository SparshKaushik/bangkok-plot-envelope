// Schema and sanitizer for AI-assisted custom building designs.
// The LLM outputs a Zod-validated CustomBuildingSpec describing form, program, facade decoration,
// rooftop crown and open-area amenities; the deterministic Bangkok ย.7 engine still enforces all
// setbacks, 2:1 planes, FAR, OSR, parking, EIA and line-by-line area reconciliation.
import { z } from 'zod';
import type { BuildingType } from './types';

const HEX = /^#[0-9a-fA-F]{6}$/;
const hexColor = (fallback: string) =>
  z
    .string()
    .transform((s) => (HEX.test(s.trim()) ? s.trim().toLowerCase() : fallback))
    .default(fallback);

export const MASSING_STYLES = ['auto', 'courtyard-u', 'terraced-ziggurat', 'tower-podium', 'sculpted-step'] as const;
export const CLADDING_STYLES = [
  'tropical-teak',
  'terracotta-breeze',
  'raw-concrete',
  'curtain-glass',
  'neo-arches',
  'biophilic-green',
] as const;
export const BALCONY_STYLES = ['deep', 'staggered', 'juliet', 'brise-soleil', 'none'] as const;
export const FIN_FINISHES = ['slab', 'bronze', 'gold', 'aluminium', 'dark-steel', 'teak', 'terracotta'] as const;
export const GLOW_PALETTES = ['warm-amber', 'sunset-gold', 'cool-office', 'crisp-white', 'neon-accent'] as const;
export const STREET_STYLES = ['shopfront-awnings', 'porte-cochere', 'colonnade', 'glass-lobby'] as const;
export const CROWN_STYLES = ['illuminated-halo', 'vertical-fins', 'thai-pavilion', 'timber-trellis', 'stepped-lantern', 'minimal'] as const;
export const ROOF_AMENITIES = [
  'infinity-pool',
  'rooftop-bar',
  'sky-forest',
  'solar-chillers',
  'jogging-loop',
  'pickleball-court',
  'minimal',
] as const;
export const LANDSCAPE_THEMES = ['tropical-palms', 'zen-courtyard', 'mediterranean', 'urban-plaza'] as const;
export const WATER_FEATURES = ['resort-pool', 'lap-pool', 'koi-pond', 'fountain-plaza', 'none'] as const;
export const SPORTS_FEATURES = [
  'pickleball-court',
  'half-basketball',
  'jogging-loop',
  'amphitheatre-lawn',
  'cafe-terrace',
  'none',
] as const;
export const FACADE_PATTERNS = [
  'standard',
  'diagrid',
  'ribbon',
  'vertical-louvres',
  'horizontal-fins',
  'arched',
  'perforated',
  'checker',
] as const;
export const ELEMENT_KINDS = [
  'box',
  'cylinder',
  'arch',
  'dome',
  'spire',
  'fin-array',
  'cantilever-deck',
  'sky-bridge',
  'pergola',
  'glass-atrium',
  'water-pool',
  'tree-grove',
  'helipad',
  'sculpture',
] as const;
export const ELEMENT_ANCHORS = ['ground', 'podium', 'mid', 'roof'] as const;
export const ELEMENT_MATERIALS = ['stone', 'wood', 'glass', 'metal', 'concrete', 'emissive', 'water', 'foliage'] as const;
export const REPEAT_AXES = ['x', 'y', 'radial'] as const;

export type FacadePattern = (typeof FACADE_PATTERNS)[number];
export type ElementKind = (typeof ELEMENT_KINDS)[number];
export type ElementAnchor = (typeof ELEMENT_ANCHORS)[number];
export type ElementMaterial = (typeof ELEMENT_MATERIALS)[number];

/** A lenient number: anything finite parses (the sanitizer clamps it), so an out-of-range AI value never fails a whole spec. */
const num = () => z.number().finite();
/** An optional colour: a valid #rrggbb (lower-cased) or null. */
const optHex = () =>
  z
    .union([z.string(), z.null()])
    .transform((s) => (typeof s === 'string' && HEX.test(s.trim()) ? s.trim().toLowerCase() : null))
    .optional();
const lenientEnum = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z
    .string()
    .optional()
    .transform((s): T[number] => (s && (values as readonly string[]).includes(s) ? (s as T[number]) : fallback));

/**
 * A sculpted vertical zone of the tower (or upper block): floors whose height fraction falls in [fromFrac, toFrac)
 * are scaled, shifted and rotated in plan about the tower's axis (the first matching tier wins). Every sculpted plate
 * is still intersected with the legal envelope at its height, so setbacks and the 2 : 1 plane hold by construction.
 */
export const SculptTierSchema = z.object({
  /** Bottom of the zone as a fraction of the sculptable floors (0 = first floor above the podium / ground). */
  fromFrac: num().default(0),
  /** Top of the zone (exclusive, 1 = the roof). */
  toFrac: num().default(1),
  /** Plan scale along the street (0.45–1.25). */
  scaleX: num().default(1),
  /** Plan scale across the plot depth (0.45–1.25). */
  scaleY: num().default(1),
  /** Shift along the street as a fraction of the plate's half-length (−0.35–0.35). */
  offsetXFrac: num().default(0),
  /** Shift across the depth as a fraction of the plate's half-depth (−0.35–0.35). */
  offsetYFrac: num().default(0),
  /** Extra plan rotation of the whole zone (−45–45°). */
  rotationDeg: num().default(0),
  /** Open the zone's first floor as a landscaped sky garden (the plate pulls in 3 m on every side). */
  skyGarden: z.boolean().optional(),
  /** Facade colour of this zone (#rrggbb), e.g. a bronze sky-box on a white tower. */
  facadeHex: optHex(),
});
export type SculptTier = z.infer<typeof SculptTierSchema>;

/**
 * A freeform architectural element placed relative to the building: domes, arches, spires, decks, groves… Purely
 * architectural (no floor area); the engine keeps every instance on the plot (ground) or inside the building's ground
 * footprint (raised anchors) and under the 2 : 1 plane and the 23 m mid-rise cap, trimming or dropping what cannot fit.
 */
export const CustomElementSchema = z.object({
  /** Short stable id so later turns can update or remove this element (e.g. "dome-1"). */
  id: z.string().default(''),
  kind: lenientEnum(ELEMENT_KINDS, 'box'),
  anchor: lenientEnum(ELEMENT_ANCHORS, 'ground'),
  /** Offset along the street as a fraction of the anchor footprint's half-length (−0.9–0.9). */
  xFrac: num().default(0),
  /** Offset across the depth as a fraction of the anchor footprint's half-depth (−0.9–0.9; + = towards the back). */
  yFrac: num().default(0),
  /** Vertical offset from the anchor level in metres (−6–24). */
  zOffsetM: num().default(0),
  widthM: num().default(6),
  depthM: num().default(6),
  heightM: num().default(4),
  rotationDeg: num().default(0),
  colorHex: hexColor('#d8cbb4'),
  material: lenientEnum(ELEMENT_MATERIALS, 'stone'),
  opacity: num().default(1),
  /** Copies (1–12): a colonnade, a row of lanterns, a ring of palms. */
  repeatCount: num().default(1),
  repeatAxis: lenientEnum(REPEAT_AXES, 'x'),
  /** Centre-to-centre spacing of the copies (or the ring radius for 'radial'); null = automatic. */
  spacingM: z.number().finite().nullable().optional(),
});
export type CustomElement = z.infer<typeof CustomElementSchema>;
/** An element as an author or a model may write it: every field but the id optional. */
export type CustomElementInput = z.input<typeof CustomElementSchema>;

export const CustomBuildingSpecSchema = z.object({
  /** Short title shown on the concept card (2–4 words, e.g. "Tropical Wellness Resort"). */
  name: z.string().min(2).max(40),
  /** One-sentence builder-friendly description of the concept. */
  tagline: z.string().min(4).max(140),
  /** Underlying Bangkok 2013 ย.7 legal use category that governs statutory rules. */
  legalBasis: z.enum(['condo', 'mixed', 'dorm', 'hotel', 'office']),
  /** Short explanation of how this concept fits the site and which Bangkok rules bind it. */
  rationale: z.string().max(320).default(''),

  program: z.object({
    /** Ground floor height (m), clamped ≥ legal min (3.5 m retail / 4.0 m lobby). */
    groundFloorHeight: z.number().min(3.5).max(7.0).default(4.8),
    /** Typical floor height (m), clamped ≥ MR55 min (2.6 m res/hotel, 3.0 m office). */
    typicalFloorHeight: z.number().min(2.6).max(4.8).default(3.1),
    /** Average unit / suite / studio size in m² (ignored for pure office). */
    avgUnitArea: z.number().min(15).max(160).default(38),
    /** Net-to-gross efficiency (0.58–0.84). */
    netToGross: z.number().min(0.58).max(0.84).default(0.74),
    /** Plural label for units shown in KPIs & breakdown (e.g. "suites", "lofts", "clinics", "units"). */
    unitLabel: z.string().min(2).max(16).default('units'),
    /** Share of ground floor after lobby allocated to street-facing retail/cafés (0–0.75). */
    groundRetailShare: z.number().min(0).max(0.75).default(0),
    /** Optional stricter developer parking target (1 bay per X m² usable); null = statutory minimum. */
    stricterParkingPerSqm: z.number().min(25).max(120).nullable().default(null),
  }),

  massing: z.object({
    /** Preferred architectural silhouette. */
    style: z.enum(MASSING_STYLES).default('auto'),
    /** Optional max storeys cap (e.g. boutique 6-floor concept); null = fill allowed envelope. */
    maxStoreys: z.number().int().min(2).max(45).nullable().default(null),
    /** Tower plate depth (m) for high-rise concepts (16–30 m). */
    towerDepth: z.number().min(16).max(30).default(23),
    /** Top crown step-back floors on high-rise towers (0–4). */
    crownStepFloors: z.number().int().min(0).max(4).default(2),
    /** Carve an open landscaped sky-garden floor partway up tall towers (≥ 10 floors). */
    midTowerSkyGarden: z.boolean().default(false),
    /** Connect twin / multi-tower clusters with an enclosed architectural sky-bridge inside the envelope. */
    skyBridge: z.boolean().default(false),
    /** Prefer high-rise regime C when allowed, or mid-rise regime B (under 23 m). */
    preferredRegime: z.enum(['auto', 'B', 'C']).default('auto'),
    // ---- parametric sculpting (all optional; omitted = an unsculpted massing)
    /** Progressive plan rotation per sculptable floor, in degrees (−12–12, default 0): a twisting tower. */
    twistPerFloorDeg: num().optional(),
    /** Plan scale of the top floor relative to the bottom (0.45–1.15, default 1): < 1 tapers, > 1 flares. */
    taperTopRatio: num().optional(),
    /** Corner chamfer of every sculpted plate in metres (0–8, default 0): octagonal / diamond silhouettes. */
    cornerChamferM: num().optional(),
    /** Number of towers asked for (1–4) or null (default) to let the engine choose. */
    towerCount: num().nullable().optional(),
    /** Custom vertical zones (max 6): cantilevered sky-boxes, shifted blocks, recessed waists, multi-tone stacks. */
    tiers: z.array(SculptTierSchema).optional(),
  }),

  facade: z.object({
    cladding: z.enum(CLADDING_STYLES).default('tropical-teak'),
    balcony: z.enum(BALCONY_STYLES).default('deep'),
    /** Primary slab / wall colour (#rrggbb). */
    primaryHex: hexColor('#c9bda8'),
    /** Secondary trim / mullion accent (#rrggbb). */
    accentHex: hexColor('#8d6b43'),
    finFinish: z.enum(FIN_FINISHES).default('bronze'),
    /** Vertical fin spacing in metres (1.8–6.0). */
    finSpacing: z.number().min(1.8).max(6.0).default(3.6),
    /** Window bays per 12 m facade tile (2 = wide lofts, 6 = tight studios). */
    windowBays: z.number().int().min(2).max(6).default(3),
    glow: z.enum(GLOW_PALETTES).default('warm-amber'),
    streetLevel: z.enum(STREET_STYLES).default('glass-lobby'),
    /** Awning / canopy accent colour for ground-level shopfronts or canopies (#rrggbb). */
    awningHex: hexColor('#b85d3b'),
    /** Add lush biophilic planter troughs & shrubs along every Nth floor (0 = off, 2–4 = every 2–4 floors). */
    greenWallEvery: z.number().int().min(0).max(5).default(0),
    // ---- material freedom (all optional)
    /** Facade pattern painted on the cladding and expressed in 3D (diagrid exoskeleton, louvres, fins…; default 'standard'). */
    pattern: z.enum(FACADE_PATTERNS).optional(),
    /** Podium / base colour distinct from the tower (#rrggbb, null = the primary colour). */
    podiumHex: optHex(),
    /** Glazing tint (#rrggbb, null = neutral blue-grey): emerald, bronze, champagne, obsidian, cobalt… */
    glassHex: optHex(),
    /** Opacity of glass rails, bridges and glass elements (0.35–0.95, default 0.78). */
    glassOpacity: num().optional(),
    /** Expressed floor-slab band colour (#rrggbb, null = the primary colour). */
    slabEdgeHex: optHex(),
  }),

  crown: z.object({
    style: z.enum(CROWN_STYLES).default('illuminated-halo'),
    /** Crown frame / accent colour (#rrggbb). */
    accentHex: hexColor('#e2be7b'),
    /** Illuminated LED crown rail colour (#rrggbb). */
    glowHex: hexColor('#ffd384'),
  }),

  roof: z.object({
    amenity: z.enum(ROOF_AMENITIES).default('infinity-pool'),
    /** Include a shaded pergola / bar pavilion on the roof deck. */
    pavilion: z.boolean().default(true),
    /** Include planted beds, shrubs or trees on roof decks & upper terraces (false = clean treeless roof). */
    greenery: z.boolean().optional(),
  }),

  openArea: z.object({
    landscape: z.enum(LANDSCAPE_THEMES).default('tropical-palms'),
    waterFeature: z.enum(WATER_FEATURES).default('resort-pool'),
    sportsFeature: z.enum(SPORTS_FEATURES).default('none'),
    /** Add timber gazebos / shaded pergolas in the garden & podium park. */
    pavilions: z.boolean().default(true),
    /** Warm evening bollard / pathway accent glow nodes in the open area. */
    pathLighting: z.boolean().default(true),
    /** Scatter potted trees & shrubs on podium roofs and elevated decks (false = clear treeless podium/decks). */
    deckTrees: z.boolean().optional(),
  }),

  /** Freeform architectural elements (max 24), each with a stable id. */
  customElements: z.array(CustomElementSchema).optional(),
});

export type CustomBuildingSpec = z.infer<typeof CustomBuildingSpecSchema>;

/** Legal minimum floor-to-floor heights (m) matching MR55 ข้อ22 + slab thickness. */
function minFloorHeight(basis: BuildingType, ground: boolean, hasShops: boolean): number {
  if (ground) return hasShops ? 3.8 : basis === 'office' ? 4.0 : 3.5;
  return basis === 'office' ? 3.2 : 2.75;
}

const clampN = (v: number | null | undefined, lo: number, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;

/** Limits of the sculpting, material and element fields (the sanitizer and the agent tools clamp to these). */
export const SCULPT_LIMITS = {
  twist: [-12, 12],
  taper: [0.45, 1.15],
  chamfer: [0, 8],
  towers: [1, 4],
  tiers: 6,
  tierScale: [0.45, 1.25],
  tierOffset: [-0.35, 0.35],
  tierRotation: [-45, 45],
  glassOpacity: [0.35, 0.95],
  elements: 24,
} as const;

export const ELEMENT_LIMITS = {
  frac: [-0.9, 0.9],
  zOffset: [-6, 24],
  width: [1, 40],
  depth: [1, 40],
  height: [0.3, 35],
  rotation: [-180, 180],
  opacity: [0.2, 1],
  repeat: [1, 12],
  spacing: [0.5, 60],
} as const;

/** A tier with every value clamped (fromFrac ≤ toFrac). */
export function sanitizeTier(t: SculptTier): SculptTier {
  const L = SCULPT_LIMITS;
  let a = clampN(t.fromFrac, 0, 1, 0);
  let b = clampN(t.toFrac, 0, 1, 1);
  if (a > b) [a, b] = [b, a];
  return {
    fromFrac: a,
    toFrac: b,
    scaleX: clampN(t.scaleX, L.tierScale[0], L.tierScale[1], 1),
    scaleY: clampN(t.scaleY, L.tierScale[0], L.tierScale[1], 1),
    offsetXFrac: clampN(t.offsetXFrac, L.tierOffset[0], L.tierOffset[1], 0),
    offsetYFrac: clampN(t.offsetYFrac, L.tierOffset[0], L.tierOffset[1], 0),
    rotationDeg: clampN(t.rotationDeg, L.tierRotation[0], L.tierRotation[1], 0),
    skyGarden: !!t.skyGarden,
    facadeHex: t.facadeHex && HEX.test(t.facadeHex) ? t.facadeHex.toLowerCase() : null,
  };
}

const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);

/** Elements with every value clamped and unique, non-empty ids (kind-1, kind-2… when missing or repeated). */
export function sanitizeElements(raw: readonly CustomElement[]): CustomElement[] {
  const E = ELEMENT_LIMITS;
  const used = new Set<string>();
  return raw.slice(0, SCULPT_LIMITS.elements).map((e) => {
    const given = slug(e.id || '');
    let id = given || e.kind;
    if (!given || used.has(id)) {
      let k = 1;
      while (used.has(`${id}-${k}`)) k++;
      id = `${id}-${k}`.slice(0, 28);
    }
    used.add(id);
    const sp = e.spacingM;
    return {
      ...e,
      id,
      xFrac: clampN(e.xFrac, E.frac[0], E.frac[1], 0),
      yFrac: clampN(e.yFrac, E.frac[0], E.frac[1], 0),
      zOffsetM: clampN(e.zOffsetM, E.zOffset[0], E.zOffset[1], 0),
      widthM: clampN(e.widthM, E.width[0], E.width[1], 6),
      depthM: clampN(e.depthM, E.depth[0], E.depth[1], 6),
      heightM: clampN(e.heightM, E.height[0], E.height[1], 4),
      rotationDeg: clampN(e.rotationDeg, E.rotation[0], E.rotation[1], 0),
      opacity: clampN(e.opacity, E.opacity[0], E.opacity[1], 1),
      repeatCount: Math.round(clampN(e.repeatCount, E.repeat[0], E.repeat[1], 1)),
      spacingM: typeof sp === 'number' && Number.isFinite(sp) ? clampN(sp, E.spacing[0], E.spacing[1], 4) : null,
    };
  });
}

/** The resolved sculpting of a spec: every optional field at its default. */
export interface Sculpt {
  twistPerFloorDeg: number;
  taperTopRatio: number;
  cornerChamferM: number;
  towerCount: number | null;
  tiers: SculptTier[];
}

export function sculptOf(spec: Pick<CustomBuildingSpec, 'massing'>): Sculpt {
  const m = spec.massing;
  const L = SCULPT_LIMITS;
  const tc = m.towerCount;
  return {
    twistPerFloorDeg: clampN(m.twistPerFloorDeg, L.twist[0], L.twist[1], 0),
    taperTopRatio: clampN(m.taperTopRatio, L.taper[0], L.taper[1], 1),
    cornerChamferM: clampN(m.cornerChamferM, L.chamfer[0], L.chamfer[1], 0),
    towerCount: typeof tc === 'number' && Number.isFinite(tc) ? Math.round(clampN(tc, L.towers[0], L.towers[1], 1)) : null,
    tiers: (m.tiers ?? []).slice(0, L.tiers).map(sanitizeTier),
  };
}

/** True when the plan of the floors changes at all (twist, taper, chamfer or a tier that moves or resizes). */
export function isSculpted(s: Sculpt): boolean {
  return (
    Math.abs(s.twistPerFloorDeg) > 1e-6 ||
    Math.abs(s.taperTopRatio - 1) > 1e-6 ||
    s.cornerChamferM > 1e-6 ||
    s.tiers.some(
      (t) =>
        Math.abs(t.scaleX - 1) > 1e-6 ||
        Math.abs(t.scaleY - 1) > 1e-6 ||
        Math.abs(t.offsetXFrac) > 1e-6 ||
        Math.abs(t.offsetYFrac) > 1e-6 ||
        Math.abs(t.rotationDeg) > 1e-6 ||
        t.skyGarden,
    )
  );
}

/** The resolved facade extras of a spec. */
export interface FacadeExtras {
  pattern: FacadePattern;
  podiumHex: string | null;
  glassHex: string | null;
  glassOpacity: number;
  slabEdgeHex: string | null;
}

export function facadeExtrasOf(spec: Pick<CustomBuildingSpec, 'facade'>): FacadeExtras {
  const f = spec.facade;
  const hex = (s: string | null | undefined) => (s && HEX.test(s) ? s.toLowerCase() : null);
  return {
    pattern: f.pattern && (FACADE_PATTERNS as readonly string[]).includes(f.pattern) ? f.pattern : 'standard',
    podiumHex: hex(f.podiumHex),
    glassHex: hex(f.glassHex),
    glassOpacity: clampN(f.glassOpacity, SCULPT_LIMITS.glassOpacity[0], SCULPT_LIMITS.glassOpacity[1], 0.78),
    slabEdgeHex: hex(f.slabEdgeHex),
  };
}

/** The spec's custom elements, sanitized ([] when it has none). */
export function elementsOf(spec: CustomBuildingSpec): CustomElement[] {
  return sanitizeElements(spec.customElements ?? []);
}

/** Parse and clamp any AI or tool payload into a safe, legally bounded CustomBuildingSpec. */
export function sanitizeCustomSpec(raw: unknown): CustomBuildingSpec {
  const parsed = CustomBuildingSpecSchema.parse(raw);
  const basis = parsed.legalBasis;
  const retailShare = basis === 'office' ? 0 : Math.max(0, Math.min(0.75, parsed.program.groundRetailShare));
  const hasShops = basis === 'mixed' || retailShare > 0.05;
  const gMin = minFloorHeight(basis, true, hasShops);
  const tMin = minFloorHeight(basis, false, false);
  const unitMin = basis === 'dorm' ? 15 : basis === 'condo' || basis === 'mixed' ? 20 : 18;
  const sculpt = sculptOf(parsed);
  const extras = facadeExtrasOf(parsed);
  return {
    ...parsed,
    name: parsed.name.trim(),
    tagline: parsed.tagline.trim(),
    rationale: parsed.rationale.trim(),
    program: {
      ...parsed.program,
      groundFloorHeight: Math.max(gMin, Math.min(7.0, parsed.program.groundFloorHeight)),
      typicalFloorHeight: Math.max(tMin, Math.min(4.8, parsed.program.typicalFloorHeight)),
      avgUnitArea: Math.max(unitMin, Math.min(160, parsed.program.avgUnitArea)),
      netToGross: Math.max(0.58, Math.min(0.84, parsed.program.netToGross)),
      unitLabel: parsed.program.unitLabel.trim().toLowerCase() || 'units',
      groundRetailShare: retailShare,
    },
    massing: {
      ...parsed.massing,
      maxStoreys: parsed.massing.maxStoreys != null ? Math.max(2, Math.min(45, Math.round(parsed.massing.maxStoreys))) : null,
      towerDepth: Math.max(16, Math.min(30, parsed.massing.towerDepth)),
      crownStepFloors: Math.max(0, Math.min(4, Math.round(parsed.massing.crownStepFloors))),
      twistPerFloorDeg: sculpt.twistPerFloorDeg,
      taperTopRatio: sculpt.taperTopRatio,
      cornerChamferM: sculpt.cornerChamferM,
      towerCount: sculpt.towerCount,
      tiers: sculpt.tiers,
    },
    facade: {
      ...parsed.facade,
      finSpacing: Math.max(1.8, Math.min(6.0, parsed.facade.finSpacing)),
      windowBays: Math.max(2, Math.min(6, Math.round(parsed.facade.windowBays))),
      greenWallEvery: Math.max(0, Math.min(5, Math.round(parsed.facade.greenWallEvery))),
      ...extras,
    },
    customElements: sanitizeElements(parsed.customElements ?? []),
  };
}
