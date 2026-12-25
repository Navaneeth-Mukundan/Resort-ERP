import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A keyboard key cap. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex min-w-6 items-center justify-center rounded-xs bg-surface-3 px-1.5 py-0.5 font-sans text-caption text-muted',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
