import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: string;
  /** Small muted line above the title. */
  eyebrow?: string;
  /** Actions render on the end side as pill buttons. */
  actions?: ReactNode;
  className?: string;
}

/** Sits on the canvas (no card): display title, one-line muted description, actions at the end. */
export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-6 flex flex-wrap items-end justify-between gap-4 animate-fade-up', className)}>
      <div className="min-w-0">
        {eyebrow ? <p className="mb-1 text-caption text-accent-text">{eyebrow}</p> : null}
        <h1 className="font-display text-display text-ink">{title}</h1>
        {description ? <p className="mt-1 text-body text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </header>
  );
}
