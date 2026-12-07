import * as React from 'react';
import { cn } from '@/lib/utils';

/** shadcn/ui Input: a recessed field with a soft focus ring (no Preflight, so it resets the UA chrome itself). */
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'm-0 h-9 w-full min-w-0 appearance-none rounded-ui border border-solid border-input bg-field px-2.5 py-0 text-[12.5px] text-foreground',
        'transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-faint',
        'focus-visible:border-focus-line focus-visible:ring-[3px] focus-visible:ring-focus-ring',
        'disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
