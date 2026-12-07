import type { ReactNode } from 'react';
import { XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

export interface ModalTabs<T extends string> {
  value: T;
  onChange(v: T): void;
  items: { id: T; label: ReactNode }[];
  /** Extra classes for the tab strip (e.g. tinting icons inside the triggers). */
  className?: string;
}

/**
 * Centred glass dialog (bottom sheet on phones) on shadcn/ui `Dialog`: Radix supplies the focus trap, Esc, outside-click
 * dismissal, scroll lock and focus return; it animates in and out. With `tabs`, the strip sits under the title and the
 * body becomes the active tab's panel, so the triggers and panel are wired together for assistive tech.
 */
export function Modal<T extends string = string>(props: {
  open: boolean;
  title: ReactNode;
  subtitle?: ReactNode;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  tabs?: ModalTabs<T>;
  wide?: boolean;
  className?: string;
  /** Called as the dialog closes; preventDefault() to steer focus somewhere other than the trigger. */
  onCloseAutoFocus?(e: Event): void;
}) {
  const { tabs } = props;
  const body =
    'thin-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3.5 pb-[18px] max-[720px]:px-4 max-[720px]:pt-3 max-[720px]:pb-4';
  return (
    <Dialog open={props.open} onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent
        className={cn(props.wide && 'w-[min(780px,100%)]', props.className)}
        onCloseAutoFocus={props.onCloseAutoFocus}
        {...(props.subtitle ? {} : { 'aria-describedby': undefined })}
      >
        <DialogHeader>
          <div className="min-w-0 flex-1">
            <DialogTitle>{props.title}</DialogTitle>
            {props.subtitle && <DialogDescription>{props.subtitle}</DialogDescription>}
          </div>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label="Close" title="Close (Esc)">
              <XIcon />
            </Button>
          </DialogClose>
        </DialogHeader>
        {tabs ? (
          <Tabs value={tabs.value} onValueChange={(v) => tabs.onChange(v as T)} className="min-h-0 flex-1">
            <div className="border-b border-solid border-border px-5 pb-2.5 max-[720px]:px-4 max-[720px]:pb-2">
              <TabsList className={tabs.className}>
                {tabs.items.map((it) => (
                  <TabsTrigger key={it.id} value={it.id}>
                    {it.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <TabsContent value={tabs.value} className={body}>
              {props.children}
            </TabsContent>
          </Tabs>
        ) : (
          <div className={body}>{props.children}</div>
        )}
        {props.footer && <DialogFooter>{props.footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

export const DISCLAIMER = (
  <>
    Not legal advice. Zone from BMA GIS; confirm with an official zone certificate (<span lang="th">หนังสือรับรองการใช้ประโยชน์ที่ดิน</span>
    ). FAR/OSR from the 2013 statute.
  </>
);
