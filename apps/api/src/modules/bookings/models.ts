import mongoose, { Schema } from 'mongoose';
import { BOOKING_SOURCES, BOOKING_STATUSES, CANCELLATION_POLICIES, EXTRA_MODES, PAYMENT_METHODS, TAX_CATEGORIES, TAX_KINDS } from '@resort/shared';
import type { BookingSource, BookingStatus, CancellationTerms, ExtraMode, PaymentMethod, PlanSnapshot, PriceBreakdown, TaxConfigFields, TaxRule } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

export interface TaxConfigDoc extends TaxConfigFields {
  orgId?: Id;
  propertyId?: Id;
  /** Stable key of a default (vat, tourism_fee, …); null for taxes added by hand. */
  code: string | null;
}

/** The property's tax rules. The pricing engine reads the enabled ones in `order`. */
const taxConfigSchema = new Schema<TaxConfigDoc>({
  code: { type: String, default: null },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  kind: { type: String, enum: TAX_KINDS, required: true },
  value: { type: Number, required: true, min: 0 },
  inclusive: { type: Boolean, default: false },
  compound: { type: Boolean, default: false },
  order: { type: Number, default: 0 },
  appliesTo: { type: [String], enum: TAX_CATEGORIES, default: ['accommodation', 'extras'] },
  enabled: { type: Boolean, default: true },
});
taxConfigSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
taxConfigSchema.index({ orgId: 1, propertyId: 1, order: 1 });
export const TaxConfig = mongoose.model<TaxConfigDoc>('TaxConfig', taxConfigSchema);

/** What happened at the front desk for one unit of a booking. It lives on the line, so it changes in one write with the booking's status. */
export interface StayDoc {
  /** Null for guests who were in house before the front desk recorded times. */
  checkedInAt: Date | null;
  checkedInBy: string;
  checkedOutAt: Date | null;
  checkedOutBy: string;
  /** The business day of the check-in. Absent on stays from before the night audit. */
  checkedInOn?: string | null;
  /** The day (at the property) the guest left; the nights after it are given back. */
  leftOn: string | null;
  keyNumber: string;
  guestIds: Id[];
  /** Room moves, oldest first. The nights before `date` belong to `fromUnitId`; the line's `unitId` is the current room. */
  moves: { fromUnitId: Id; toUnitId: Id; date: string; at: Date; by: string; reason: string }[];
}

export interface BookingLineDoc {
  _id: Id;
  unitId: Id;
  unitTypeId: Id;
  ratePlanId: Id | null;
  adults: number;
  children: number;
  customRate: number | null;
  /** This unit's own stay (a group's units may arrive and leave on different days). Absent on older bookings: the booking's dates apply. */
  arrival?: string;
  departure?: string;
  /** The rate plan as it was when the unit was booked. Absent on older bookings. */
  planSnapshot?: PlanSnapshot | null;
  /** Absent until check-in. */
  stay?: StayDoc | null;
}

export interface BookingPaymentDoc {
  _id: Id;
  kind: 'deposit' | 'payment' | 'refund';
  amount: number;
  method: PaymentMethod;
  reference: string;
  at: Date;
  /** Refunds: why the money went back. */
  reason?: string;
  /** Who took it or paid it out. Absent on older payments. */
  by?: string;
  userId?: Id | null;
}

export interface BillToDoc {
  name: string;
  trn: string;
  address: string;
}

export interface BookingDoc {
  orgId?: Id;
  propertyId?: Id;
  confirmationNo: string;
  year: number;
  sequence: number;
  status: BookingStatus;
  source: BookingSource;
  guestId: Id;
  arrival: string;
  departure: string;
  nights: number;
  units: BookingLineDoc[];
  extras: { name: string; quantity: number; unitPrice: number; mode: ExtraMode }[];
  discount: { type: 'percent' | 'fixed'; value: number; reason: string } | null;
  /** The agreed price, as the engine calculated it. */
  pricing: PriceBreakdown;
  total: number;
  paid: number;
  balance: number;
  depositAmount: number;
  payments: BookingPaymentDoc[];
  notes: string;
  specialRequests?: string;
  groupName: string;
  adults: number;
  children: number;
  /** The cancellation terms agreed when the booking was made (kept through changes unless staff apply the current ones). */
  terms: CancellationTerms;
  /** The tax rules the price was worked out with. Absent on older bookings. */
  taxRules?: TaxRule[];
  /** `on`: the business day it counts for. Absent on older rows, as in `cancellation`. */
  writeOff?: { amount: number; reason: string; at: Date; on?: string; by: string } | null;
  openBalance?: { amount: number; reason: string; at: Date; by: string } | null;
  /** Taken off by credit notes. Absent on older bookings. */
  credited?: number;
  /** The tax invoice in force; null again once a credit note cancels it. */
  invoiceId?: Id | null;
  /** Who the invoice is made out to, when it is not the guest. */
  billTo?: BillToDoc | null;
  cancellation: {
    at: Date;
    on?: string;
    reason: string;
    kind: 'cancelled' | 'no_show';
    penalty: number;
    waived: boolean;
    refundDue: number;
    settlement: 'refund' | 'credit';
  } | null;
  createdAt: Date;
  updatedAt: Date;
}

const lineSchema = new Schema(
  {
    unitId: { type: Schema.Types.ObjectId, required: true },
    unitTypeId: { type: Schema.Types.ObjectId, required: true },
    ratePlanId: { type: Schema.Types.ObjectId, default: null },
    adults: { type: Number, required: true, min: 1 },
    children: { type: Number, default: 0, min: 0 },
    customRate: { type: Number, default: null },
    arrival: { type: String },
    departure: { type: String },
    planSnapshot: { type: Schema.Types.Mixed, default: null },
    stay: { type: Schema.Types.Mixed, default: null },
  },
);

/** Payments live on the booking or folio they belong to, so money and balance change in one write. */
export const paymentSchema = new Schema({
  kind: { type: String, enum: ['deposit', 'payment', 'refund'], required: true },
  amount: { type: Number, required: true },
  method: { type: String, enum: PAYMENT_METHODS, required: true },
  reference: { type: String, default: '' },
  reason: { type: String, default: '' },
  by: { type: String, default: '' },
  userId: { type: Schema.Types.ObjectId, default: null },
  at: { type: Date, default: () => new Date() },
});

const bookingSchema = new Schema<BookingDoc>(
  {
    confirmationNo: { type: String, required: true },
    year: { type: Number, required: true },
    sequence: { type: Number, required: true },
    status: { type: String, enum: BOOKING_STATUSES, default: 'confirmed' },
    source: { type: String, enum: BOOKING_SOURCES, default: 'direct' },
    guestId: { type: Schema.Types.ObjectId, required: true, index: true },
    arrival: { type: String, required: true },
    departure: { type: String, required: true },
    nights: { type: Number, required: true, min: 1 },
    units: { type: [lineSchema], default: [] },
    extras: {
      type: [new Schema({ name: String, quantity: Number, unitPrice: Number, mode: { type: String, enum: EXTRA_MODES } }, { _id: false })],
      default: [],
    },
    discount: { type: new Schema({ type: String, value: Number, reason: { type: String, default: '' } }, { _id: false }), default: null },
    pricing: { type: Schema.Types.Mixed, required: true },
    total: { type: Number, required: true, min: 0 },
    paid: { type: Number, default: 0, min: 0 },
    balance: { type: Number, required: true },
    depositAmount: { type: Number, default: 0, min: 0 },
    payments: {
      type: [paymentSchema],
      default: [],
    },
    notes: { type: String, default: '' },
    specialRequests: { type: String, default: '' },
    groupName: { type: String, default: '' },
    adults: { type: Number, default: 1 },
    children: { type: Number, default: 0 },
    terms: {
      policy: { type: String, enum: CANCELLATION_POLICIES, default: 'flexible' },
      freeUntilDays: { type: Number, default: 2 },
      penaltyNights: { type: Number, default: 1 },
    },
    taxRules: { type: [Schema.Types.Mixed], default: undefined },
    writeOff: { type: Schema.Types.Mixed, default: null },
    openBalance: { type: Schema.Types.Mixed, default: null },
    credited: { type: Number, default: 0, min: 0 },
    invoiceId: { type: Schema.Types.ObjectId, default: null },
    billTo: { type: new Schema({ name: String, trn: String, address: String }, { _id: false }), default: null },
    cancellation: { type: Schema.Types.Mixed, default: null },
  },
  { minimize: false },
);
bookingSchema.plugin(tenancyPlugin, { property: 'required' });
bookingSchema.index({ orgId: 1, propertyId: 1, confirmationNo: 1 }, { unique: true });
bookingSchema.index({ orgId: 1, propertyId: 1, arrival: 1 });
bookingSchema.index({ orgId: 1, propertyId: 1, departure: 1 });
bookingSchema.index({ orgId: 1, propertyId: 1, status: 1 });
bookingSchema.index({ propertyId: 1, 'payments.at': -1 });
export const Booking = mongoose.model<BookingDoc>('Booking', bookingSchema);

export interface UnitNightDoc {
  orgId?: Id;
  propertyId?: Id;
  unitId: Id;
  /** The night starting on this day. */
  date: string;
  bookingId: Id;
  /** Groups the rows one request inserted, so a failed attempt can take back exactly its own rows. */
  lockId: Id;
}

/**
 * One row per booked unit and night. The unique index is what makes double booking impossible: two requests that
 * want the same unit on the same night cannot both insert, whatever order they run in. Cancelled and no-show bookings
 * give their rows back.
 */
const unitNightSchema = new Schema<UnitNightDoc>({
  unitId: { type: Schema.Types.ObjectId, required: true },
  date: { type: String, required: true },
  bookingId: { type: Schema.Types.ObjectId, required: true, index: true },
  lockId: { type: Schema.Types.ObjectId, required: true, index: true },
});
unitNightSchema.plugin(tenancyPlugin, { property: 'required' });
unitNightSchema.index({ propertyId: 1, unitId: 1, date: 1 }, { unique: true });
export const UnitNight = mongoose.model<UnitNightDoc>('UnitNight', unitNightSchema);

export interface CounterDoc {
  orgId?: Id;
  propertyId?: Id;
  key: string;
  seq: number;
}

/** Sequence counters per property, for confirmation numbers. Incremented atomically. */
const counterSchema = new Schema<CounterDoc>({ key: { type: String, required: true }, seq: { type: Number, default: 0 } });
counterSchema.plugin(tenancyPlugin, { property: 'required' });
counterSchema.index({ orgId: 1, propertyId: 1, key: 1 }, { unique: true });
export const Counter = mongoose.model<CounterDoc>('Counter', counterSchema);
