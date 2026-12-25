import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG_BYTES, connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;
let owner: { headers: { authorization: string } };
let gm: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
  owner = await createUserWithRole(A.orgId, 'owner');
  gm = await createUserWithRole(A.orgId, 'general-manager');
  frontOffice = await createUserWithRole(A.orgId, 'front-office');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: { authorization: string }, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });

async function draft(name: string, headers = owner.headers) {
  const res = await call('POST', '/api/v1/properties', headers, { name, type: 'villa_compound' });
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string; slug: string; code: string; status: string };
}

describe('creating and editing', () => {
  it('starts a draft with a generated slug and code, and keeps them unique', async () => {
    const one = await draft('Palm Retreat');
    const two = await draft('Palm Retreat');
    expect(one).toMatchObject({ slug: 'palm-retreat', code: 'PR', status: 'draft' });
    expect(two.slug).toBe('palm-retreat-2');
    expect(two.code).not.toBe(one.code);
  });

  it('lets owner and general manager create, and nobody else', async () => {
    expect((await call('POST', '/api/v1/properties', gm.headers, { name: 'GM Place' })).statusCode).toBe(201);
    expect((await call('POST', '/api/v1/properties', frontOffice.headers, { name: 'Nope Place' })).statusCode).toBe(403);
  });

  it('refuses creation to a manager limited to one property', async () => {
    const limited = await createUserWithRole(A.orgId, 'general-manager', { propertyId: A.propertyA });
    expect((await call('POST', '/api/v1/properties', limited.headers, { name: 'Sneaky' })).statusCode).toBe(403);
  });

  it('saves each wizard step and records the audit trail', async () => {
    const p = await draft('Step Saver');
    const res = await call('PATCH', `/api/v1/properties/${p.id}`, owner.headers, {
      address: { city: 'Abu Dhabi' },
      location: 'Saadiyat Island',
      checkInTime: '15:00',
      setupStep: 'hours',
      taxProfile: { vatRegistered: true, trn: '100123456700003' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      location: 'Saadiyat Island',
      checkInTime: '15:00',
      setupStep: 'hours',
      address: { city: 'Abu Dhabi', emirate: 'abu_dhabi' },
      taxProfile: { vatRegistered: true, trn: '100123456700003' },
    });
    const audit = await call('GET', `/api/v1/audit-logs?filter[entityId]=${p.id}`, owner.headers);
    expect(audit.json().data.map((e: { action: string }) => e.action)).toContain('property.update');
  });

  it('validates input and rejects a duplicate slug', async () => {
    const a = await draft('Dup One');
    const b = await draft('Dup Two');
    expect((await call('PATCH', `/api/v1/properties/${a.id}`, owner.headers, { checkInTime: '25:00' })).statusCode).toBe(422);
    expect((await call('PATCH', `/api/v1/properties/${a.id}`, owner.headers, { taxProfile: { trn: '123' } })).statusCode).toBe(422);
    const clash = await call('PATCH', `/api/v1/properties/${b.id}`, owner.headers, { slug: a.slug });
    expect(clash.statusCode).toBe(409);
  });

  it('does not let a draft be opened through a plain edit', async () => {
    const p = await draft('Sneaky Open');
    expect((await call('PATCH', `/api/v1/properties/${p.id}`, owner.headers, { status: 'active' })).statusCode).toBe(422);
  });
});

describe('finishing setup', () => {
  it('lists what is missing, then opens the property once units exist', async () => {
    const p = await draft('Finishing Touch');
    const early = await call('POST', `/api/v1/properties/${p.id}/activate`, owner.headers);
    expect(early.statusCode).toBe(422);
    expect(Object.keys(early.json().error.fields)).toEqual(expect.arrayContaining(['location', 'unitTypes', 'units']));

    await call('PATCH', `/api/v1/properties/${p.id}`, owner.headers, { location: 'Yas Island' });
    const type = await call('POST', `/api/v1/properties/${p.id}/unit-types`, owner.headers, {
      name: 'Garden Villa',
      category: 'villa',
      defaultOccupancy: 4,
      baseRate: 150000,
    });
    expect(type.statusCode).toBe(201);
    const typeId = type.json().data.id;
    const units = await call('POST', `/api/v1/properties/${p.id}/units`, owner.headers, { unitTypeId: typeId, names: ['V1', 'V2', 'V2', ' V3 '] });
    expect(units.statusCode).toBe(201);
    expect(units.json().data.map((u: { name: string }) => u.name)).toEqual(['V1', 'V2', 'V3']);

    const done = await call('POST', `/api/v1/properties/${p.id}/activate`, owner.headers);
    expect(done.statusCode).toBe(200);
    expect(done.json().data).toMatchObject({ status: 'active', unitCount: 3, unitTypeCount: 1 });
  });

  it('rejects duplicate unit names and deleting a type that has units', async () => {
    const p = await draft('Unit Rules');
    const t = (await call('POST', `/api/v1/properties/${p.id}/unit-types`, owner.headers, { name: 'Room', category: 'room', defaultOccupancy: 2, baseRate: 0 })).json().data;
    await call('POST', `/api/v1/properties/${p.id}/units`, owner.headers, { unitTypeId: t.id, names: ['101'] });
    expect((await call('POST', `/api/v1/properties/${p.id}/units`, owner.headers, { unitTypeId: t.id, names: ['101'] })).statusCode).toBe(422);
    expect((await call('DELETE', `/api/v1/properties/${p.id}/unit-types/${t.id}`, owner.headers)).statusCode).toBe(409);
  });

  it('deletes only drafts', async () => {
    const p = await draft('Throwaway');
    expect((await call('DELETE', `/api/v1/properties/${p.id}`, owner.headers)).statusCode).toBe(204);
    expect((await call('GET', `/api/v1/properties/${p.id}`, owner.headers)).statusCode).toBe(404);
  });
});

describe('visibility and isolation', () => {
  it('hides drafts from people who cannot finish them', async () => {
    const p = await draft('Hidden Draft');
    const asStaff = await call('GET', '/api/v1/properties', frontOffice.headers);
    expect(asStaff.json().data.map((x: { id: string }) => x.id)).not.toContain(p.id);
    expect((await call('GET', `/api/v1/properties/${p.id}`, frontOffice.headers)).statusCode).toBe(404);
    const asOwner = await call('GET', '/api/v1/properties', owner.headers);
    expect(asOwner.json().data.map((x: { id: string }) => x.id)).toContain(p.id);
  });

  it('never shows another organization\'s properties', async () => {
    const other = await createUserWithRole(B.orgId, 'owner');
    const theirs = await draft('Bravo Resort', other.headers);
    expect((await call('GET', `/api/v1/properties/${theirs.id}`, owner.headers)).statusCode).toBe(404);
    expect((await call('PATCH', `/api/v1/properties/${theirs.id}`, owner.headers, { name: 'Hijacked' })).statusCode).toBe(404);
    const list = await call('GET', '/api/v1/properties', owner.headers);
    expect(list.json().data.map((x: { id: string }) => x.id)).not.toContain(theirs.id);
  });

  it('limits a property-scoped user to their own property', async () => {
    const mine = await draft('Scoped Mine');
    const other = await draft('Scoped Other');
    for (const p of [mine, other]) {
      await call('PATCH', `/api/v1/properties/${p.id}`, owner.headers, { location: 'X' });
      const t = (await call('POST', `/api/v1/properties/${p.id}/unit-types`, owner.headers, { name: 'R', category: 'room', defaultOccupancy: 2, baseRate: 0 })).json().data;
      await call('POST', `/api/v1/properties/${p.id}/units`, owner.headers, { unitTypeId: t.id, names: ['1'] });
      await call('POST', `/api/v1/properties/${p.id}/activate`, owner.headers);
    }
    const scoped = await createUserWithRole(A.orgId, 'front-office', { propertyId: mine.id });
    const list = (await call('GET', '/api/v1/properties', scoped.headers)).json().data;
    expect(list.map((x: { id: string }) => x.id)).toEqual([mine.id]);
    expect((await call('GET', `/api/v1/properties/${other.id}`, scoped.headers)).statusCode).toBe(403);
    expect((await call('GET', `/api/v1/properties/${other.id}/units`, scoped.headers)).statusCode).toBe(403);
  });
});

describe('photos', () => {
  it('uploads, reorders and removes photos; the first is the cover', async () => {
    const p = await draft('Photo Place');
    const send = async () => {
      const form = multipartBody([{ name: 'file', filename: 'a.png', type: 'image/png', data: PNG_BYTES }]);
      return ctx.app.inject({ method: 'POST', url: `/api/v1/properties/${p.id}/photos`, headers: { ...owner.headers, ...form.headers }, payload: form.payload });
    };
    const first = await send();
    expect(first.statusCode).toBe(200);
    const second = await send();
    const photos = second.json().data.photos as { id: string; isCover: boolean; url: string }[];
    expect(photos).toHaveLength(2);
    expect(photos[0]?.isCover).toBe(true);
    expect(photos[0]?.url).toContain('/api/v1/files/');

    const reordered = await call('PUT', `/api/v1/properties/${p.id}/photos`, owner.headers, { photoIds: [photos[1]!.id, photos[0]!.id] });
    expect(reordered.json().data.photos[0].id).toBe(photos[1]!.id);
    expect((await call('PUT', `/api/v1/properties/${p.id}/photos`, owner.headers, { photoIds: [photos[1]!.id] })).statusCode).toBe(422);

    const removed = await call('DELETE', `/api/v1/properties/${p.id}/photos/${photos[1]!.id}`, owner.headers);
    expect(removed.json().data.photos).toHaveLength(1);
  });

  it('refuses photo uploads from staff without the manage permission', async () => {
    const p = await draft('No Photos');
    const form = multipartBody([{ name: 'file', filename: 'a.png', type: 'image/png', data: PNG_BYTES }]);
    const res = await ctx.app.inject({ method: 'POST', url: `/api/v1/properties/${p.id}/photos`, headers: { ...frontOffice.headers, ...form.headers }, payload: form.payload });
    expect(res.statusCode).toBe(403);
  });
});

describe('stats and overview', () => {
  it('shows the empty state for properties without bookings, and hides money from non-financial roles', async () => {
    const asOwner = (await call('GET', '/api/v1/properties/stats', owner.headers)).json().data as Record<string, unknown>[];
    expect(asOwner.length).toBeGreaterThan(0);
    for (const s of asOwner) expect(s).toMatchObject({ arrivalsToday: 0, departuresToday: 0, occupancyRate: 0, revenueMonth: 0, outstanding: 0, hasBookings: false });
    const asStaff = (await call('GET', '/api/v1/properties/stats', frontOffice.headers)).json().data as Record<string, unknown>[];
    for (const s of asStaff) expect(s).toMatchObject({ revenueMonth: null, outstanding: null });
  });

  it('serves the overview to financial roles only, with one row per active property', async () => {
    const res = await call('GET', '/api/v1/properties/overview', owner.headers);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.hasData).toBe(false);
    expect(data.totals).toMatchObject({ revenue: 0, profit: 0, adr: 0, revpar: 0 });
    expect(data.properties.length).toBeGreaterThan(0);
    expect((await call('GET', '/api/v1/properties/overview', frontOffice.headers)).statusCode).toBe(403);
    expect((await call('GET', '/api/v1/properties/overview?from=nonsense', owner.headers)).statusCode).toBe(422);
  });
});

describe('organization', () => {
  it('lets the owner edit legal details and refuses a general manager', async () => {
    const res = await call('PATCH', '/api/v1/organization', owner.headers, { legalName: 'Alpha Hospitality LLC', trn: '100123456700003' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ legalName: 'Alpha Hospitality LLC', currency: 'AED' });
    expect((await call('PATCH', '/api/v1/organization', gm.headers, { legalName: 'x' })).statusCode).toBe(403);
    expect((await call('GET', '/api/v1/organization', frontOffice.headers)).statusCode).toBe(200);
  });
});
