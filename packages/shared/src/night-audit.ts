import { z } from 'zod';
import type { FolioListItem } from './billing';
import type { BookingSource } from './bookings';
import type { FrontDeskRow } from './front-desk';
import type { Fils } from './money';
import { addDays } from './rates';
import type { DateString } from './rates';
import type { UnitStatus } from './units';

// ---------------------------------------------------------------------------
// Key figures (BUILD_SPEC section 13). Every screen and report uses these.
// ---------------------------------------------------------------------------

export interface KpiInput {
  /** Unit-nights held by a booking. */
  soldNights: number;
  /** Unit-nights that could be sold: units out of order are not counted. */
  availableNights: number;
  /** Nights after discount, without taxes and fees. */
  roomRevenue: Fils;
}

export interface Kpis {
  /** Occupied unit-nights ÷ available unit-nights, 0 to 1 (more when a unit out of order is occupied). */
  occupancyRate: number;
  /** Room revenue ÷ occupied unit-nights. */
  adr: Fils;
  /** Room revenue ÷ available unit-nights. */
  revpar: Fils;
}

export interface Revenue {
  /** Nights after discount, without taxes and fees. The only part that counts for ADR and RevPAR. */
  roomRevenue: Fils;
  /** Extras, folios without a booking, and cancellation and no-show fees, without tax. */
  otherRevenue: Fils;
  /** Credit notes that lowered a bill, without tax, on the day they were issued. */
  credits: Fils;
}

/** Total revenue without taxes. */
export const revenueOf = ({ roomRevenue, otherRevenue, credits }: Revenue): Fils => roomRevenue + otherRevenue - credits;

export const kpisOf = ({ soldNights, availableNights, roomRevenue }: KpiInput): Kpis => ({
  occupancyRate: availableNights > 0 ? soldNights / availableNights : 0,
  adr: soldNights > 0 ? Math.round(roomRevenue / soldNights) : 0,
  revpar: availableNights > 0 ? Math.round(roomRevenue / availableNights) : 0,
});

// ---------------------------------------------------------------------------
// Night audit
// ---------------------------------------------------------------------------

/** When the reminder goes out if a business day is still open: this time in the night after it. */
export const NIGHT_AUDIT_REMINDER_TIME = '02:00';

/** Whether the business day `date` should have been closed by now (`day` and `time` at the property). */
export const isDayOverdue = (date: DateString, day: DateString, time: string): boolean => {
  const next = addDays(date, 1);
  return day > next || (day === next && time >= NIGHT_AUDIT_REMINDER_TIME);
};

export const closeDaySchema = z
  .object({
    /** The business day being closed. Refused when it is no longer the open one, so a day is never closed twice. */
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Bookings that did not arrive and are marked as no-shows. */
    noShows: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(500).default([]),
  })
  .strict();
export type CloseDayInput = z.input<typeof closeDaySchema>;

export interface BusinessDay {
  /** The open business day. It follows the calendar until the first close. */
  date: DateString;
  /** The day before was closed by a night audit, so `date` waits for the next one. */
  started: boolean;
  calendarDay: DateString;
  /** The day should have been closed by now. */
  overdue: boolean;
}

/** A room night charged to a guest in house. */
export interface NightCharge {
  bookingId: string;
  lineId: string;
  confirmationNo: string;
  guestName: string;
  unitName: string;
  date: DateString;
  /** Before tax. */
  amount: Fils;
}

/** The figures of a closed day. Money is null for people without the financial reports. */
export interface DayTotals {
  soldNights: number;
  availableNights: number;
  inHouseUnits: number;
  inHouseGuests: number;
  arrivals: number;
  departures: number;
  noShows: number;
  /** Bookings expected by the end of the day that neither arrived nor were marked as no-shows. */
  notArrived: number;
  unbalanced: number;
  postedNights: number;
  money: (Revenue & {
    posted: Fils;
    /** Payments since the close before. */
    received: Fils;
    refunded: Fils;
    outstanding: Fils;
  }) | null;
}

export interface NightAuditRecord {
  id: string;
  date: DateString;
  closedAt: string;
  closedBy: string;
  totals: DayTotals;
}

/** A booking that should have arrived by now. */
export interface MissingArrival {
  bookingId: string;
  confirmationNo: string;
  guestName: string;
  unitNames: string[];
  arrival: DateString;
  departure: DateString;
  /** What the cancellation policy charges for a no-show. Null when part of the group is in house, so it cannot be one. */
  noShowFee: Fils | null;
}

export interface NightAuditPreview {
  day: BusinessDay;
  /** False while the business day is ahead of the calendar: tomorrow cannot be closed today. */
  canClose: boolean;
  lastClosed: { date: DateString; closedAt: string; closedBy: string } | null;
  arrivals: MissingArrival[];
  /** In house past their departure day. */
  overstays: FrontDeskRow[];
  /** Guests who left, or leave today, and folios without a booking whose balance is not zero. */
  unbalanced: FolioListItem[];
  charges: NightCharge[];
  totals: DayTotals;
}

// ---------------------------------------------------------------------------
// Property dashboard
// ---------------------------------------------------------------------------

export interface DashboardData {
  day: BusinessDay;
  hasBookings: boolean;
  occupancy: { occupied: number; available: number; rate: number };
  /** Units arriving and leaving today, and how many of them still have to. */
  arrivals: { total: number; pending: number };
  departures: { total: number; pending: number };
  inHouse: { units: number; guests: number };
  units: Record<UnitStatus, number>;
  /** Null without the financial reports. Revenue is before tax, and the month runs up to and including today. */
  money: {
    revenueToday: Fils;
    revenueMonth: Fils;
    /** The same days of last month. */
    revenueLastMonth: Fils;
    roomRevenueMonth: Fils;
    adr: Fils;
    revpar: Fils;
    /** Oldest first; the last one is the month so far. */
    byMonth: { month: string; revenue: Fils; expenses: Fils }[];
  } | null;
  /** Approved expenses without recoverable VAT, the month up to today. Null for people who may not see expenses. */
  expenses: { month: Fils; lastMonth: Fils; budget: Fils } | null;
  /** The total of the outstanding report. Null without access to payments. */
  outstanding: Fils | null;
  /** The last 30 days, oldest first. */
  occupancyTrend: { date: DateString; occupied: number; available: number; rate: number }[];
  /** Bookings that arrived in the last 30 days. */
  sources: { source: BookingSource; count: number }[];
  alerts: {
    /** Units leaving today or earlier whose booking has a balance. */
    unpaidDepartures: number;
    lateArrivals: number;
    overstays: number;
    /** Expenses waiting for the caller's approval. Zero for people who may not approve. */
    pendingApprovals: number;
    /** Staff documents that have expired, and that expire in the next 60 days. Zero for people who may not see them. */
    documents: { expired: number; soon: number };
    /** Days in the next 30 with a booking on a unit that is out of order. */
    overbooked: DateString[];
  };
}
