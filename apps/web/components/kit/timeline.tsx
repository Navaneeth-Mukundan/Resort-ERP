import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export interface TimelineEntry {
  id: string;
  title: ReactNode;
  detail?: ReactNode;
  /** Pre-formatted timestamp (Asia/Dubai). */
  at: string;
  actor?: string;
}

/** Activity / audit feed. */
export function Timeline({ entries, className }: { entries: TimelineEntry[]; className?: string }) {
  const t = useTranslations('kit.timeline');
  return (
    <ol className={cn('relative space-y-5', className)}>
      {entries.map((e, i) => (
        <li key={e.id} className="relative ps-7">
          {i < entries.length - 1 ? (
            <span aria-hidden className="absolute start-1.75 top-4 h-full w-px bg-default" />
          ) : null}
          <span
            aria-hidden
            className="absolute start-0 top-1 size-4 rounded-full border-2 border-accent bg-surface"
          />
          <p className="text-small text-ink">{e.title}</p>
          {e.detail ? <p className="text-small text-muted">{e.detail}</p> : null}
          <p className="mt-0.5 text-caption text-faint">
            {e.actor ? t('byline', { actor: e.actor, at: e.at }) : e.at}
          </p>
        </li>
      ))}
    </ol>
  );
}
