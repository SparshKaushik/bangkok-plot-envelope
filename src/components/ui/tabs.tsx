import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn('flex flex-col', className)} {...props} />;
}

/** Segmented pill strip; scrolls sideways (scrollbar hidden) when the triggers overflow. */
function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'flex w-full gap-0.5 overflow-x-auto rounded-xl border border-solid border-border bg-secondary p-[3px] no-scrollbar',
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'm-0 inline-flex flex-1 cursor-pointer appearance-none items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border-0',
        'bg-transparent px-2.5 py-[7px] text-[12.5px] leading-[1.3] font-semibold text-muted-foreground transition-[background-color,color,box-shadow] duration-150',
        'hover:text-foreground disabled:cursor-default disabled:opacity-45',
        'data-[state=active]:bg-seg-on data-[state=active]:text-foreground data-[state=active]:elev-seg',
        "[&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={cn('outline-none', className)} {...props} />;
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
