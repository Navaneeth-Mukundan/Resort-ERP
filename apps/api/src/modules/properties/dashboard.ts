import { ACTIVE_BOOKING_STATUSES, UNIT_STATUSES, addDays, kpisOf } from '@resort/shared';
import type { BookingSource, DashboardData, UnitStatus } from '@resort/shared';
import { frontDeskOf } from '../bookings/front-desk-routes';
import { dailyMetrics, outstandingTotal, overbookedDays, sumDays, todayCounts } from '../bookings/metrics';
import { Booking } from '../bookings/models';
import type { PropertyInfo, Scope } from '../bookings/service';
import { Unit } from './models';
import { currentBlocks } from './units-service';

const MONTHS = 6;
const TREND_DAYS = 30;

/** The first day of the month `back` months before `day`. */
const monthStart = (day: string, back = 0): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - back, 1)).toISOString().slice(0, 10);

/** Everything the property dashboard shows for the open business day, worked out from bookings, folios and units. */
export async function dashboardOf(scope: Scope, property: PropertyInfo, see: { financial: boolean; payments: boolean }): Promise<DashboardData> {
  const { propertyId } = scope;
  const today = property.day.date;
  const trendFrom = addDays(today, 1 - TREND_DAYS);
  const oldestMonth = monthStart(today, MONTHS - 1);
  const from = see.financial && oldestMonth < trendFrom ? oldestMonth : trendFrom;

  const [days, counts, desk, units, blocks, outstanding, sources, overbooked, any] = await Promise.all([
    dailyMetrics(propertyId, from, today, today, see.financial),
    todayCounts(propertyId, today),
    frontDeskOf(scope, today),
    Unit.find({ propertyId, active: { $ne: false } }).select('status').lean<{ _id: unknown; status?: UnitStatus }[]>(),
    currentBlocks(propertyId, today),
    see.payments ? outstandingTotal(propertyId) : null,
    Booking.aggregate<{ _id: BookingSource; n: number }>([{ $match: { propertyId, status: { $in: [...ACTIVE_BOOKING_STATUSES] }, arrival: { $gte: trendFrom, $lte: today } } }, { $group: { _id: '$source', n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }]),
    overbookedDays(propertyId, today, TREND_DAYS),
    Booking.exists({ propertyId }),
  ]);

  const status = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0])) as Record<UnitStatus, number>;
  for (const u of units) status[blocks.has(String(u._id)) ? 'out_of_order' : u.status ?? 'vacant_clean'] += 1;

  const between = (a: string, b: string) => sumDays(days.filter((d) => d.date >= a && d.date <= b));
  const revenue = (m: { roomRevenue: number; otherRevenue: number }) => m.roomRevenue + m.otherRevenue;
  const now = days.at(-1)!;
  const month = between(monthStart(today), today);
  const lastStart = monthStart(today, 1);
  const lastSameDay = `${lastStart.slice(0, 8)}${today.slice(8)}`;
  const lastEnd = addDays(monthStart(today), -1);
  const { adr, revpar } = kpisOf(month);

  return {
    day: property.day,
    hasBookings: Boolean(any),
    occupancy: { occupied: now.soldNights, available: now.availableNights, rate: kpisOf(now).occupancyRate },
    ...counts,
    units: status,
    money: see.financial
      ? {
          revenueToday: revenue(now),
          revenueMonth: revenue(month),
          // A shorter last month is compared as a whole.
          revenueLastMonth: revenue(between(lastStart, lastSameDay < lastEnd ? lastSameDay : lastEnd)),
          roomRevenueMonth: month.roomRevenue,
          adr,
          revpar,
          byMonth: Array.from({ length: MONTHS }, (_, i) => {
            const start = monthStart(today, MONTHS - 1 - i);
            return { month: start.slice(0, 7), revenue: revenue(sumDays(days.filter((d) => d.date.startsWith(start.slice(0, 7))))) };
          }),
        }
      : null,
    outstanding,
    occupancyTrend: days.filter((d) => d.date >= trendFrom).map((d) => ({ date: d.date, occupied: d.soldNights, available: d.availableNights, rate: kpisOf(d).occupancyRate })),
    sources: sources.map((s) => ({ source: s._id, count: s.n })),
    alerts: {
      unpaidDepartures: desk.departures.filter((r) => r.balance > 0).length,
      lateArrivals: desk.arrivals.filter((r) => r.overdue).length,
      overstays: desk.departures.filter((r) => r.overdue).length,
      overbooked,
    },
  };
}
