import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { IconChevron, IconClose, IconExternal, IconEye, IconPano, IconStreet } from './icons';
import { useMedia } from './useMedia';

interface Props {
  disabled: boolean;
  /** In the 3D eye-level view or Google Street View AR. */
  active: boolean;
  /** Google Maps Street View link for the facing road, or null while there is no plot. */
  mapsUrl: string | null;
  onGoogleAR(): void;
  onEyeLevel(): void;
  onExit(): void;
}

/** Menu row shared by the Street ▾ and Plot ▾ popovers: icon, bold title, optional one-line note. */
export const menuItem =
  'h-auto w-full justify-start gap-[9px] rounded-lg border-0 px-2.5 py-2 text-left text-[13px] leading-[1.25] font-normal whitespace-nowrap text-ink-2 hover:not-disabled:bg-secondary hover:not-disabled:text-foreground focus-visible:bg-secondary focus-visible:outline-none active:not-disabled:translate-y-0 [&_svg]:text-muted-foreground';

function ItemText({ title, note }: { title: ReactNode; note?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <b className="text-[13px] font-semibold text-foreground">{title}</b>
      {note && <small className="text-[11.5px] whitespace-normal text-muted-foreground">{note}</small>}
    </span>
  );
}

/** `Street ▾`: one click opens the menu, one more lands in Google Street View AR, the 3D eye-level view or Google Maps. */
export function StreetMenu({ disabled, active, mapsUrl, onGoogleAR, onEyeLevel, onExit }: Props) {
  const [open, setOpen] = useState(false);
  // phones: the right toolbar is a narrow column, so the menu opens to its left
  const phone = useMedia('(max-width: 720px)');
  const run = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  const row = cn(menuItem, 'items-start py-[9px] [&>svg]:mt-px [&>svg]:size-4');
  return (
    <div className="menu-wrap street-menu">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button className={`pill tool${active || open ? ' on' : ''}`} disabled={disabled} title="Street-level views of the plot">
            <IconStreet />
            <span className="tool-label">Street</span>
            <span className="tool-caret">
              <IconChevron dir={open ? 'up' : 'down'} />
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          side={phone ? 'left' : 'bottom'}
          align={phone ? 'start' : 'end'}
          sideOffset={8}
          className="flex w-[272px] flex-col p-[5px]"
          aria-label="Street views"
        >
          <Button variant="ghost" className={cn(row, '[&>svg]:text-ok')} onClick={run(onGoogleAR)}>
            <IconPano />
            <ItemText title="Google Street View AR" note="Real street photos with the massing overlaid" />
          </Button>
          <Button variant="ghost" className={cn(row, '[&>svg]:text-ink-2')} onClick={run(onEyeLevel)}>
            <IconEye />
            <ItemText title="3D eye-level view" note="Drop the camera onto the facing road" />
          </Button>
          {mapsUrl && (
            <Button asChild variant="ghost" className={row}>
              <a href={mapsUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
                <IconExternal />
                <ItemText title="Open in Google Maps ↗" note="Street View of the facing road, new tab" />
              </a>
            </Button>
          )}
          {active && (
            <>
              <Separator className="mx-0.5 my-1 data-[orientation=horizontal]:w-auto" />
              <Button variant="ghost" className={cn(row, 'items-center')} onClick={run(onExit)}>
                <IconClose size={14} />
                <ItemText title="Exit street view" />
              </Button>
            </>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
