import type { Types } from 'mongoose';
import { ACTIVE_BOOKING_STATUSES } from '@resort/shared';
import type { PriceBreakdown } from '@resort/shared';
import { Booking, UnitNight } from './models';

export interface PeriodMetrics {
  /** Nights sold (one per unit and night) between the two days, both included. */
  soldNights: number;
  /** Price of those nights after discount, before tax. */
  roomRevenue: number;
  /** Extras of the bookings that arrive in the period, after discount, before tax. */
  extrasRevenue: number;
}

/**
 * What the bookings of a property earned between two days (YYYY-MM-DD, both included). Revenue is the agreed nightly
 * price of each night that falls in the period, less the booking's discount, without tax; extras count on the arrival
 * day. Cancelled and no-show bookings are not revenue. It is what the booking says, not what was paid.
 */
export async function periodMetrics(propertyId: Types.ObjectId, from: string, to: string): Promise<PeriodMetrics> {
  const rows = await Booking.find({ propertyId, status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: to }, departure: { $gt: from } })
    .select('arrival pricing')
    .lean<{ arrival: string; pricing: PriceBreakdown }[]>();
  let soldNights = 0;
  let roomRevenue = 0;
  let extrasRevenue = 0;
  for (const row of rows) {
    const p = row.pricing;
    const keep = p.accommodationTotal > 0 && p.discount ? 1 - p.discount.amount / p.accommodationTotal : 1;
    let gross = 0;
    for (const u of p.units) {
      for (const n of u.nights) {
        if (n.date >= from && n.date <= to) {
          soldNights += 1;
          gross += n.total;
        }
      }
    }
    roomRevenue += Math.round(gross * keep);
    if (row.arrival >= from && row.arrival <= to) extrasRevenue += p.extrasTotal;
  }
  return { soldNights, roomRevenue, extrasRevenue };
}

export interface TodayCounts {
  occupiedUnits: number;
  arrivalsToday: number;
  departuresToday: number;
  inHouse: number;
  hasBookings: boolean;
  outstanding: number;
}

/** The day's front-desk numbers for one property. */
export async function todayCounts(propertyId: Types.ObjectId, today: string): Promise<TodayCounts> {
  const [occupiedUnits, arrivalsToday, departuresToday, inHouse, any, owed] = await Promise.all([
    UnitNight.countDocuments({ propertyId, date: today }),
    Booking.countDocuments({ propertyId, arrival: today, status: { $in: ACTIVE_BOOKING_STATUSES } }),
    Booking.countDocuments({ propertyId, departure: today, status: { $in: ['checked_in', 'checked_out'] } }),
    Booking.countDocuments({ propertyId, status: 'checked_in' }),
    Booking.exists({ propertyId }),
    Booking.aggregate<{ _id: null; n: number }>([{ $match: { propertyId, balance: { $gt: 0 } } }, { $group: { _id: null, n: { $sum: '$balance' } } }]),
  ]);
  return { occupiedUnits, arrivalsToday, departuresToday, inHouse, hasBookings: Boolean(any), outstanding: owed[0]?.n ?? 0 };
}
