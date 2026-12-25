import type { BookingSource, BookingStatus } from '@/components/kit';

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

export const revenueSeries = [
  { month: 'Jul', revenue: 412, expenses: 301 },
  { month: 'Aug', revenue: 388, expenses: 296 },
  { month: 'Sep', revenue: 455, expenses: 312 },
  { month: 'Oct', revenue: 561, expenses: 334 },
  { month: 'Nov', revenue: 648, expenses: 351 },
  { month: 'Dec', revenue: 702, expenses: 372 },
];

export const sourceMix = [
  { name: 'Direct', value: 38 },
  { name: 'Booking.com', value: 24 },
  { name: 'Website', value: 17 },
  { name: 'MakeMyTrip', value: 11 },
  { name: 'Walk-in', value: 6 },
  { name: 'Phone', value: 4 },
];
