import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * shadcn/ui Button in the Drafting Obsidian finish: a monochrome filled primary, hairline secondary / outline surfaces with
 * a 1px specular top edge, and the marigold `ai` accent reserved for the assistant. No Preflight is loaded, so the base
 * classes reset the user-agent button chrome themselves.
 */
const buttonVariants = cva(
  [
    'inline-flex shrink-0 cursor-pointer appearance-none items-center justify-center gap-1.5 whitespace-nowrap',
    'm-0 border border-solid border-transparent bg-transparent font-medium leading-none no-underline select-none',
    'transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-150',
    'active:not-disabled:translate-y-px disabled:cursor-default disabled:opacity-45',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ].join(' '),
  {
    variants: {
      variant: {
        default: 'border-primary bg-primary font-semibold text-primary-foreground elev-primary hover:not-disabled:opacity-88',
        secondary:
          'border-line-2 bg-secondary text-secondary-foreground elev-spec hover:not-disabled:border-line-3 hover:not-disabled:bg-surface-3',
        outline: 'border-line-2 bg-transparent text-foreground hover:not-disabled:border-line-3 hover:not-disabled:bg-secondary',
        ghost: 'text-muted-foreground hover:not-disabled:bg-secondary hover:not-disabled:text-foreground',
        destructive:
          'border-line-2 bg-secondary text-destructive elev-spec hover:not-disabled:border-rose/40 hover:not-disabled:bg-rose/14',
        ai: 'border-ai-line bg-ai-soft font-semibold text-ai-ink hover:not-disabled:border-ai hover:not-disabled:bg-ai/18 [&_svg]:text-ai',
        link: 'h-auto border-0 p-0 text-link hover:underline',
      },
      size: {
        default: 'h-9 rounded-ui px-3.5 text-[13px]',
        sm: "h-[30px] rounded-full px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-10 rounded-ui px-4 text-sm',
        icon: 'size-8 rounded-full p-0',
        'icon-sm': 'size-[26px] rounded-full p-0',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'default' },
  },
);

type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      data-slot="button"
      // a plain <button> defaults to submit; only forms that ask for it should submit
      type={asChild ? type : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants, type ButtonProps };
