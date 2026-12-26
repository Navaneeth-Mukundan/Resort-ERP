import type { Types } from 'mongoose';
import { ACTIVE_BOOKING_STATUSES, addDays, eachDay, netRevenue } from '@resort/shared';
import type { DateString, PriceBreakdown, TaxRule } from '@resort/shared';
import { Folio } from '../billing/models';
import { Unit, UnitBlock } from '../properties/models';
import { Booking, UnitNight } from './models';
import { stayStateOf } from './service';
import type { BookingRow } from './service';

export interface DayMetrics {
  date: DateString;
  /** Units held by a booking for this night. */
  soldNights: number;
  /** Units that could be sold for this night: active and not out of order. */
  availableNights: number;
  /** The agreed price of the nights after discount, without taxes and fees. */
  roomRevenue: number;
  /** Extras (on the arrival day) and folios without a booking, without tax. */
  otherRevenue: number;
}

/** Units that cannot be sold, per day. The status "out of order" has no history, so it only counts from `today` on. */
async function closedUnits(propertyId: Types.ObjectId, days: DateString[], today: DateString): Promise<{ active: number; closed: Map<DateString, Set<string>> }> {
  const [units, blocks] = await Promise.all([
    Unit.find({ propertyId }).select('status active').lean<{ _id: Types.ObjectId; status?: string; active?: boolean }[]>(),
    UnitBlock.find({ propertyId, from: { $lte: days.at(-1)! }, to: { $gte: days[0]! } }).select('unitId from to').lean<{ unitId: Types.ObjectId; from: string; to: string }[]>(),
  ]);
  const active = new Set(units.filter((u) => u.active !== false).map((u) => String(u._id)));
  const broken = units.filter((u) => u.active !== false && u.status === 'out_of_order').map((u) => String(u._id));
  const closed = new Map(
    days.map((d) => [d, new Set([...(d >= today ? broken : []), ...blocks.filter((b) => b.from <= d && b.to >= d && active.has(String(b.unitId))).map((b) => String(b.unitId))])] as const),
  );
  return { active: active.size, closed };
}

/**
 * What a property sold and earned on each day between two days, both included. Every figure on the dashboard, the property
 * cards, the overview and the night audit is a sum of these days, so they always agree. Revenue is what the bookings say
 * was agreed, not what was paid; cancelled and no-show bookings are no revenue.
 */
// ponytail: reads every booking of the period on each call; store closed days as totals once a property has tens of thousands of bookings.
export async function dailyMetrics(propertyId: Types.ObjectId, from: DateString, to: DateString, today: DateString, withRevenue = true): Promise<DayMetrics[]> {
  const days = eachDay(from, to);
  const [sold, { active, closed }, bookings, folios] = await Promise.all([
    UnitNight.aggregate<{ _id: DateString; n: number }>([{ $match: { propertyId, date: { $gte: from, $lte: to } } }, { $group: { _id: '$date', n: { $sum: 1 } } }]),
    closedUnits(propertyId, days, today),
    withRevenue
      ? Booking.find({ propertyId, status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: to }, departure: { $gt: from } })
          .select('arrival pricing taxRules')
          .lean<{ arrival: string; pricing: PriceBreakdown; taxRules?: TaxRule[] }[]>()
      : [],
    withRevenue ? Folio.find({ propertyId, date: { $gte: from, $lte: to } }).select('date pricing').lean<{ date: string; pricing: PriceBreakdown }[]>() : [],
  ]);
  const out = new Map(days.map((date) => [date, { date, soldNights: 0, availableNights: active - closed.get(date)!.size, roomRevenue: 0, otherRevenue: 0 }]));
  for (const s of sold) out.get(s._id)!.soldNights = s.n;
  for (const b of bookings) {
    const net = netRevenue(b.pricing, b.taxRules);
    for (const n of net.nights) {
      const day = out.get(n.date);
      if (day) day.roomRevenue += n.amount;
    }
    const arrival = out.get(b.arrival);
    if (arrival) arrival.otherRevenue += net.extras;
  }
  for (const f of folios) out.get(f.date)!.otherRevenue += f.pricing.netTotal - f.pricing.inclusiveTaxTotal;
  return [...out.values()];
}

export type PeriodMetrics = Omit<DayMetrics, 'date'>;

export const sumDays = (days: readonly PeriodMetrics[]): PeriodMetrics =>
  days.reduce(
    (a, d) => ({ soldNights: a.soldNights + d.soldNights, availableNights: a.availableNights + d.availableNights, roomRevenue: a.roomRevenue + d.roomRevenue, otherRevenue: a.otherRevenue + d.otherRevenue }),
    { soldNights: 0, availableNights: 0, roomRevenue: 0, otherRevenue: 0 },
  );

export interface TodayCounts {
  /** Units: arrived today or still expected today. */
  arrivals: { total: number; pending: number };
  /** Units: left today or still to leave today. */
  departures: { total: number; pending: number };
  inHouse: { units: number; guests: number };
}

/** The business day's front-desk numbers for one property, counted per unit (a group may have several). */
export async function todayCounts(propertyId: Types.ObjectId, today: DateString): Promise<TodayCounts> {
  const rows = await Booking.find({
    propertyId,
    $or: [{ status: 'checked_in' }, { status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: today }, departure: { $gte: today } }, { status: 'checked_out', 'units.stay.leftOn': today }],
  })
    .select('status arrival departure units')
    .lean<BookingRow[]>();
  const c: TodayCounts = { arrivals: { total: 0, pending: 0 }, departures: { total: 0, pending: 0 }, inHouse: { units: 0, guests: 0 } };
  for (const b of rows) {
    for (const l of b.units) {
      const state = stayStateOf(b, l);
      const arrival = l.arrival ?? b.arrival;
      const departure = l.departure ?? b.departure;
      if (state === 'expected') {
        if (arrival === today) {
          c.arrivals.total += 1;
          c.arrivals.pending += 1;
        }
        continue;
      }
      if ((l.stay?.checkedInOn ?? arrival) === today) c.arrivals.total += 1;
      if (state === 'in_house') {
        c.inHouse.units += 1;
        c.inHouse.guests += l.adults + l.children;
        if (departure === today) {
          c.departures.total += 1;
          c.departures.pending += 1;
        }
      } else if ((l.stay?.leftOn ?? departure) === today) c.departures.total += 1;
    }
  }
  return c;
}

/** What guests owe now, as in the outstanding report: a stay still to come is not due yet. */
export async function outstandingTotal(propertyId: Types.ObjectId): Promise<number> {
  const sum = [{ $group: { _id: null, n: { $sum: '$balance' } } }];
  const rows = await Promise.all([
    Booking.aggregate<{ n: number }>([{ $match: { propertyId, status: { $ne: 'confirmed' }, balance: { $gt: 0 } } }, ...sum]),
    Folio.aggregate<{ n: number }>([{ $match: { propertyId, balance: { $gt: 0 } } }, ...sum]),
  ]);
  return rows.flat().reduce((s, r) => s + r.n, 0);
}

/** Days from `today` on with a booking on a unit that is out of order: nobody can stay there, so the day is overbooked. */
export async function overbookedDays(propertyId: Types.ObjectId, today: DateString, count: number): Promise<DateString[]> {
  const days = eachDay(today, addDays(today, count - 1));
  const [{ closed }, nights] = await Promise.all([
    closedUnits(propertyId, days, today),
    UnitNight.find({ propertyId, date: { $gte: today, $lte: days.at(-1)! } }).select('unitId date').lean<{ unitId: Types.ObjectId; date: string }[]>(),
  ]);
  return [...new Set(nights.filter((n) => closed.get(n.date)?.has(String(n.unitId))).map((n) => n.date))].sort();
}
