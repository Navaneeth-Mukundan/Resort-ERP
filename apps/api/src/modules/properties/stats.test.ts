import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Booking } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import { Property } from '../identity/models';

/** Property cards and the overview read real bookings: occupancy, arrivals, departures, revenue and what is still owed. */
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };
let propertyId = '';
let emptyId = '';
let guestId = '';
const units: string[] = [];
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/api/v1/properties/${propertyId}`;

async function book(arrival: string, departure: string, unitId: string, extra: Record<string, unknown> = {}) {
  const res = await call('POST', `${base()}/bookings`, owner.headers, { arrival, departure, guestId, units: [{ unitId, ratePlanId: null, adults: 2, children: 0 }], ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().data as { id: string; total: number };
}
const setStatus = (id: string, status: string) => runAsSystem(() => Booking.updateOne({ _id: id }, { $set: { status } }));
const nightsIn = (from: string, to: string, arrival: string, departure: string): number => {
  let n = 0;
  for (let d = arrival; d < departure; d = addDays(d, 1)) if (d >= from && d <= to) n += 1;
  return n;
};

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Stats');
  owner = await createUserWithRole(org.orgId, 'owner');
  frontOffice = await createUserWithRole(org.orgId, 'front-office');
  const make = async (name: string) => {
    const id = (await call('POST', '/api/v1/properties', owner.headers, { name })).json().data.id as string;
    await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
    return id;
  };
  propertyId = await make('Busy Beach Villas');
  emptyId = await make('Quiet Palm Villas');
  const typeId = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100000 })).json().data.id;
  const created = await call('POST', `${base()}/units`, owner.headers, { unitTypeId: typeId, names: ['B-1', 'B-2', 'B-3', 'B-4'] });
  for (const u of created.json().data as { id: string }[]) units.push(u.id);
  guestId = (await call('POST', '/api/v1/guests', owner.headers, { firstName: 'Sara', lastName: 'Ali', phone: '0501112233' })).json().data.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('property stats from bookings', () => {
  it('stays an empty state for a property without bookings', async () => {
    const stats = (await call('GET', '/api/v1/properties/stats', owner.headers)).json().data as { propertyId: string; hasBookings: boolean; occupancyRate: number; revenueMonth: number }[];
    const empty = stats.find((s) => s.propertyId === emptyId)!;
    expect(empty).toMatchObject({ hasBookings: false, occupancyRate: 0, revenueMonth: 0 });
  });

  it('counts occupancy, arrivals, departures, in-house, revenue and outstanding', async () => {
    const arriving = await book(today, day(2), units[0]!); // confirmed, arrives today
    const inHouse = await book(day(-2), day(1), units[1]!, { deposit: { amount: 50000, received: { method: 'cash', reference: '' } } });
    await setStatus(inHouse.id, 'checked_in');
    const leaving = await book(day(-3), today, units[2]!);
    await setStatus(leaving.id, 'checked_out');
    const cancelled = await book(day(5), day(7), units[3]!);
    await call('POST', `${base()}/bookings/${cancelled.id}/cancel`, owner.headers, { reason: 'Changed plans', waivePenalty: true });

    const stats = (await call('GET', '/api/v1/properties/stats', owner.headers)).json().data as Record<string, unknown>[];
    const s = stats.find((x) => x.propertyId === propertyId)!;
    expect(s).toMatchObject({ units: 4, occupiedUnits: 2, occupancyRate: 0.5, arrivalsToday: 1, departuresToday: 1, inHouse: 1, hasBookings: true });
    // Money still owed: every open balance, the cancelled booking owes nothing.
    expect(s.outstanding).toBe(arriving.total + (inHouse.total - 50000) + leaving.total);
    const monthStart = `${today.slice(0, 8)}01`;
    const roomNights = nightsIn(monthStart, today, today, day(2)) + nightsIn(monthStart, today, day(-2), day(1)) + nightsIn(monthStart, today, day(-3), today);
    expect(s.revenueMonth).toBe(roomNights * 100000);

    const staff = (await call('GET', '/api/v1/properties/stats', frontOffice.headers)).json().data as Record<string, unknown>[];
    expect(staff.find((x) => x.propertyId === propertyId)).toMatchObject({ occupancyRate: 0.5, revenueMonth: null, outstanding: null });
  });

  it('works out the overview from the same bookings: revenue, occupancy, ADR and RevPAR', async () => {
    const res = await call('GET', `/api/v1/properties/overview?from=${day(-3)}&to=${today}`, owner.headers);
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    expect(data.hasData).toBe(true);
    const row = data.properties.find((p: { propertyId: string }) => p.propertyId === propertyId);
    // Nights in the window: arriving 1, in-house 3, leaving 3. Four units over four days.
    expect(row).toMatchObject({ revenue: 7 * 100000, occupancyRate: 7 / 16, adr: 100000, revpar: Math.round((7 * 100000) / 16) });
    const empty = data.properties.find((p: { propertyId: string }) => p.propertyId === emptyId);
    expect(empty).toMatchObject({ revenue: 0, occupancyRate: 0 });
    expect(data.totals).toMatchObject({ revenue: 7 * 100000, adr: 100000 });
  });
});
