import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  icon: LucideIcon;
  /** One line. */
  title: string;
  /** One pill button. */
  action?: ReactNode;
  className?: string;
}

/** 48px round icon on surface-2, one line, one action. No illustrations. */
export function EmptyState({ icon: Icon, title, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center gap-4 px-6 py-12 text-center', className)}>
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-ink">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-h2 text-ink">{title}</p>
      {action}
    </div>
  );
}
