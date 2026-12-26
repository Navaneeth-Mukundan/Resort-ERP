import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { todayInZone } from './service';

let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: { headers: { authorization: string } };
let viewer: { headers: { authorization: string } };
let other: { headers: { authorization: string } };
let propertyId = '';
let guestId = '';
const units: string[] = [];
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/api/v1/properties/${propertyId}`;
const line = (unitId: string, extra: Record<string, unknown> = {}) => ({ unitId, ratePlanId: null, adults: 2, children: 0, ...extra });

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Calendar');
  const org2 = await createOrg('Calendar other');
  owner = await createUserWithRole(org.orgId, 'owner');
  viewer = await createUserWithRole(org.orgId, 'viewer');
  other = await createUserWithRole(org2.orgId, 'owner');
  propertyId = (await call('POST', '/api/v1/properties', owner.headers, { name: 'Tape Villas' })).json().data.id;
  const typeId = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100000 })).json().data.id;
  const created = await call('POST', `${base()}/units`, owner.headers, { unitTypeId: typeId, names: ['V-10', 'V-2', 'V-1'] });
  for (const u of created.json().data as { id: string }[]) units.push(u.id);
  guestId = (await call('POST', '/api/v1/guests', owner.headers, { firstName: 'Mona', lastName: 'Khan', phone: '0509998877' })).json().data.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('reservations calendar data', () => {
  it('returns units by type in natural order, one bar per unit stay, and blocks', async () => {
    const group = await call('POST', `${base()}/bookings`, owner.headers, {
      arrival: day(1), departure: day(5), guestId, groupName: 'Khan family',
      units: [line(units[0]!), line(units[1]!, { arrival: day(2), departure: day(4) })],
    });
    expect(group.statusCode, group.body).toBe(201);
    const later = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(40), departure: day(42), guestId, units: [line(units[2]!)] });
    expect(later.statusCode).toBe(201);
    const cancelled = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(6), departure: day(8), guestId, units: [line(units[2]!)] });
    await call('POST', `${base()}/bookings/${cancelled.json().data.id}/cancel`, owner.headers, { reason: 'Changed plans', waivePenalty: true });
    expect((await call('POST', `${base()}/units/${units[2]}/blocks`, owner.headers, { from: day(10), to: day(12), reason: 'Repaint' })).statusCode).toBe(201);

    const res = await call('GET', `${base()}/calendar?from=${today}&days=14`, viewer.headers);
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ from: today, days: 14, today, weekendDays: [5, 6] });
    expect(data.types).toHaveLength(1);
    expect(data.types[0].units.map((u: { name: string }) => u.name)).toEqual(['V-1', 'V-2', 'V-10']);
    // Two bars for the group (own dates), nothing for the cancelled or far-away bookings.
    expect(data.bars.map((b: { unitId: string; arrival: string; departure: string; nights: number }) => [b.unitId, b.arrival, b.departure, b.nights]).sort()).toEqual(
      [[units[0], day(1), day(5), 4], [units[1], day(2), day(4), 2]].sort(),
    );
    expect(data.bars[0]).toMatchObject({ guestName: 'Mona Khan', status: 'confirmed', unitCount: 2, groupName: 'Khan family' });
    expect(data.blocks).toEqual([expect.objectContaining({ unitId: units[2], from: day(10), to: day(12), reason: 'Repaint' })]);

    const far = (await call('GET', `${base()}/calendar?from=${day(38)}&days=7`, owner.headers)).json().data;
    expect(far.bars).toHaveLength(1);
    expect(far.blocks).toHaveLength(0);

    // A guest leaving on the first day is still there that morning, and the property's own weekend is used.
    await call('PATCH', base(), owner.headers, { weekendDays: [6, 0] });
    const leaving = (await call('GET', `${base()}/calendar?from=${day(42)}&days=7`, owner.headers)).json().data;
    expect(leaving.bars).toHaveLength(1);
    expect(leaving.weekendDays).toEqual([6, 0]);
  });

  it('checks the window and the tenant', async () => {
    expect((await call('GET', `${base()}/calendar?days=500`, owner.headers)).statusCode).toBe(422);
    expect((await call('GET', `${base()}/calendar?from=soon`, owner.headers)).statusCode).toBe(422);
    expect((await call('GET', `${base()}/calendar`, other.headers)).statusCode).toBe(404);
  });
});
