import type { Types } from 'mongoose';
import { ACTIVE_BOOKING_STATUSES, DEFAULT_TIMEZONE, addDays, eachDay, netFee, netRevenue } from '@resort/shared';
import type { BookingSource, DateString, PriceBreakdown, TaxRule } from '@resort/shared';
import { Folio, Invoice } from '../billing/models';
import { Unit, UnitBlock } from '../properties/models';
import { Booking, UnitNight } from './models';
import { stayStateOf, todayInZone } from './service';
import type { BookingRow } from './service';

export interface DayMetrics {
  date: DateString;
  /** Units held by a booking for this night. */
  soldNights: number;
  /** Units that could be sold for this night: active and not out of order. */
  availableNights: number;
  /** The agreed price of the nights after discount, without taxes and fees. */
  roomRevenue: number;
  /** Extras (on the arrival day), folios without a booking, and cancellation and no-show fees (on the day they were charged), without tax. */
  otherRevenue: number;
  /** Credit notes that lowered a bill, without tax, on their issue date. */
  credits: number;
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

type Dated = { at: Date; on?: string };
/** The business day something counts for. Older rows only have the moment it happened. */
const dayOf = (x: Dated): DateString => x.on ?? todayInZone(DEFAULT_TIMEZONE, new Date(x.at));

type ClosedRow = { source: BookingSource; cancellation: Dated & { penalty: number }; writeOff?: (Dated & { amount: number }) | null; pricing: PriceBreakdown; taxRules?: TaxRule[] };

/** Cancelled and no-show bookings whose fee was charged or written off in the period (the caller checks the exact day). */
function closedBookings(propertyId: Types.ObjectId, from: DateString, to: DateString): Promise<ClosedRow[]> {
  const during = (field: string) => [{ [`${field}.on`]: { $gte: from, $lte: to } }, { [`${field}.on`]: { $exists: false }, [`${field}.at`]: { $gte: new Date(`${addDays(from, -1)}T00:00:00Z`), $lt: new Date(`${addDays(to, 2)}T00:00:00Z`) } }];
  return Booking.find({ propertyId, status: { $in: ['cancelled', 'no_show'] }, 'cancellation.penalty': { $gt: 0 }, $or: [...during('cancellation'), ...during('writeOff')] })
    .select('source cancellation writeOff pricing taxRules')
    .lean<ClosedRow[]>()
    .exec();
}

/** Credit notes of the period that lowered a bill. When the booking was cancelled later its whole price is gone, so the note no longer counts. */
async function creditNotes(propertyId: Types.ObjectId, from: DateString, to: DateString): Promise<{ issueDate: string; net: number; source: BookingSource | null }[]> {
  const notes = await Invoice.find({ propertyId, type: 'credit_note', scope: 'amounts', issueDate: { $gte: from, $lte: to } }).select('folioId issuedAt issueDate net').lean<{ folioId: Types.ObjectId; issuedAt: Date; issueDate: string; net: number }[]>();
  if (notes.length === 0) return [];
  const bookings = await Booking.find({ _id: { $in: notes.map((n) => n.folioId) } }).select('status source cancellation.at').lean<{ _id: Types.ObjectId; status: string; source: BookingSource; cancellation: { at: Date } | null }[]>();
  const byId = new Map(bookings.map((b) => [String(b._id), b]));
  return notes.flatMap((n) => {
    const b = byId.get(String(n.folioId));
    const closedAt = b && (b.status === 'cancelled' || b.status === 'no_show') ? +new Date(b.cancellation?.at ?? 0) : 0;
    return +n.issuedAt >= closedAt ? [{ issueDate: n.issueDate, net: n.net, source: b?.source ?? null }] : [];
  });
}

export interface RevenueEntry {
  date: DateString;
  /** `extras` count on the arrival day; `folio` is a bill without a booking; `fee` a cancellation or no-show fee; `credit` a credit note. */
  type: 'room' | 'extras' | 'folio' | 'fee' | 'credit';
  /** Before tax. What a credit note takes off is negative, and so is a fee that was written off. */
  amount: number;
  /** Null without a booking. */
  source: BookingSource | null;
  /** Room nights only. */
  unitId: string | null;
}

/**
 * Everything a property earned between two days, both included, piece by piece. Revenue is what the bookings say was
 * agreed, not what was paid; of a cancelled or no-show booking only the fee counts. A credit note that cancels a wrong
 * invoice is left out: the charges stay and are invoiced again.
 */
// ponytail: reads every booking of the period on each call; store closed days as totals once a property has tens of thousands of bookings.
export async function revenueEntries(propertyId: Types.ObjectId, from: DateString, to: DateString): Promise<RevenueEntry[]> {
  const [bookings, folios, fees, notes] = await Promise.all([
    Booking.find({ propertyId, status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: to }, departure: { $gt: from } })
      .select('source arrival pricing taxRules')
      .lean<{ source: BookingSource; arrival: string; pricing: PriceBreakdown; taxRules?: TaxRule[] }[]>(),
    Folio.find({ propertyId, date: { $gte: from, $lte: to } }).select('date pricing').lean<{ date: string; pricing: PriceBreakdown }[]>(),
    closedBookings(propertyId, from, to),
    creditNotes(propertyId, from, to),
  ]);
  const out: RevenueEntry[] = [];
  const add = (date: DateString, type: RevenueEntry['type'], amount: number, source: BookingSource | null, unitId: string | null = null) => {
    if (date >= from && date <= to && amount !== 0) out.push({ date, type, amount, source, unitId });
  };
  for (const b of bookings) {
    const net = netRevenue(b.pricing, b.taxRules);
    for (const n of net.nights) add(n.date, 'room', n.amount, b.source, n.key);
    add(b.arrival, 'extras', net.extras, b.source);
  }
  for (const f of folios) add(f.date, 'folio', f.pricing.netTotal - f.pricing.inclusiveTaxTotal, null);
  for (const { source, cancellation: c, writeOff: w, pricing, taxRules } of fees) {
    add(dayOf(c), 'fee', netFee(c.penalty, pricing, taxRules), source);
    if (w) add(dayOf(w), 'fee', -netFee(w.amount, pricing, taxRules), source);
  }
  for (const n of notes) add(n.issueDate, 'credit', -n.net, n.source);
  return out;
}

/**
 * What a property sold and earned on each day between two days, both included. Every figure on the dashboard, the property
 * cards, the overview, the night audit and the reports is a sum of these days, so they always agree.
 */
export async function dailyMetrics(propertyId: Types.ObjectId, from: DateString, to: DateString, today: DateString, withRevenue = true): Promise<DayMetrics[]> {
  const days = eachDay(from, to);
  const [sold, { active, closed }, entries] = await Promise.all([
    UnitNight.aggregate<{ _id: DateString; n: number }>([{ $match: { propertyId, date: { $gte: from, $lte: to } } }, { $group: { _id: '$date', n: { $sum: 1 } } }]),
    closedUnits(propertyId, days, today),
    withRevenue ? revenueEntries(propertyId, from, to) : [],
  ]);
  const out = new Map(days.map((date) => [date, { date, soldNights: 0, availableNights: active - closed.get(date)!.size, roomRevenue: 0, otherRevenue: 0, credits: 0 }]));
  for (const s of sold) out.get(s._id)!.soldNights = s.n;
  for (const e of entries) {
    const day = out.get(e.date)!;
    if (e.type === 'room') day.roomRevenue += e.amount;
    else if (e.type === 'credit') day.credits -= e.amount;
    else day.otherRevenue += e.amount;
  }
  return [...out.values()];
}

export type PeriodMetrics = Omit<DayMetrics, 'date'>;

export const sumDays = (days: readonly PeriodMetrics[]): PeriodMetrics =>
  days.reduce(
    (a, d) => ({ soldNights: a.soldNights + d.soldNights, availableNights: a.availableNights + d.availableNights, roomRevenue: a.roomRevenue + d.roomRevenue, otherRevenue: a.otherRevenue + d.otherRevenue, credits: a.credits + d.credits }),
    { soldNights: 0, availableNights: 0, roomRevenue: 0, otherRevenue: 0, credits: 0 },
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
