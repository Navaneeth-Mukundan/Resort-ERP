'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/** Side panel on the end edge for quick view / edit. */
export function Drawer({ open, onOpenChange, title, description, children, footer, className }: DrawerProps) {
  const t = useTranslations('kit');
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-overlay animate-fade-in bg-scrim" />
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-y-3 end-3 z-modal flex w-full max-w-md animate-slide-in-end flex-col overflow-hidden rounded-card bg-surface shadow-overlay',
            className,
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-default p-6">
            <div>
              <DialogPrimitive.Title className="text-h1 text-ink">{title}</DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-small text-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              aria-label={t('close')}
              className="rounded-full p-2 text-muted transition-colors duration-fast hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </DialogPrimitive.Close>
          </header>
          <div className="flex-1 overflow-y-auto p-6">{children}</div>
          {footer ? <footer className="flex justify-end gap-3 border-t border-default p-4">{footer}</footer> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
