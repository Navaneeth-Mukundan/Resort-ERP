import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { addDays } from '@resort/shared';
import type { BookingRecord, DashboardData, InvoiceRecord, OverviewResult } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Invoice } from '../billing/models';
import { Property } from '../identity/models';
import { Booking } from './models';
import { dailyMetrics } from './metrics';
import { todayInZone } from './service';

/** Fees and credit notes in the revenue figures. Every night costs AED 1,000 plus 5% VAT. */
type User = { headers: { authorization: string } };
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let guestId = '';
let count = 0;
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) => ctx.app.inject({ method, url: `/api/v1${url}`, headers: owner.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: { statusCode: number; body: string; json(): { data: T } }, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};

async function property() {
  count += 1;
  const id = data<{ id: string }>(await call('POST', '/properties', { name: `Revenue ${count}` }), 201).id;
  await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
  const base = `/properties/${id}`;
  const unitTypeId = data<{ id: string }>(await call('POST', `${base}/unit-types`, { name: 'Room', category: 'room', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  const units = data<{ id: string }[]>(await call('POST', `${base}/units`, { unitTypeId, names: ['A', 'B', 'C', 'D'] }), 201).map((u) => u.id);
  data(await call('PATCH', base, { address: { line1: '1 Road', city: 'Abu Dhabi' }, taxProfile: { vatRegistered: true, trn: '100000000000003' }, invoiceSettings: { legalName: 'Revenue LLC' } }));
  const book = async (unit: number, from: number, to: number, over: object = {}) =>
    data<BookingRecord>(await call('POST', `${base}/bookings`, { arrival: day(from), departure: day(to), guestId, units: [{ unitId: units[unit], ratePlanId: null, adults: 2, children: 0 }], ...over }), 201);
  return {
    id,
    base,
    book,
    on: async (from: string, to = from) => runAsSystem(() => dailyMetrics(new Types.ObjectId(id), from, to, today)),
    money: async () => data<DashboardData>(await call('GET', `${base}/dashboard`)).money!,
    /** Checked in and invoiced, one night from today. */
    invoiced: async (unit: number) => {
      const b = await book(unit, 0, 1);
      data(await call('POST', `${base}/bookings/${b.id}/units/${b.units[0]!.lineId}/check-in`, {}));
      return { b, invoice: data<InvoiceRecord>(await call('POST', `${base}/folios/${b.id}/invoice`), 201) };
    },
  };
}

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  owner = await createUserWithRole((await createOrg('Revenue')).orgId, 'owner');
  guestId = data<{ id: string }>(await call('POST', '/guests', { firstName: 'Mona', lastName: 'Khan', phone: '0509991111' }), 201).id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('cancellation and no-show fees', () => {
  it('are other revenue without VAT, and leave room revenue, ADR and RevPAR alone', async () => {
    const p = await property();
    await p.book(0, 0, 2);
    const before = await p.money();
    expect(before).toMatchObject({ revenueToday: 100_000, adr: 100_000 });
    const noShow = await p.book(1, 0, 3);
    data(await call('POST', `${p.base}/bookings/${noShow.id}/no-show`, { reason: 'Did not arrive' }));
    // One day before arrival is too late to cancel for free.
    const cancelled = await p.book(2, 1, 3);
    data(await call('POST', `${p.base}/bookings/${cancelled.id}/cancel`, { reason: 'Change of plans', settlement: 'refund' }));
    // Fees of AED 1,050 each, AED 1,000 without VAT.
    expect((await p.on(today))[0]).toMatchObject({ roomRevenue: 100_000, otherRevenue: 200_000, credits: 0 });
    const after = await p.money();
    expect(after).toMatchObject({ revenueToday: 300_000, roomRevenueMonth: before.roomRevenueMonth, adr: before.adr, revpar: before.revpar });
    const overview = data<OverviewResult>(await call('GET', '/properties/overview'));
    expect(overview.properties.find((x) => x.propertyId === p.id)!.revenue).toBe(after.revenueMonth);
  });

  it('count for the day they were charged; a waived fee is nothing and a written-off fee comes off on that day', async () => {
    const p = await property();
    const waived = await p.book(0, 0, 1);
    data(await call('POST', `${p.base}/bookings/${waived.id}/no-show`, { reason: 'Flight cancelled', waivePenalty: true }));
    expect((await p.on(today))[0]!.otherRevenue).toBe(0);
    const b = await p.book(1, 0, 1);
    data(await call('POST', `${p.base}/bookings/${b.id}/no-show`, { reason: 'Did not arrive' }));
    await runAsSystem(() => Booking.updateOne({ _id: b.id }, { $set: { 'cancellation.on': day(-3) } }));
    data(await call('POST', `${p.base}/bookings/${b.id}/write-off`, { reason: 'Never paid' }));
    expect((await p.on(day(-3), today)).map((d) => d.otherRevenue)).toEqual([100_000, 0, 0, -100_000]);
    // Older rows only have the moment it happened.
    await runAsSystem(() => Booking.updateOne({ _id: b.id }, { $set: { 'cancellation.at': new Date(`${day(-2)}T21:00:00Z`) }, $unset: { 'cancellation.on': 1 } }));
    expect((await p.on(day(-3), today)).map((d) => d.otherRevenue)).toEqual([0, 0, 100_000, -100_000]);
  });
});

describe('credit notes', () => {
  it('lower revenue on the day they are issued, not on the day of the stay', async () => {
    const p = await property();
    const { invoice } = await p.invoiced(0);
    const note = data<InvoiceRecord>(await call('POST', `${p.base}/invoices/${invoice.id}/credit-notes`, { scope: 'amounts', reason: 'Broken shower', lines: [{ index: 0, amount: 21_000 }] }), 201);
    expect(await p.money()).toMatchObject({ revenueToday: 100_000 - 20_000, roomRevenueMonth: 100_000, adr: 100_000 });
    await runAsSystem(() => Invoice.updateOne({ _id: note.id }, { $set: { issueDate: day(-1) } }, { overwriteImmutable: true }));
    expect((await p.on(day(-1), today)).map((d) => d.credits)).toEqual([20_000, 0]);
  });

  it('that cancel a wrong invoice change nothing: the charges are invoiced again', async () => {
    const p = await property();
    const { b, invoice } = await p.invoiced(0);
    data(await call('POST', `${p.base}/invoices/${invoice.id}/credit-notes`, { scope: 'whole', reason: 'Wrong name' }), 201);
    expect((await p.money()).revenueToday).toBe(100_000);
    data(await call('POST', `${p.base}/folios/${b.id}/invoice`), 201);
    expect((await p.money()).revenueToday).toBe(100_000);
  });

  it('on a no-show fee lower it, and stop counting for a stay that was cancelled afterwards', async () => {
    const p = await property();
    const b = await p.book(0, 0, 2);
    const first = data<InvoiceRecord>(await call('POST', `${p.base}/folios/${b.id}/invoice`), 201);
    data(await call('POST', `${p.base}/invoices/${first.id}/credit-notes`, { scope: 'amounts', reason: 'Goodwill', lines: [{ index: 0, amount: 42_000 }] }), 201);
    data(await call('POST', `${p.base}/invoices/${first.id}/credit-notes`, { scope: 'whole', reason: 'Did not arrive' }), 201);
    data(await call('POST', `${p.base}/bookings/${b.id}/no-show`, { reason: 'Did not arrive' }));
    expect((await p.on(today))[0]).toMatchObject({ roomRevenue: 0, otherRevenue: 100_000, credits: 0 });
    const fee = data<InvoiceRecord>(await call('POST', `${p.base}/folios/${b.id}/invoice`), 201);
    data(await call('POST', `${p.base}/invoices/${fee.id}/credit-notes`, { scope: 'amounts', reason: 'Goodwill', lines: [{ index: 0, amount: 10_500 }] }), 201);
    expect((await p.on(today))[0]).toMatchObject({ otherRevenue: 100_000, credits: 10_000 });
  });
});
