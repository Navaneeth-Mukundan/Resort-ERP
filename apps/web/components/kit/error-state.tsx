import type { ReactNode } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  /** `forbidden` renders the no-permission variant. */
  variant?: 'error' | 'forbidden';
  action?: ReactNode;
  className?: string;
}

export function ErrorState({
  variant = 'error',
  title = variant === 'forbidden' ? "You don't have access to this" : 'Something went wrong',
  description,
  action,
  className,
}: ErrorStateProps) {
  const Icon = variant === 'forbidden' ? Lock : AlertTriangle;
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <span className="flex size-14 items-center justify-center rounded-full bg-danger-soft text-danger">
        <Icon className="size-6" aria-hidden />
      </span>
      <p className="text-h3 text-ink">{title}</p>
      {description ? <p className="max-w-md text-small text-muted">{description}</p> : null}
      {action}
    </div>
  );
}
