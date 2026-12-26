import { z } from 'zod';
import type { Fils } from './money';
import type { DateString } from './rates';
import type { UnitStatus } from './units';

// ---------------------------------------------------------------------------
// Early check-in and late check-out fees
// ---------------------------------------------------------------------------

export const STAY_FEE_MODES = ['fixed', 'percent_of_night'] as const;

/** A suggested fee, set per property. Staff can change the amount for each booking. Zero means no fee. */
export const stayFeeSchema = z
  .object({
    mode: z.enum(STAY_FEE_MODES),
    /** Fils for `fixed`, basis points of one night for `percent_of_night` (5000 = 50%). */
    value: z.number().int().min(0).max(100_000_000),
  })
  .strict()
  .refine((v) => v.mode !== 'percent_of_night' || v.value <= 10_000, { message: 'A fee cannot be more than one night', path: ['value'] });
export type StayFee = z.infer<typeof stayFeeSchema>;

export const NO_STAY_FEE: StayFee = { mode: 'fixed', value: 0 };

/** The fee in fils, before tax, for a stay whose night costs `night`. */
export const stayFeeAmount = (fee: StayFee, night: Fils): Fils => (fee.mode === 'fixed' ? fee.value : Math.round((night * fee.value) / 10_000));

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

const id24 = z.string().regex(/^[0-9a-f]{24}$/);

export const checkInSchema = z
  .object({
    /** Another free unit of the same type than the one booked. */
    unitId: id24.optional(),
    keyNumber: z.string().trim().max(40).default(''),
    /** Guests staying with the main guest in this unit. */
    guestIds: z.array(id24).max(39).default([]),
    /** Must be true when one of `guestIds` is on the blacklist. */
    acknowledgeBlacklist: z.boolean().default(false),
  })
  .strict();

export const moveRoomSchema = z.object({ unitId: id24, reason: z.string().trim().max(300).default('') }).strict();

export const checkOutSchema = z
  .object({
    /** The guest leaves before the departure day and still pays the agreed price. */
    keepPrice: z.boolean().default(false),
    /** Why the guest may leave with money still owed. */
    balanceReason: z.string().trim().max(300).default(''),
  })
  .strict();

export type CheckInInput = z.input<typeof checkInSchema>;
export type MoveRoomInput = z.input<typeof moveRoomSchema>;
export type CheckOutInput = z.input<typeof checkOutSchema>;

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** Where a unit of a booking is in its stay. */
export type StayState = 'expected' | 'in_house' | 'checked_out';

export interface StayRecord {
  /** Null for stays that began before the front desk recorded times. */
  checkedInAt: string | null;
  checkedInBy: string;
  checkedOutAt: string | null;
  checkedOutBy: string;
  /** Business days, which the night audit rolls: a mistake can only be taken back on the same one. */
  checkedInOn: DateString | null;
  leftOn: DateString | null;
  keyNumber: string;
  /** Guests staying with the main guest. */
  guests: { id: string; name: string; nationality: string }[];
  /** Room moves, oldest first. */
  moves: { fromUnitName: string; toUnitName: string; date: DateString; at: string; by: string; reason: string }[];
}

/** One unit of a booking on the front desk page. */
export interface FrontDeskRow {
  bookingId: string;
  lineId: string;
  confirmationNo: string;
  guestId: string;
  guestName: string;
  guestPhone: string;
  vip: boolean;
  blacklisted: boolean;
  unitId: string;
  unitName: string;
  unitTypeName: string;
  unitStatus: UnitStatus;
  arrival: DateString;
  departure: DateString;
  nights: number;
  adults: number;
  children: number;
  keyNumber: string;
  /** Of the whole booking. */
  balance: Fils;
  unitCount: number;
  groupName: string;
  /** Arrivals: expected on an earlier day. Departures: should have left on an earlier day. */
  overdue: boolean;
}

export interface FrontDeskData {
  today: DateString;
  arrivals: FrontDeskRow[];
  inHouse: FrontDeskRow[];
  departures: FrontDeskRow[];
}
