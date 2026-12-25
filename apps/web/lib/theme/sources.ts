/**
 * The ONE map of booking sources → label and color (DESIGN.md section 2):
 * Direct yellow, Walk-in coral, Website lavender, Phone sky, Booking.com info blue,
 * MakeMyTrip mint, Other neutral. Badges, dots, legends and charts all read from here.
 */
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

export interface SourceMeta {
  label: string;
  /** Tailwind background class for dots (full class names so Tailwind can see them). */
  dotClass: string;
  /** CSS variable for charts and inline fills. */
  color: string;
}

export const sourceMeta: Record<BookingSource, SourceMeta> = {
  direct: { label: 'Direct', dotClass: 'bg-source-direct', color: 'var(--source-direct)' },
  'walk-in': { label: 'Walk-in', dotClass: 'bg-source-walk-in', color: 'var(--source-walk-in)' },
  website: { label: 'Website', dotClass: 'bg-source-website', color: 'var(--source-website)' },
  phone: { label: 'Phone', dotClass: 'bg-source-phone', color: 'var(--source-phone)' },
  'booking-com': { label: 'Booking.com', dotClass: 'bg-source-booking-com', color: 'var(--source-booking-com)' },
  makemytrip: { label: 'MakeMyTrip', dotClass: 'bg-source-makemytrip', color: 'var(--source-makemytrip)' },
  other: { label: 'Other', dotClass: 'bg-source-other', color: 'var(--source-other)' },
};
