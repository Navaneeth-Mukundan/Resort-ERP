import { useTranslations } from 'next-intl';
import type { BookingSource, BookingStatus } from '@resort/shared';
import { StatusBadge } from '@/components/kit/status-badge';
import type { BookingStatus as KitStatus } from '@/components/kit/status-badge';
import { sourceMeta } from '@/lib/theme/sources';
import type { BookingSource as ThemeSource } from '@/lib/theme/sources';
import { cn } from '@/lib/utils';

const KIT_STATUS: Record<BookingStatus, KitStatus> = {
  confirmed: 'confirmed',
  checked_in: 'checked-in',
  checked_out: 'checked-out',
  cancelled: 'cancelled',
  no_show: 'no-show',
};

export function BookingStatusBadge({ status, className }: { status: BookingStatus; className?: string }) {
  return <StatusBadge status={KIT_STATUS[status]} className={className} />;
}

/** The API knows more sources than the theme has colors for: the rest share the neutral one. */
export const THEME_SOURCE: Record<BookingSource, ThemeSource> = {
  direct: 'direct',
  website: 'website',
  phone: 'phone',
  walk_in: 'walk-in',
  booking_com: 'booking-com',
  makemytrip: 'makemytrip',
  airbnb: 'other',
  expedia: 'other',
  agent: 'other',
  other: 'other',
};

export function BookingSourceLabel({ source, className }: { source: BookingSource; className?: string }) {
  const t = useTranslations('bookings.sources');
  return (
    <span className={cn('inline-flex items-center gap-2 text-small text-muted', className)}>
      <span className={cn('size-2 rounded-full', sourceMeta[THEME_SOURCE[source]].dotClass)} aria-hidden />
      {t(source)}
    </span>
  );
}
