import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  /** Actions render on the end side. */
  actions?: ReactNode;
  className?: string;
}

/** Every page starts with this: serif display title, one-line description, actions at the end. */
export function PageHeader({ title, description, eyebrow, actions, className }: PageHeaderProps) {
  return (
    <header
      className={cn(
        'mb-8 flex flex-wrap items-end justify-between gap-4 animate-fade-up',
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow ? <p className="mb-1 text-overline uppercase text-accent">{eyebrow}</p> : null}
        <h1 className="font-display text-display text-ink">{title}</h1>
        {description ? <p className="mt-1 text-ink text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-3">{actions}</div> : null}
    </header>
  );
}
