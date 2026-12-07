import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** tailwind-merge taught our custom tokens: `rounded-ui` / `rounded-card` radii and the `elev-*` surface shadows. */
const twMerge = extendTailwindMerge<'elevation'>({
  extend: {
    theme: { radius: ['ui', 'card'] },
    classGroups: { elevation: [{ elev: ['spec', 'glass', 'glass-sm', 'seg', 'primary'] }] },
    conflictingClassGroups: { elevation: ['shadow'], shadow: ['elevation'] },
  },
});

/** Merge class names, letting later Tailwind utilities win over earlier conflicting ones (shadcn/ui `cn`). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
