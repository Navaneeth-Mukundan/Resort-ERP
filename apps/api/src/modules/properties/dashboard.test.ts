import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { ACTIVE_BOOKING_STATUSES, addDays, eachDay } from '@resort/shared';
import type { CashReport, DashboardData, NightAuditPreview, OutstandingReport, OverviewResult, PropertyStats } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { seedBookings } from '../../scripts/seed-bookings';
import { seedExpenses } from '../../scripts/seed-expenses';
import { seedGuests } from '../../scripts/seed-guests';
import { Folio } from '../billing/models';
import { Booking } from '../bookings/models';
import type { BookingRow } from '../bookings/service';
import { todayInZone } from '../bookings/service';
import { Expense } from '../expenses/models';
import type { ExpenseDoc } from '../expenses/models';
import { Property } from '../identity/models';
import { Unit, UnitBlock } from './models';

/**
 * The dashboard against the demo seed (always the same bookings, relative to today). Every expected number is worked out
 * here with plain loops over the stored bookings, folios and units, without the code the dashboard uses.
 */
type User = { headers: { authorization: string } };
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let desk: User;
let hr: User;
let other: User;
let propertyId = '';
let blockedUnit = '';
let bookings: BookingRow[] = [];
let expenses: ExpenseDoc[] = [];
let folios: { date: string; pricing: { extrasTotal: number }; balance: number }[] = [];
const today = todayInZone('Asia/Dubai');
const month = today.slice(0, 7);
const get = async <T>(url: string, user = owner): Promise<T> => {
  const res = await ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: user.headers });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().data;
};

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const { orgId } = await createOrg('Dashboard');
  owner = await createUserWithRole(orgId, 'owner');
  desk = await createUserWithRole(orgId, 'front-office');
  hr = await createUserWithRole(orgId, 'hr');
  other = await createUserWithRole((await createOrg('Dashboard other')).orgId, 'owner');
  const post = async (url: string, payload: object) => {
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1${url}`, headers: owner.headers, payload });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().data;
  };
  propertyId = (await post('/properties', { name: 'Seeded Resort' })).id;
  await runAsSystem(() =>
    Property.updateOne({ _id: propertyId }, { $set: { status: 'active', 'invoiceSettings.legalName': 'Seeded LLC', 'taxProfile.trn': '100000000000003', 'address.line1': '1 Road', 'address.city': 'Abu Dhabi' } }),
  );
  for (const [name, category, baseRate, count] of [['Room', 'room', 90_000, 8], ['Villa', 'villa', 280_000, 4]] as const) {
    const type = await post(`/properties/${propertyId}/unit-types`, { name, category, defaultOccupancy: 2, baseRate });
    await post(`/properties/${propertyId}/units`, { unitTypeId: type.id, names: Array.from({ length: count }, (_, i) => `${name} ${i + 1}`) });
  }
  // Out of order for the last week and the next: the seed books around it.
  const unit = await runAsSystem(() => Unit.findOne({ propertyId: new Types.ObjectId(propertyId), name: 'Room 3' }).lean());
  blockedUnit = String(unit!._id);
  await runAsSystem(async () => {
    await UnitBlock.create({ orgId: new Types.ObjectId(orgId), propertyId: new Types.ObjectId(propertyId), unitId: unit!._id, from: addDays(today, -7), to: addDays(today, 7), reason: 'Pump' });
    await seedGuests(new Types.ObjectId(orgId));
  });
  await seedBookings(new Types.ObjectId(orgId), new Types.ObjectId((owner as unknown as { userId: string }).userId));
  await seedExpenses(new Types.ObjectId(orgId), new Types.ObjectId((owner as unknown as { userId: string }).userId));
  await runAsSystem(async () => {
    expenses = await Expense.find({ propertyId: new Types.ObjectId(propertyId) }).lean<ExpenseDoc[]>();
    bookings = await Booking.find({ propertyId: new Types.ObjectId(propertyId) }).lean<BookingRow[]>();
    folios = await Folio.find({ propertyId: new Types.ObjectId(propertyId) }).lean<typeof folios>();
  });
}, 60_000);
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

const active = () => bookings.filter((b) => (ACTIVE_BOOKING_STATUSES as readonly string[]).includes(b.status));
/** Seed rates and discounts are round, so each night after discount is a whole number of fils. */
const roomOn = (d: string) =>
  active().reduce((s, b) => s + b.pricing.units.flatMap((u) => u.nights).filter((n) => n.date === d).reduce((x, n) => x + (n.total * (10_000 - (b.discount?.value ?? 0))) / 10_000, 0), 0);
const dubai = (at: Date) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Asia/Dubai' }).slice(0, 10);
/** Cancellation and no-show fees on the day they were charged. The seed's only tax is 5% VAT on top. */
const feesOn = (d: string) => bookings.filter((b) => b.cancellation && dubai(b.cancellation.at) === d).reduce((s, b) => s + Math.round(b.cancellation!.penalty / 1.05), 0);
const otherOn = (d: string) => feesOn(d) + active().filter((b) => b.arrival === d).reduce((s, b) => s + b.pricing.extrasTotal, 0) + folios.filter((f) => f.date === d).reduce((s, f) => s + f.pricing.extrasTotal, 0);
const spentOn = (d: string) => expenses.filter((e) => e.status === 'approved' && e.date === d).reduce((s, e) => s + e.amount - (e.vatRecoverable ? e.vat : 0), 0);
const soldOn = (d: string) => active().filter((b) => b.arrival <= d && b.departure > d).length;
const availableOn = (d: string) => 12 - (d >= addDays(today, -7) && d <= addDays(today, 7) ? 1 : 0);
const total = (from: string, to: string, f: (d: string) => number) => eachDay(from, to).reduce((s, d) => s + f(d), 0);

describe('dashboard numbers for the demo seed', () => {
  it('has something to count', () => {
    expect(bookings.length).toBeGreaterThan(50);
    expect(folios).toHaveLength(2);
    expect(bookings.some((b) => b.discount)).toBe(true);
    expect(bookings.some((b) => b.status === 'cancelled')).toBe(true);
    expect(total(addDays(today, -60), today, feesOn)).toBeGreaterThan(0);
    expect(active().some((b) => b.units.some((u) => String(u.unitId) === blockedUnit))).toBe(true);
  });

  it('matches occupancy, arrivals, departures, in house and unit status', async () => {
    const d = await get<DashboardData>(`/properties/${propertyId}/dashboard`);
    expect(d.day).toMatchObject({ date: today, started: false, overdue: false });
    expect(d.occupancy).toEqual({ occupied: soldOn(today), available: 11, rate: soldOn(today) / 11 });
    const arriving = active().filter((b) => b.arrival === today);
    expect(d.arrivals).toEqual({ total: arriving.length, pending: arriving.filter((b) => b.status === 'confirmed').length });
    const leaving = active().filter((b) => b.departure === today);
    expect(d.departures).toEqual({ total: leaving.length, pending: leaving.filter((b) => b.status === 'checked_in').length });
    const inHouse = bookings.filter((b) => b.status === 'checked_in');
    expect(d.inHouse).toEqual({ units: inHouse.length, guests: inHouse.reduce((s, b) => s + b.adults + b.children, 0) });
    const units = await runAsSystem(() => Unit.find({ propertyId: new Types.ObjectId(propertyId) }).lean());
    const status = (s: string) => units.filter((u) => String(u._id) !== blockedUnit && u.status === s).length;
    expect(d.units).toEqual({ vacant_clean: status('vacant_clean'), vacant_dirty: status('vacant_dirty'), occupied: status('occupied'), out_of_order: 1 });
    expect(Object.values(d.units).reduce((a, b) => a + b, 0)).toBe(12);
  });

  it('matches revenue, ADR and RevPAR by the KPI definitions', async () => {
    const { money } = await get<DashboardData>(`/properties/${propertyId}/dashboard`);
    const first = `${month}-01`;
    const room = total(first, today, roomOn);
    const sold = total(first, today, soldOn);
    const available = total(first, today, availableOn);
    expect(money!.revenueToday).toBe(roomOn(today) + otherOn(today));
    expect(money!.roomRevenueMonth).toBe(room);
    expect(money!.revenueMonth).toBe(room + total(first, today, otherOn));
    expect(money!.adr).toBe(Math.round(room / sold));
    expect(money!.revpar).toBe(Math.round(room / available));
    expect(money!.byMonth).toHaveLength(6);
    expect(money!.byMonth.at(-1)).toEqual({ month, revenue: money!.revenueMonth, expenses: total(first, today, spentOn) });
    const lastDay = addDays(first, -1);
    const lastFirst = `${lastDay.slice(0, 7)}-01`;
    expect(money!.byMonth.at(-2)).toEqual({ month: lastDay.slice(0, 7), revenue: total(lastFirst, lastDay, (d) => roomOn(d) + otherOn(d)), expenses: total(lastFirst, lastDay, spentOn) });
    const same = `${lastDay.slice(0, 7)}-${today.slice(8)}`;
    expect(money!.revenueLastMonth).toBe(total(lastFirst, same < lastDay ? same : lastDay, (d) => roomOn(d) + otherOn(d)));
  });

  it('matches the trend, the sources and the alerts', async () => {
    const d = await get<DashboardData>(`/properties/${propertyId}/dashboard`);
    const from = addDays(today, -29);
    expect(d.occupancyTrend).toEqual(eachDay(from, today).map((date) => ({ date, occupied: soldOn(date), available: availableOn(date), rate: soldOn(date) / availableOn(date) })));
    const recent = active().filter((b) => b.arrival >= from && b.arrival <= today);
    expect(d.sources.reduce((s, x) => s + x.count, 0)).toBe(recent.length);
    for (const s of d.sources) expect(s.count).toBe(recent.filter((b) => b.source === s.source).length);
    const due = bookings.filter((b) => b.status === 'checked_in' && b.departure <= today);
    expect(d.alerts).toEqual({ unpaidDepartures: due.filter((b) => b.balance > 0).length, lateArrivals: 0, overstays: 0, overbooked: [], pendingApprovals: 3, documents: { expired: 0, soon: 0 } });
  });

  it('matches the expenses, their budget and the profit of the overview', async () => {
    const d = await get<DashboardData>(`/properties/${propertyId}/dashboard`);
    const [first, last] = [`${month}-01`, addDays(`${month}-01`, -1)];
    const same = `${last.slice(0, 7)}-${today.slice(8)}`;
    expect(expenses.filter((e) => e.status === 'pending')).toHaveLength(3);
    expect(total(first, today, spentOn)).toBeGreaterThan(0);
    expect(d.expenses).toEqual({ month: total(first, today, spentOn), lastMonth: total(`${last.slice(0, 7)}-01`, same < last ? same : last, spentOn), budget: expect.any(Number) });
    expect(d.expenses!.budget).toBeGreaterThan(0);
    const { totals } = await get<OverviewResult>('/properties/overview');
    expect(totals).toMatchObject({ expenses: d.expenses!.month, profit: d.money!.revenueMonth - d.expenses!.month });
  });

  it('agrees with the outstanding report, the property card, the overview and the night audit', async () => {
    const d = await get<DashboardData>(`/properties/${propertyId}/dashboard`);
    const owed = bookings.filter((b) => b.status !== 'confirmed' && b.balance > 0).reduce((s, b) => s + b.balance, 0) + folios.reduce((s, f) => s + Math.max(0, f.balance), 0);
    expect(d.outstanding).toBe(owed);
    expect((await get<OutstandingReport>(`/properties/${propertyId}/reports/outstanding`)).total).toBe(owed);
    const card = (await get<PropertyStats[]>('/properties/stats')).find((s) => s.propertyId === propertyId)!;
    expect(card).toMatchObject({ occupancyRate: d.occupancy.rate, arrivalsToday: d.arrivals.total, departuresToday: d.departures.total, inHouse: d.inHouse.units, revenueMonth: d.money!.revenueMonth, outstanding: owed });
    const overview = await get<OverviewResult>('/properties/overview');
    expect(overview.properties[0]).toMatchObject({ revenue: d.money!.revenueMonth, adr: d.money!.adr, revpar: d.money!.revpar });
    const audit = await get<NightAuditPreview>(`/properties/${propertyId}/night-audit`);
    expect(audit.totals).toMatchObject({ soldNights: d.occupancy.occupied, availableNights: d.occupancy.available, inHouseGuests: d.inHouse.guests, money: { outstanding: owed } });
    expect(audit.totals.money!.roomRevenue + audit.totals.money!.otherRevenue).toBe(d.money!.revenueToday);
    const cash = await get<CashReport>(`/properties/${propertyId}/reports/cash`);
    expect(audit.totals.money!.received).toBe(Object.values(cash.totals).reduce((s, m) => s + m.in, 0));
  });

  it('counts a night on a unit that is out of order as overbooked, and takes the unit out of what is available', async () => {
    const next = active().find((b) => b.arrival > addDays(today, 7) && b.arrival < addDays(today, 25))!;
    const block = await runAsSystem(() => UnitBlock.create({ orgId: next.orgId!, propertyId: next.propertyId!, unitId: next.units[0]!.unitId, from: next.arrival, to: next.arrival, reason: 'Leak' }));
    expect((await get<DashboardData>(`/properties/${propertyId}/dashboard`)).alerts.overbooked).toEqual([next.arrival]);
    await runAsSystem(() => UnitBlock.deleteOne({ _id: block._id }));
  });

  it('leaves money out for people who may not see it, and other organizations out altogether', async () => {
    expect(await get<DashboardData>(`/properties/${propertyId}/dashboard`, desk)).toMatchObject({ money: null, outstanding: expect.any(Number), expenses: null, alerts: { pendingApprovals: 0 } });
    expect(await get<DashboardData>(`/properties/${propertyId}/dashboard`, hr)).toMatchObject({ money: null, outstanding: null, expenses: { month: expect.any(Number) }, alerts: { pendingApprovals: 0 } });
    expect((await ctx.app.inject({ method: 'GET', url: `/api/v1/properties/${propertyId}/dashboard`, headers: other.headers })).statusCode).toBe(404);
  });
});
