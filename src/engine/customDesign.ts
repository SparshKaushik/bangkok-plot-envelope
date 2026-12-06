// Typed contract for custom AI concept generation; full implementation lands from the engine worktree.
import type { SiteAnalysis } from './analysis';
import type { CustomBuildingSpec } from './customSpec';
import { generateDesigns, type Design } from './designs';
import type { Envelope } from './envelope';
import type { SiteInput } from './types';

export function generateCustomDesign(
  input: SiteInput,
  analysis: SiteAnalysis,
  envB: Envelope,
  envC: Envelope,
  spec: CustomBuildingSpec,
): Design {
  const base = generateDesigns({ ...input, type: spec.legalBasis }, analysis, envB, envC);
  const pick = base.find((d) => d.feasible && d.floors.length > 0) ?? base[0];
  return {
    ...pick,
    id: 'custom',
    name: spec.name,
    tagline: spec.tagline,
    customSpec: spec,
    unitLabel: spec.program.unitLabel,
  };
}
