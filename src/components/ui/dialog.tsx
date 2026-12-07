import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { XIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './button';

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger(props: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

/**
 * Centred frosted-glass dialog (a bottom sheet on phones) over a blurred scrim. The panel sits inside the overlay, which
 * is the grid that centres it, so its enter / exit keyframes own `transform` outright. Radix brings the focus trap,
 * Esc, outside-click dismissal, scroll lock and focus return.
 */
function DialogContent({
  className,
  children,
  overlayClassName,
  showCloseButton = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & { overlayClassName?: string; showCloseButton?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className={cn(
          'fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-scrim p-6 backdrop-blur-[3px]',
          'data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out',
          'max-[720px]:items-end max-[720px]:justify-items-stretch max-[720px]:p-0',
          overlayClassName,
        )}
      >
        <DialogPrimitive.Content
          data-slot="dialog-content"
          className={cn(
            'relative flex max-h-[min(86vh,900px)] w-[min(640px,100%)] flex-col overflow-hidden rounded-[20px] border border-solid border-border',
            'bg-popover text-[14px] leading-[1.45] text-popover-foreground glass-blur elev-glass outline-none',
            'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
            'max-[720px]:max-h-[90vh] max-[720px]:w-full max-[720px]:rounded-b-none max-[720px]:border-b-0',
            'max-[720px]:pb-[env(safe-area-inset-bottom)] max-[720px]:data-[state=open]:animate-sheet-in',
            className,
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" className="absolute top-3 right-3" aria-label="Close" title="Close (Esc)">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Overlay>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex items-start gap-3 px-5 pt-4 pb-2.5 pr-4 max-[720px]:px-4 max-[720px]:pt-3.5 max-[720px]:pr-3', className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex items-center justify-between gap-3 border-t border-solid border-border bg-muted px-5 pt-2.5 pb-3.5',
        'max-[720px]:flex-wrap max-[720px]:px-4 max-[720px]:pb-3',
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('m-0 text-lg leading-tight font-semibold tracking-[-0.025em]', className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('m-0 mt-[3px] text-[12.5px] text-muted-foreground', className)}
      {...props}
    />
  );
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription };
