import { cn } from '@/lib/utils';

export const BOOKING_SOURCES = [
  'direct',
  'walk-in',
  'website',
  'phone',
  'booking-com',
  'makemytrip',
  'other',
] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

const config: Record<BookingSource, { label: string; dot: string }> = {
  direct: { label: 'Direct', dot: 'bg-source-direct' },
  'walk-in': { label: 'Walk-in', dot: 'bg-source-walk-in' },
  website: { label: 'Website', dot: 'bg-source-website' },
  phone: { label: 'Phone', dot: 'bg-source-phone' },
  'booking-com': { label: 'Booking.com', dot: 'bg-source-booking-com' },
  makemytrip: { label: 'MakeMyTrip', dot: 'bg-source-makemytrip' },
  other: { label: 'Other', dot: 'bg-source-other' },
};

/** Small colored dot plus label. */
export function SourceBadge({ source, className }: { source: BookingSource; className?: string }) {
  const { label, dot } = config[source];
  return (
    <span className={cn('inline-flex items-center gap-2 text-small text-muted', className)}>
      <span className={cn('size-2 rounded-full', dot)} aria-hidden />
      {label}
    </span>
  );
}
