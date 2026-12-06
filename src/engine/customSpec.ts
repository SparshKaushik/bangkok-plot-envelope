// Schema, sanitizer and built-in presets for AI-assisted custom building designs.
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
export const ROOF_AMENITIES = ['infinity-pool', 'rooftop-bar', 'sky-forest', 'solar-chillers', 'jogging-loop', 'pickleball-court', 'minimal'] as const;
export const LANDSCAPE_THEMES = ['tropical-palms', 'zen-courtyard', 'mediterranean', 'urban-plaza'] as const;
export const WATER_FEATURES = ['resort-pool', 'lap-pool', 'koi-pond', 'fountain-plaza', 'none'] as const;
export const SPORTS_FEATURES = ['pickleball-court', 'half-basketball', 'jogging-loop', 'amphitheatre-lawn', 'cafe-terrace', 'none'] as const;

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
  }),

  openArea: z.object({
    landscape: z.enum(LANDSCAPE_THEMES).default('tropical-palms'),
    waterFeature: z.enum(WATER_FEATURES).default('resort-pool'),
    sportsFeature: z.enum(SPORTS_FEATURES).default('none'),
    /** Add timber gazebos / shaded pergolas in the garden & podium park. */
    pavilions: z.boolean().default(true),
    /** Warm evening bollard / pathway accent glow nodes in the open area. */
    pathLighting: z.boolean().default(true),
  }),
});

export type CustomBuildingSpec = z.infer<typeof CustomBuildingSpecSchema>;

/** Legal minimum floor-to-floor heights (m) matching MR55 ข้อ22 + slab thickness. */
function minFloorHeight(basis: BuildingType, ground: boolean, hasShops: boolean): number {
  if (ground) return hasShops ? 3.8 : basis === 'office' ? 4.0 : 3.5;
  return basis === 'office' ? 3.2 : 2.75;
}

/** Parse and clamp any AI or preset payload into a safe, legally bounded CustomBuildingSpec. */
export function sanitizeCustomSpec(raw: unknown): CustomBuildingSpec {
  const parsed = CustomBuildingSpecSchema.parse(raw);
  const basis = parsed.legalBasis;
  const retailShare = basis === 'office' ? 0 : Math.max(0, Math.min(0.75, parsed.program.groundRetailShare));
  const hasShops = basis === 'mixed' || retailShare > 0.05;
  const gMin = minFloorHeight(basis, true, hasShops);
  const tMin = minFloorHeight(basis, false, false);
  const unitMin = basis === 'dorm' ? 15 : basis === 'condo' || basis === 'mixed' ? 20 : 18;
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
    },
    facade: {
      ...parsed.facade,
      finSpacing: Math.max(1.8, Math.min(6.0, parsed.facade.finSpacing)),
      windowBays: Math.max(2, Math.min(6, Math.round(parsed.facade.windowBays))),
      greenWallEvery: Math.max(0, Math.min(5, Math.round(parsed.facade.greenWallEvery))),
    },
  };
}

/** 1-click sample specs so anyone can explore custom architecture even without an API key. */
export const CUSTOM_PRESETS: { id: string; prompt: string; spec: CustomBuildingSpec }[] = [
  {
    id: 'tropical-wellness',
    prompt: 'Tropical teak wellness resort with 44 m² suites, double-height lobby, mid-tower sky garden, rooftop bar & Zen koi pond',
    spec: sanitizeCustomSpec({
      name: 'Tropical Wellness Resort',
      tagline: 'Warm teak louvers, mid-tower sky garden, rooftop lounge & Zen koi courtyard',
      legalBasis: 'hotel',
      rationale: 'Uses ย.7 hotel rules (10% open space, room-scale parking) with generous 44 m² wellness suites and lush Thai resort landscaping.',
      program: {
        groundFloorHeight: 5.4,
        typicalFloorHeight: 3.4,
        avgUnitArea: 44,
        netToGross: 0.66,
        unitLabel: 'suites',
        groundRetailShare: 0.15,
        stricterParkingPerSqm: null,
      },
      massing: {
        style: 'tower-podium',
        maxStoreys: null,
        towerDepth: 22,
        crownStepFloors: 3,
        midTowerSkyGarden: true,
        skyBridge: false,
        preferredRegime: 'auto',
      },
      facade: {
        cladding: 'tropical-teak',
        balcony: 'deep',
        primaryHex: '#c8a97e',
        accentHex: '#7c5332',
        finFinish: 'teak',
        finSpacing: 2.6,
        windowBays: 3,
        glow: 'sunset-gold',
        streetLevel: 'porte-cochere',
        awningHex: '#8a5a32',
        greenWallEvery: 3,
      },
      crown: { style: 'thai-pavilion', accentHex: '#d8b272', glowHex: '#ffd17a' },
      roof: { amenity: 'rooftop-bar', pavilion: true },
      openArea: {
        landscape: 'zen-courtyard',
        waterFeature: 'koi-pond',
        sportsFeature: 'cafe-terrace',
        pavilions: true,
        pathLighting: true,
      },
    }),
  },
  {
    id: 'biophilic-skybridge',
    prompt: 'Biophilic green condo over ground cafés with terracotta breeze blocks, sky-bridge between towers, rooftop forest & pickleball court',
    spec: sanitizeCustomSpec({
      name: 'Biophilic Sky-Bridge',
      tagline: 'Hanging greenery every 3 floors, street cafés, sky-bridge & pickleball park',
      legalBasis: 'mixed',
      rationale: 'Combines ย.7 condo-over-shops rules (30% open space, 1/60 m² retail parking) with vertical biophilic planters and active sports park.',
      program: {
        groundFloorHeight: 4.8,
        typicalFloorHeight: 3.1,
        avgUnitArea: 38,
        netToGross: 0.75,
        unitLabel: 'units',
        groundRetailShare: 0.65,
        stricterParkingPerSqm: null,
      },
      massing: {
        style: 'sculpted-step',
        maxStoreys: null,
        towerDepth: 24,
        crownStepFloors: 2,
        midTowerSkyGarden: true,
        skyBridge: true,
        preferredRegime: 'auto',
      },
      facade: {
        cladding: 'biophilic-green',
        balcony: 'staggered',
        primaryHex: '#d0b08e',
        accentHex: '#a95c3c',
        finFinish: 'terracotta',
        finSpacing: 3.8,
        windowBays: 3,
        glow: 'warm-amber',
        streetLevel: 'shopfront-awnings',
        awningHex: '#2f7a68',
        greenWallEvery: 3,
      },
      crown: { style: 'timber-trellis', accentHex: '#d5a87a', glowHex: '#ffe0a8' },
      roof: { amenity: 'sky-forest', pavilion: true },
      openArea: {
        landscape: 'tropical-palms',
        waterFeature: 'resort-pool',
        sportsFeature: 'pickleball-court',
        pavilions: true,
        pathLighting: true,
      },
    }),
  },
  {
    id: 'coliving-lofts',
    prompt: 'Stepped concrete co-living micro-lofts (26 m²), ground co-working café, rooftop jogging loop & half-basketball court',
    spec: sanitizeCustomSpec({
      name: 'Co-Living Micro-Lofts',
      tagline: 'Stepped concrete terraces, 26 m² lofts, ground café & half-basketball court',
      legalBasis: 'dorm',
      rationale: 'Uses ย.7 dormitory/serviced apartment rules (compact studio rooms, 30% open space) shaped as a stepped ziggurat with social sports deck.',
      program: {
        groundFloorHeight: 4.6,
        typicalFloorHeight: 3.0,
        avgUnitArea: 26,
        netToGross: 0.73,
        unitLabel: 'lofts',
        groundRetailShare: 0.45,
        stricterParkingPerSqm: null,
      },
      massing: {
        style: 'terraced-ziggurat',
        maxStoreys: 12,
        towerDepth: 20,
        crownStepFloors: 3,
        midTowerSkyGarden: false,
        skyBridge: false,
        preferredRegime: 'auto',
      },
      facade: {
        cladding: 'raw-concrete',
        balcony: 'brise-soleil',
        primaryHex: '#9da3aa',
        accentHex: '#3f4650',
        finFinish: 'dark-steel',
        finSpacing: 2.8,
        windowBays: 4,
        glow: 'warm-amber',
        streetLevel: 'shopfront-awnings',
        awningHex: '#c85a32',
        greenWallEvery: 2,
      },
      crown: { style: 'illuminated-halo', accentHex: '#cbd5e1', glowHex: '#fb923c' },
      roof: { amenity: 'jogging-loop', pavilion: false },
      openArea: {
        landscape: 'urban-plaza',
        waterFeature: 'fountain-plaza',
        sportsFeature: 'half-basketball',
        pavilions: false,
        pathLighting: true,
      },
    }),
  },
  {
    id: 'signature-hq',
    prompt: 'Signature reflective glass corporate HQ with 4.2 m floors, cyan LED crown, rooftop solar farm & urban sculpture plaza',
    spec: sanitizeCustomSpec({
      name: 'Signature Glass HQ',
      tagline: 'High-ceiling reflective curtain wall, cyan halo crown & rooftop solar farm',
      legalBasis: 'office',
      rationale: 'Applies ย.7 office rules (capped ≤ 10,000 m² on ≥ 16 m road or station, 1/60 m² parking) with tall 4.2 m floors and solar roof.',
      program: {
        groundFloorHeight: 6.0,
        typicalFloorHeight: 4.2,
        avgUnitArea: 60,
        netToGross: 0.82,
        unitLabel: 'suites',
        groundRetailShare: 0,
        stricterParkingPerSqm: 50,
      },
      massing: {
        style: 'tower-podium',
        maxStoreys: null,
        towerDepth: 26,
        crownStepFloors: 2,
        midTowerSkyGarden: false,
        skyBridge: true,
        preferredRegime: 'auto',
      },
      facade: {
        cladding: 'curtain-glass',
        balcony: 'none',
        primaryHex: '#63768d',
        accentHex: '#b8cde0',
        finFinish: 'aluminium',
        finSpacing: 2.4,
        windowBays: 4,
        glow: 'cool-office',
        streetLevel: 'glass-lobby',
        awningHex: '#38bdf8',
        greenWallEvery: 0,
      },
      crown: { style: 'illuminated-halo', accentHex: '#e2eef8', glowHex: '#38bdf8' },
      roof: { amenity: 'solar-chillers', pavilion: false },
      openArea: {
        landscape: 'urban-plaza',
        waterFeature: 'fountain-plaza',
        sportsFeature: 'pickleball-court',
        pavilions: false,
        pathLighting: true,
      },
    }),
  },
];
