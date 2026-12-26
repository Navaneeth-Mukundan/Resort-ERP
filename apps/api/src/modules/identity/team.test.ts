import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MemberRecord, RoleRecord } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { Membership } from './models';

type User = Awaited<ReturnType<typeof createUserWithRole>>;
let ctx: Awaited<ReturnType<typeof testApp>>;
let orgId: string;
let owner: User;
let manager: User;
let city: string;
let beach: string;
const call = (user: User, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) => ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
type Res = Awaited<ReturnType<typeof call>>;
const data = <T>(res: Res, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const makeRole = async (name: string, permissions: string[]) => data<RoleRecord>(await call(owner, 'POST', '/roles', { name, permissions }), 201);
const team = async (property = city, user = owner) => data<{ members: MemberRecord[]; invites: { email: string; roleName: string | null }[] }>(await call(user, 'GET', `/properties/${property}/members`));
const memberOf = async (user: User, property = city) => (await team(property)).members.find((m) => m.userId === user.userId)!;

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  ({ orgId } = await createOrg('Team'));
  owner = await createUserWithRole(orgId, 'owner');
  city = data<{ id: string }>(await call(owner, 'POST', '/properties', { name: 'City Hotel' }), 201).id;
  beach = data<{ id: string }>(await call(owner, 'POST', '/properties', { name: 'Beach Hotel' }), 201).id;
  manager = await createUserWithRole(orgId, 'general-manager', { propertyId: city });
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('custom roles', () => {
  it('give exactly the chosen permissions, and a change counts at once', async () => {
    const role = await makeRole('Night desk', ['bookings.view']);
    expect(role.permissions.sort()).toEqual(['bookings.view', 'properties.view']);
    const person = await createUserWithRole(orgId, role.id, { propertyId: city });
    expect((await call(person, 'GET', `/properties/${city}/bookings`)).statusCode).toBe(200);
    expect((await call(person, 'GET', `/properties/${beach}/bookings`)).statusCode).toBe(403);
    expect((await call(person, 'GET', '/guests')).statusCode).toBe(403);
    data(await call(owner, 'PUT', `/roles/${role.id}`, { name: 'Night desk', permissions: ['bookings.view', 'guests.view'] }));
    expect((await call(person, 'GET', '/guests')).statusCode).toBe(200);
  });

  it('are for owners of the whole organization only', async () => {
    const role = await makeRole('Private', ['units.view']);
    const cityOwner = await createUserWithRole(orgId, 'owner', { propertyId: city });
    for (const user of [manager, cityOwner]) {
      expect((await call(user, 'POST', '/roles', { name: 'Mine', permissions: ['units.view'] })).statusCode).toBe(403);
      expect((await call(user, 'PUT', `/roles/${role.id}`, { name: 'Mine', permissions: ['units.view'] })).statusCode).toBe(403);
      expect((await call(user, 'DELETE', `/roles/${role.id}`)).statusCode).toBe(403);
    }
  });

  it('refuse unknown keys, keys only an owner may hold, and a name twice', async () => {
    expect((await call(owner, 'POST', '/roles', { name: 'X1', permissions: ['everything'] })).statusCode).toBe(422);
    expect((await call(owner, 'POST', '/roles', { name: 'X2', permissions: ['org.manage'] })).statusCode).toBe(422);
    await makeRole('Twice', ['units.view']);
    expect((await call(owner, 'POST', '/roles', { name: 'twice', permissions: ['units.view'] })).json().error.fields).toHaveProperty('name');
  });

  it('stay while people have them, and mean nothing in another organization', async () => {
    const role = await makeRole('Used', ['units.view']);
    const person = await createUserWithRole(orgId, role.id, { propertyId: city });
    expect(data<RoleRecord[]>(await call(owner, 'GET', '/roles')).find((r) => r.id === role.id)).toMatchObject({ name: 'Used', uses: 1 });
    expect((await call(owner, 'DELETE', `/roles/${role.id}`)).statusCode).toBe(409);
    data(await call(owner, 'DELETE', `/properties/${city}/members/${(await memberOf(person)).id}`));
    data(await call(owner, 'DELETE', `/roles/${role.id}`));

    const other = await createOrg('Elsewhere');
    const kept = await makeRole('Everything here', ['bookings.view', 'guests.view']);
    const stranger = await createUserWithRole(other.orgId, kept.id);
    expect((await call(stranger, 'GET', '/guests')).statusCode).toBe(403);
  });
});

describe('members', () => {
  it('lists people of the property and of the whole organization, with who may be changed', async () => {
    const desk = await createUserWithRole(orgId, 'front-office', { propertyId: city });
    const elsewhere = await createUserWithRole(orgId, 'front-office', { propertyId: beach });
    const seen = (await team(city, manager)).members;
    expect(seen.find((m) => m.userId === desk.userId)).toMatchObject({ role: 'front-office', roleName: null, propertyId: city, editable: true, isYou: false });
    expect(seen.find((m) => m.userId === owner.userId)).toMatchObject({ propertyId: null, editable: false });
    expect(seen.find((m) => m.userId === manager.userId)).toMatchObject({ isYou: true, editable: false });
    expect(seen.some((m) => m.userId === elsewhere.userId)).toBe(false);
    expect((await call(desk, 'GET', `/properties/${city}/members`)).statusCode).toBe(403);
    expect((await call(manager, 'GET', `/properties/${beach}/members`)).statusCode).toBe(403);
  });

  it('changes a role, writes it down, and the person gets the new access', async () => {
    const person = await createUserWithRole(orgId, 'viewer', { propertyId: city });
    const role = await makeRole('Cashier', ['payments.record', 'payments.view']);
    const m = await memberOf(person);
    data(await call(owner, 'PATCH', `/properties/${city}/members/${m.id}`, { role: role.id }));
    expect(await memberOf(person)).toMatchObject({ role: role.id, roleName: 'Cashier' });
    const audit = await runAsSystem(() => AuditLog.findOne({ action: 'member.role', entityId: person.userId }).lean());
    expect(audit?.changes).toEqual([{ field: 'role', from: 'viewer', to: 'Cashier' }]);
  });

  it('nobody raises anyone above themselves, changes themselves or someone above them', async () => {
    const desk = await createUserWithRole(orgId, 'front-office', { propertyId: city });
    const path = async (u: User) => `/properties/${city}/members/${(await memberOf(u)).id}`;
    expect((await call(manager, 'PATCH', await path(desk), { role: 'owner' })).statusCode).toBe(403);
    expect((await call(manager, 'PATCH', await path(manager), { role: 'viewer' })).statusCode).toBe(403);
    expect((await call(manager, 'PATCH', await path(owner), { role: 'viewer' })).statusCode).toBe(403);
    expect((await call(manager, 'DELETE', await path(owner))).statusCode).toBe(403);
    expect((await call(owner, 'DELETE', await path(owner))).statusCode).toBe(403);
    expect((await call(manager, 'PATCH', await path(desk), { role: 'nobody' })).statusCode).toBe(422);
    // A manager of one property cannot touch somebody who works at all of them.
    const everywhere = await createUserWithRole(orgId, 'viewer');
    expect((await call(manager, 'PATCH', await path(everywhere), { role: 'front-office' })).statusCode).toBe(403);
  });

  it('removes a person, whose sign-in here ends', async () => {
    const desk = await createUserWithRole(orgId, 'front-office', { propertyId: city });
    data(await call(manager, 'DELETE', `/properties/${city}/members/${(await memberOf(desk)).id}`));
    expect((await call(desk, 'GET', `/properties/${city}/bookings`)).statusCode).toBe(403);
  });

  it('two owners who take each other out leave one', async () => {
    const org = await createOrg('Duel');
    const a = await createUserWithRole(org.orgId, 'owner');
    const b = await createUserWithRole(org.orgId, 'owner');
    const p = data<{ id: string }>(await call(a, 'POST', '/properties', { name: 'Duel Inn' }), 201).id;
    const list = data<{ members: MemberRecord[] }>(await call(a, 'GET', `/properties/${p}/members`)).members;
    const idOf = (u: User) => list.find((m) => m.userId === u.userId)!.id;
    await Promise.all([call(a, 'DELETE', `/properties/${p}/members/${idOf(b)}`), call(b, 'DELETE', `/properties/${p}/members/${idOf(a)}`)]);
    expect(await runAsSystem(() => Membership.countDocuments({ orgId: org.orgId, role: 'owner' }))).toBeGreaterThan(0);
  });

  it('invites to a custom role, shown by name', async () => {
    const role = await makeRole('Spa desk', ['bookings.view']);
    const res = await call(owner, 'POST', '/invites', { email: 'spa@example.test', role: role.id, propertyId: city });
    expect(res.statusCode, res.body).toBe(201);
    expect((await team()).invites).toEqual([expect.objectContaining({ email: 'spa@example.test', roleName: 'Spa desk' })]);
    expect((await call(manager, 'POST', '/invites', { email: 'x@example.test', role: 'owner', propertyId: city })).statusCode).toBe(403);
  });
});

describe('what a property offers', () => {
  it('policies and options are saved, and what is switched off is refused', async () => {
    const saved = data<{ policies: Record<string, string>; options: { paymentMethods: string[] } }>(await call(owner, 'PATCH', `/properties/${city}`, { policies: { pets: 'No pets' }, options: { paymentMethods: ['card'], bookingSources: ['direct', 'website'] } }));
    expect(saved.policies.pets).toBe('No pets');
    expect(saved.options.paymentMethods).toEqual(['card']);
    expect((await call(owner, 'PATCH', `/properties/${city}`, { options: { paymentMethods: [] } })).statusCode).toBe(422);
    expect((await call(owner, 'PATCH', `/properties/${city}`, { options: { paymentMethods: ['shells'] } })).statusCode).toBe(422);
    const typeId = data<{ id: string }>(await call(owner, 'POST', `/properties/${city}/unit-types`, { name: 'Room', category: 'room', defaultOccupancy: 2, baseRate: 50_000 }), 201).id;
    const unitId = data<{ id: string }[]>(await call(owner, 'POST', `/properties/${city}/units`, { names: ['1'], unitTypeId: typeId }), 201)[0]!.id;
    const guestId = data<{ id: string }>(await call(owner, 'POST', '/guests', { firstName: 'Option', lastName: 'Guest' }), 201).id;
    const book = (extra: object) => call(owner, 'POST', `/properties/${city}/bookings`, { guestId, arrival: '2031-01-10', departure: '2031-01-12', units: [{ unitId, ratePlanId: null, adults: 1, children: 0 }], ...extra });
    expect((await book({ source: 'agent' })).json().error.fields).toHaveProperty('source');
    expect((await book({ source: 'direct', deposit: { amount: 100, received: { method: 'cash' } } })).json().error.fields).toHaveProperty(['deposit.received.method']);
    const b = data<{ id: string }>(await book({ source: 'direct' }), 201);
    expect((await call(owner, 'POST', `/properties/${city}/folios/${b.id}/payments`, { parts: [{ amount: 100, method: 'cash' }] })).body).toContain('switched off');
  });
});
