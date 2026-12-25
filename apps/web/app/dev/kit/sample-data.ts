import type { BookingStatus } from '@/components/kit';
import { sourceMeta } from '@/lib/theme/sources';
import type { BookingSource } from '@/lib/theme/sources';

export interface SampleBooking {
  id: string;
  ref: string;
  guest: string;
  unit: string;
  arrival: string;
  nights: number;
  source: BookingSource;
  status: BookingStatus;
  /** Integer fils. */
  total: number;
}

export const sampleBookings: SampleBooking[] = [
  { id: '1', ref: 'ABC-2026-00042', guest: 'Layla Al Mansoori', unit: 'Pool Villa 7', arrival: '2026-12-26', nights: 4, source: 'direct', status: 'confirmed', total: 1840000 },
  { id: '2', ref: 'ABC-2026-00043', guest: 'James Whitfield', unit: 'Deluxe 101', arrival: '2026-12-26', nights: 2, source: 'booking-com', status: 'tentative', total: 128000 },
  { id: '3', ref: 'ABC-2026-00044', guest: 'Priya Nair', unit: 'Suite 204', arrival: '2026-12-24', nights: 5, source: 'makemytrip', status: 'checked-in', total: 465000 },
  { id: '4', ref: 'ABC-2026-00045', guest: 'Omar Haddad', unit: 'Deluxe 102', arrival: '2026-12-20', nights: 3, source: 'walk-in', status: 'checked-out', total: 96000 },
  { id: '5', ref: 'ABC-2026-00046', guest: 'Sofia Marchetti', unit: 'Pool Villa 3', arrival: '2026-12-28', nights: 7, source: 'website', status: 'confirmed', total: 3150000 },
  { id: '6', ref: 'ABC-2026-00047', guest: 'Hamad Al Ketbi', unit: 'Suite 201', arrival: '2026-12-22', nights: 2, source: 'phone', status: 'no-show', total: 74000 },
  { id: '7', ref: 'ABC-2026-00048', guest: 'Anna Petrova', unit: 'Deluxe 103', arrival: '2026-12-30', nights: 3, source: 'other', status: 'cancelled', total: -42000 },
  { id: '8', ref: 'ABC-2026-00049', guest: 'Rahul Menon', unit: 'Suite 205', arrival: '2026-12-27', nights: 6, source: 'direct', status: 'confirmed', total: 702000 },
  { id: '9', ref: 'ABC-2026-00050', guest: 'Fatima Al Hosani', unit: 'Pool Villa 5', arrival: '2026-12-25', nights: 3, source: 'direct', status: 'checked-in', total: 1215000 },
  { id: '10', ref: 'ABC-2026-00051', guest: 'Chen Wei', unit: 'Deluxe 104', arrival: '2026-12-29', nights: 2, source: 'booking-com', status: 'confirmed', total: 112000 },
];

/** AED thousands per month. */
export const revenueBars = [
  { label: 'Jul', value: 412 },
  { label: 'Aug', value: 388 },
  { label: 'Sep', value: 455 },
  { label: 'Oct', value: 561 },
  { label: 'Nov', value: 648 },
  { label: 'Dec', value: 702 },
];

const mix: [BookingSource, number][] = [
  ['direct', 38],
  ['booking-com', 24],
  ['website', 17],
  ['makemytrip', 11],
  ['walk-in', 6],
  ['phone', 4],
];

/** Booking-source mix; names and colors come from the shared source map. */
export const sourceMix = mix.map(([source, value]) => ({
  name: sourceMeta[source].label,
  value,
  color: sourceMeta[source].color,
}));

export interface SamplePayment {
  id: string;
  title: string;
  subtitle: string;
  /** Integer fils; positive = incoming. */
  amount: number;
  kind: 'card' | 'cash' | 'transfer';
}

export const samplePayments: SamplePayment[] = [
  { id: 'p1', title: 'Layla Al Mansoori', subtitle: 'Deposit · Pool Villa 7 · 14:10', amount: 500000, kind: 'card' },
  { id: 'p2', title: 'Gulf Foods Trading', subtitle: 'Vendor payment · Kitchen supplies', amount: -184500, kind: 'transfer' },
  { id: 'p3', title: 'James Whitfield', subtitle: 'Check-out settlement · Deluxe 101', amount: 128000, kind: 'card' },
  { id: 'p4', title: 'Priya Nair', subtitle: 'Extra charges · Suite 204', amount: 36500, kind: 'cash' },
  { id: 'p5', title: 'Refund · Anna Petrova', subtitle: 'Cancellation · Deluxe 103', amount: -42000, kind: 'card' },
];

export const occupancyByType = [
  { id: 'o1', name: 'Pool villas', detail: '5 of 6 units', value: 94, tone: 'accent' },
  { id: 'o2', name: 'Deluxe rooms', detail: '10 of 12 units', value: 86, tone: 'lavender' },
  { id: 'o3', name: 'Suites', detail: '4 of 6 units', value: 72, tone: 'coral' },
  { id: 'o4', name: 'Apartments', detail: '2 of 4 units', value: 58, tone: 'mint' },
] as const;

export const unitsNow = [
  { status: 'occupied', label: 'Occupied', count: 23 },
  { status: 'vacant-clean', label: 'Vacant clean', count: 3 },
  { status: 'vacant-dirty', label: 'Vacant dirty', count: 1 },
  { status: 'out-of-order', label: 'Out of order', count: 1 },
] as const;
