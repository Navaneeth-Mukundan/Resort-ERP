import type { ReactNode } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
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
  title,
  description,
  action,
  className,
}: ErrorStateProps) {
  const t = useTranslations('kit.errorState');
  const Icon = variant === 'forbidden' ? Lock : AlertTriangle;
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 px-6 py-12 text-center', className)}>
      <span className="flex size-12 items-center justify-center rounded-full bg-surface-2 text-danger">
        <Icon className="size-6" aria-hidden />
      </span>
      <p className="text-h2 text-ink">{title ?? t(variant === 'forbidden' ? 'forbidden' : 'title')}</p>
      {description ? <p className="max-w-md text-small text-muted">{description}</p> : null}
      {action}
    </div>
  );
}
