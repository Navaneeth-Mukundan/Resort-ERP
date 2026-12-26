'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type ToastTone = 'success' | 'danger' | 'warning' | 'info';

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** Optional action, e.g. Undo after an optimistic update. */
  action?: { label: string; onClick: () => void };
  /** ms; 0 keeps it until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function dismissToast(id: number): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

/** Imperative toast API: `toast({ title: 'Saved', tone: 'success' })`. */
export function toast(options: ToastOptions): number {
  const id = nextId++;
  items = [...items, { tone: 'info', duration: 5000, ...options, id }];
  emit();
  const duration = options.duration ?? 5000;
  if (duration > 0) setTimeout(() => dismissToast(id), duration);
  return id;
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const getSnapshot = () => items;
const getServerSnapshot = () => items;

const tones: Record<ToastTone, { icon: typeof Info; className: string }> = {
  success: { icon: CheckCircle2, className: 'text-success' },
  danger: { icon: AlertCircle, className: 'text-danger' },
  warning: { icon: TriangleAlert, className: 'text-warning' },
  info: { icon: Info, className: 'text-info' },
};

export function Toaster() {
  const tr = useTranslations('kit');
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-toast flex flex-col items-end gap-3 sm:inset-x-auto sm:end-6 sm:bottom-6 sm:w-96 print:hidden"
    >
      {list.map((t) => {
        const { icon: Icon, className } = tones[t.tone ?? 'info'];
        return (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full animate-fade-up items-start gap-3 rounded-panel bg-surface-2 p-4 shadow-overlay"
          >
            <Icon className={cn('mt-0.5 size-5 shrink-0', className)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-body-strong text-ink">{t.title}</p>
              {t.description ? <p className="text-small text-muted">{t.description}</p> : null}
              {t.action ? (
                <Button
                  variant="link"
                  size="sm"
                  className="mt-1 h-auto p-0"
                  onClick={() => {
                    t.action?.onClick();
                    dismissToast(t.id);
                  }}
                >
                  {t.action.label}
                </Button>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={tr('dismiss')}
              onClick={() => dismissToast(t.id)}
              className="rounded-full p-1.5 text-faint transition-colors duration-fast hover:bg-surface-2 hover:text-ink"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
