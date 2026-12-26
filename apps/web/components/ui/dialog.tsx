'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogOverlay({ className, ...props }: ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn('fixed inset-0 z-overlay animate-fade-in bg-scrim', className)}
      {...props}
    />
  );
}

export function DialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { children: ReactNode }) {
  const t = useTranslations('kit');
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Content
        className={cn(
          'fixed inset-x-4 top-1/2 z-modal mx-auto flex max-w-lg -translate-y-1/2 animate-dialog-in flex-col overflow-hidden rounded-card bg-surface shadow-overlay',
          className,
        )}
        // Never taller than the viewport minus 48px; the body scrolls, the title and footer stay put.
        style={{ maxHeight: 'calc(100dvh - 3rem)', ...props.style }}
        // Focus the first control without scrolling, so the title and description stay in view.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const root = event.currentTarget as HTMLElement;
          const first = root.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, button:not([data-dialog-close]), a[href]');
          (first ?? root).focus({ preventScroll: true });
        }}
        {...props}
      >
        <div className="flex-1 overflow-y-auto px-6">
          {children}
          <div aria-hidden className="h-6" />
        </div>
        <DialogPrimitive.Close
          data-dialog-close=""
          aria-label={t('close')}
          className="absolute end-4 top-4 z-sticky rounded-full p-2 text-muted transition-colors duration-fast hover:bg-surface-2 hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('sticky top-0 z-sticky -mx-6 bg-surface px-6 pb-3 pt-6 pe-14 text-h1 text-ink', className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn('mt-1 text-small text-muted', className)} {...props} />;
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('sticky bottom-0 z-sticky -mx-6 mt-6 flex justify-end gap-3 border-t border-default bg-surface px-6 py-4', className)}
      {...props}
    />
  );
}
