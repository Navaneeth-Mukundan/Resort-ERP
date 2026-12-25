import { useTranslations } from 'next-intl';
import { BOOKING_SOURCES, sourceMeta } from '@/lib/theme/sources';
import type { BookingSource } from '@/lib/theme/sources';
import { cn } from '@/lib/utils';

export { BOOKING_SOURCES };
export type { BookingSource };

/** Small colored dot plus label. Colors come from the shared source map. */
export function SourceBadge({ source, className }: { source: BookingSource; className?: string }) {
  const t = useTranslations('kit.source');
  const { dotClass } = sourceMeta[source];
  return (
    <span className={cn('inline-flex items-center gap-2 text-small text-muted', className)}>
      <span className={cn('size-2 rounded-full', dotClass)} aria-hidden />
      {t(source)}
    </span>
  );
}
