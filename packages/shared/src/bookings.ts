import { z } from 'zod';
import { DISCOUNT_TYPES, EXTRA_MODES } from './pricing';
import type { CancellationCharge, CancellationTerms, PriceBreakdown, PriceExtraInput, PricingPlan, TaxRule } from './pricing';
import type { DateString, RateSource } from './rates';
import type { StayRecord, StayState } from './front-desk';
import type { MealPlan, UnitStatus } from './units';

export const BOOKING_STATUSES = ['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses that hold the unit on the calendar. */
export const ACTIVE_BOOKING_STATUSES: readonly BookingStatus[] = ['confirmed', 'checked_in', 'checked_out'];

export const BOOKING_SOURCES = ['direct', 'website', 'phone', 'walk_in', 'booking_com', 'makemytrip', 'airbnb', 'expedia', 'agent', 'other'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** `online` and `city_ledger` are recorded by hand until payment links and company accounts exist. */
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'online', 'city_ledger'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Saved views of the booking list. */
export const BOOKING_VIEWS = ['arrivals_today', 'in_house', 'departures_today', 'unpaid', 'cancelled'] as const;
export type BookingView = (typeof BOOKING_VIEWS)[number];

export const MAX_UNITS_PER_BOOKING = 20;

const id24 = z.string().regex(/^[0-9a-f]{24}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const fils = z.number().int().min(0).max(1_000_000_000);

export const bookingUnitSchema = z
  .object({
  unitId: id24,
  /** This unit's own arrival and departure, when it differs from the booking's (group bookings). */
  arrival: isoDate.optional(),
  departure: isoDate.optional(),
  /** Null: price from the unit type's base rate when it has no rate plan. */
  ratePlanId: id24.nullable(),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  /** A rate agreed for this stay, per night. Null: use the plan and the rate calendar. */
  customRate: fils.nullable().default(null),
  })
  .strict()
  .refine((u) => !u.arrival || !u.departure || u.arrival < u.departure, { message: 'The departure must be after the arrival', path: ['departure'] });

export const bookingExtraSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    quantity: z.number().int().min(1).max(99),
    unitPrice: fils,
    mode: z.enum(EXTRA_MODES),
  })
  .strict();

export const bookingDiscountSchema = z
  .object({
    type: z.enum(DISCOUNT_TYPES),
    /** Basis points for `percent` (1000 = 10%), fils for `fixed`. */
    value: z.number().int().min(0).max(1_000_000_000),
    reason: z.string().trim().max(200).default(''),
  })
  .strict()
  .refine((v) => v.type !== 'percent' || v.value <= 10_000, { message: 'A discount cannot be above 100%', path: ['value'] });

const stay = {
  arrival: isoDate,
  departure: isoDate,
  units: z.array(bookingUnitSchema).min(1).max(MAX_UNITS_PER_BOOKING),
  extras: z.array(bookingExtraSchema).max(30).default([]),
  discount: bookingDiscountSchema.nullable().default(null),
};

const dateOrder = (v: { arrival?: string; departure?: string }): boolean => !v.arrival || !v.departure || v.arrival < v.departure;
const dateOrderIssue = { message: 'The departure must be after the arrival', path: ['departure'] };

/** A price quote needs only the stay. */
export const quoteBookingSchema = z.object({ ...stay, excludeBookingId: id24.optional() }).strict().refine(dateOrder, dateOrderIssue);

export const createBookingSchema = z
  .object({
    ...stay,
    guestId: id24,
    source: z.enum(BOOKING_SOURCES).default('direct'),
    /** Deposit to collect, and whether it was already received. */
    deposit: z
      .object({
        amount: fils,
        received: z.object({ method: z.enum(PAYMENT_METHODS), reference: z.string().trim().max(80).default('') }).strict().nullable().default(null),
      })
      .strict()
      .default({ amount: 0, received: null }),
    notes: z.string().trim().max(2000).default(''),
    specialRequests: z.string().trim().max(2000).default(''),
    groupName: z.string().trim().max(80).default(''),
    /** Must be true to book a guest who is on the blacklist. */
    acknowledgeBlacklist: z.boolean().default(false),
  })
  .strict()
  .refine(dateOrder, dateOrderIssue);

export const modifyBookingSchema = z
  .object({
    arrival: isoDate.optional(),
    departure: isoDate.optional(),
    units: stay.units.optional(),
    extras: stay.extras.optional(),
    discount: bookingDiscountSchema.nullable().optional(),
    source: z.enum(BOOKING_SOURCES).optional(),
    notes: z.string().trim().max(2000).optional(),
    specialRequests: z.string().trim().max(2000).optional(),
    groupName: z.string().trim().max(80).optional(),
    /** Use the cancellation terms of the current rate plans instead of the ones the booking was made with. */
    applyCurrentPolicy: z.boolean().optional(),
    /** The new grand total the guest or staff accepted. Required when a change alters the price or the policy. */
    confirmTotal: z.number().int().min(0).optional(),
  })
  .strict()
  .refine(dateOrder, dateOrderIssue);

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  /** Charge nothing even if the policy says otherwise (needs the cancel permission, logged). */
  waivePenalty: z.boolean().default(false),
  /** What happens to money already received beyond the penalty. */
  settlement: z.enum(['refund', 'credit']).default('refund'),
}).strict();

export const noShowSchema = z.object({
  reason: z.string().trim().max(300).default(''),
  waivePenalty: z.boolean().default(false),
}).strict();

/** Gives up an unpaid cancellation or no-show fee (needs the refund permission). */
export const writeOffSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

export const duplicateBookingSchema = z
  .object({
    arrival: isoDate,
    departure: isoDate,
    /** Move a line to another free unit of the same type when its own unit is taken. */
    autoAssign: z.boolean().default(true),
  })
  .strict()
  .refine(dateOrder, dateOrderIssue);

export type CreateBookingInput = z.input<typeof createBookingSchema>;
export type QuoteBookingInput = z.input<typeof quoteBookingSchema>;
export type ModifyBookingInput = z.input<typeof modifyBookingSchema>;
export type CancelBookingInput = z.input<typeof cancelBookingSchema>;
export type BookingUnitInput = z.input<typeof bookingUnitSchema>;
export type BookingDiscount = z.output<typeof bookingDiscountSchema>;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** The rate plan as it was when the booking was made: what the booking keeps working from if the plan changes or is disabled. */
export interface PlanSnapshot {
  name: string;
  mealPlan: MealPlan;
  minStay: number;
  maxStay: number | null;
  cancellation: CancellationTerms;
  pricing: PricingPlan;
}

export interface BookingUnitRecord {
  lineId: string;
  /** This unit's own stay. */
  arrival: DateString;
  departure: DateString;
  planSnapshot: PlanSnapshot | null;
  unitId: string;
  unitName: string;
  unitTypeId: string;
  unitTypeName: string;
  ratePlanId: string | null;
  ratePlanName: string;
  adults: number;
  children: number;
  customRate: number | null;
  stayState: StayState;
  /** Null until check-in. */
  stay: StayRecord | null;
}

export interface BookingPaymentRecord {
  id: string;
  kind: 'deposit' | 'payment' | 'refund';
  amount: number;
  method: PaymentMethod;
  reference: string;
  at: string;
}

export interface BookingGuestSummary {
  id: string;
  name: string;
  phone: string;
  email: string;
  nationality: string;
  vip: boolean;
  blacklisted: boolean;
}

export interface BookingCancellationRecord {
  at: string;
  reason: string;
  /** `no_show` or `cancelled`. */
  kind: 'cancelled' | 'no_show';
  penalty: number;
  waived: boolean;
  /** Money received beyond the penalty, to give back or keep as credit. */
  refundDue: number;
  settlement: 'refund' | 'credit';
}

export interface BookingRecord {
  id: string;
  propertyId: string;
  confirmationNo: string;
  status: BookingStatus;
  source: BookingSource;
  guest: BookingGuestSummary;
  arrival: DateString;
  departure: DateString;
  nights: number;
  units: BookingUnitRecord[];
  extras: PriceExtraInput[];
  discount: BookingDiscount | null;
  /** The price as agreed when the booking was made or last changed. */
  pricing: PriceBreakdown;
  total: number;
  paid: number;
  balance: number;
  deposit: { amount: number };
  payments: BookingPaymentRecord[];
  notes: string;
  specialRequests: string;
  groupName: string;
  cancellation: BookingCancellationRecord | null;
  /** A cancellation or no-show fee that was given up, with who and why. */
  writeOff: { amount: number; reason: string; at: string; by: string } | null;
  /** Taken off by credit notes. The balance is total (or the cancellation fee) − credited − paid. */
  credited: number;
  /** The tax invoice in force. While there is one, dates, extras and discount are locked. */
  invoice: { id: string; number: string } | null;
  /** The guest checked out with money owed: how much, and who allowed it and why. */
  openBalance: { amount: number; reason: string; at: string; by: string } | null;
  /** Cancellation terms of the booking's rate plan (the strictest if the units differ), as agreed when it was made. */
  terms: CancellationTerms;
  /** The tax rules the price was worked out with. */
  taxRules: TaxRule[];
  createdAt: string;
  updatedAt: string;
}

export interface BookingListItem {
  id: string;
  confirmationNo: string;
  status: BookingStatus;
  source: BookingSource;
  guestId: string;
  guestName: string;
  guestPhone: string;
  arrival: DateString;
  departure: DateString;
  nights: number;
  unitNames: string[];
  unitTypeNames: string[];
  adults: number;
  children: number;
  total: number;
  paid: number;
  balance: number;
  groupName: string;
  createdAt: string;
}

export interface AvailabilityUnit {
  id: string;
  name: string;
  maxAdults: number;
  maxChildren: number;
  floor: string;
  status: UnitStatus;
}

export interface AvailabilityPlan {
  /** Null: the unit type has no rate plan, so its base rate applies. */
  ratePlanId: string | null;
  name: string;
  mealPlan: MealPlan;
  nightly: { date: DateString; rate: number; source: RateSource | 'type' | 'custom' }[];
  roomTotal: number;
  extraGuestTotal: number;
  total: number;
  /** False when the stay is shorter than the minimum or longer than the maximum. */
  stayOk: boolean;
  minStay: number;
  maxStay: number | null;
  cancellation: CancellationTerms;
}

export interface AvailabilityType {
  unitTypeId: string;
  name: string;
  category: string;
  occupancy: number;
  totalUnits: number;
  freeUnits: AvailabilityUnit[];
  plans: AvailabilityPlan[];
}

export interface AvailabilityResult {
  arrival: DateString;
  departure: DateString;
  nights: number;
  types: AvailabilityType[];
}

export interface ModifyPreview {
  before: PriceBreakdown;
  after: PriceBreakdown;
  /** Positive: the guest owes more. */
  difference: number;
  /** New balance after the change. */
  balanceAfter: number;
  /** Nights that were priced again; the others keep the price the booking was made with. */
  changedNights: number;
  /** The policy the booking has, the policy of its plans today, and the one that applies after this change. */
  termsBefore: CancellationTerms;
  termsCurrent: CancellationTerms;
  termsAfter: CancellationTerms;
  /** True when the total or the policy changes: saving needs `confirmTotal`. */
  requiresConfirmation: boolean;
  /** Units that are not free for the new dates (the change cannot be saved while there are any). */
  conflicts: { unitId: string; unitName: string; reason: 'booked' | 'blocked' }[];
}

export interface BookingViewCounts {
  today: DateString;
  counts: Record<BookingView, number>;
}

export interface CancellationPreview extends CancellationCharge {
  terms: CancellationTerms;
  paid: number;
  /** Money to give back (or keep as credit) once the penalty is taken. */
  refundDue: number;
  /** Owed on top of what was paid, when the penalty is more than the payments. */
  stillOwed: number;
}

export interface ActivityRecord {
  id: string;
  action: string;
  at: string;
  actor: string;
  changes: { field: string; from: unknown; to: unknown }[];
}

/** Bookings that stop a unit from being deleted or deactivated (error `details`). */
export interface AffectedBooking {
  id: string;
  confirmationNo: string;
  guestName: string;
  status: BookingStatus;
  arrival: DateString;
  departure: DateString;
  unitName: string;
}

// ---------------------------------------------------------------------------
// Reservations calendar (tape chart)
// ---------------------------------------------------------------------------

export const MAX_CALENDAR_DAYS = 62;

export interface CalendarUnit {
  id: string;
  name: string;
  floor: string;
  active: boolean;
}

export interface CalendarType {
  id: string;
  name: string;
  category: string;
  units: CalendarUnit[];
}

/** One unit's stay inside a booking: a booking with three units is three bars. A guest who moved room has one bar per room. */
export interface CalendarBar {
  bookingId: string;
  lineId: string;
  /** The nights in a room the guest has moved out of: they cannot be changed. */
  past: boolean;
  confirmationNo: string;
  status: BookingStatus;
  source: BookingSource;
  guestName: string;
  unitId: string;
  /** The unit's own stay (the booking's dates for a single unit). */
  arrival: DateString;
  departure: DateString;
  nights: number;
  groupName: string;
  /** Units in the whole booking. */
  unitCount: number;
  adults: number;
  children: number;
  total: number;
  balance: number;
}

export interface CalendarBlock {
  id: string;
  unitId: string;
  /** First and last blocked night (both included). */
  from: DateString;
  to: DateString;
  reason: string;
}

export interface CalendarData {
  from: DateString;
  days: number;
  today: DateString;
  /** The property's weekend nights (0 = Sunday). */
  weekendDays: number[];
  types: CalendarType[];
  bars: CalendarBar[];
  blocks: CalendarBlock[];
}
