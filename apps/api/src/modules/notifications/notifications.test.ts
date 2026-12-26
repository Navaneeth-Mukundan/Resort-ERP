import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@resort/shared';
import type { BookingRecord, NotificationList, NotificationPreferences } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { todayInZone } from '../bookings/service';
import { Property } from '../identity/models';
import { remindUnpaidDeposits } from './service';

type User = Awaited<ReturnType<typeof createUserWithRole>>;
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let desk: User;
let viewer: User;
let other: User;
let base: string;
let unitId: string;
let guestId: string;
let categoryId: string;
const today = todayInZone('Asia/Dubai');
const call = (user: User, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) => ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: Awaited<ReturnType<typeof call>>, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const bell = async (user: User) => data<NotificationList>(await call(user, 'GET', '/me/notifications'));
const kinds = async (user: User) => (await bell(user)).items.map((n) => n.kind);
const mailsTo = (user: User, text: string) => ctx.mailer.outbox.filter((m) => m.to === user.email && `${m.subject} ${m.text}`.includes(text));
const book = async (user: User, from: number, extra: object = {}) => data<BookingRecord>(await call(user, 'POST', `${base}/bookings`, { guestId, arrival: addDays(today, from), departure: addDays(today, from + 1), units: [{ unitId, ratePlanId: null, adults: 1, children: 0 }], source: 'direct', ...extra }), 201);

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const { orgId } = await createOrg('Bell');
  owner = await createUserWithRole(orgId, 'owner');
  desk = await createUserWithRole(orgId, 'front-office');
  viewer = await createUserWithRole(orgId, 'viewer');
  other = await createUserWithRole((await createOrg('Other')).orgId, 'owner');
  const id = data<{ id: string }>(await call(owner, 'POST', '/properties', { name: 'Bell Villas' }), 201).id;
  base = `/properties/${id}`;
  await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
  const typeId = data<{ id: string }>(await call(owner, 'POST', `${base}/unit-types`, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  unitId = data<{ id: string }[]>(await call(owner, 'POST', `${base}/units`, { names: ['V1'], unitTypeId: typeId }), 201)[0]!.id;
  guestId = data<{ id: string }>(await call(owner, 'POST', '/guests', { firstName: 'Mona', lastName: 'Aziz' }), 201).id;
  categoryId = data<{ id: string }[]>(await call(owner, 'GET', `${base}/expense-categories`))[0]!.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('notifications', () => {
  it('a cancelled booking is told to the others, once, with a mail', async () => {
    const b = await book(desk, 5);
    data(await call(desk, 'POST', `${base}/bookings/${b.id}/cancel`, { reason: 'Plans changed', waivePenalty: false, settlement: 'refund' }));
    const list = await bell(owner);
    expect(list.items[0]).toMatchObject({ kind: 'booking_cancelled', read: false, path: `bookings/${b.id}`, data: { number: b.confirmationNo, guest: 'Mona Aziz' } });
    expect(list.unread).toBe(1);
    expect(mailsTo(owner, b.confirmationNo)).toHaveLength(1);
    // Who did it knows already; the other organization hears nothing.
    expect(await kinds(desk)).toEqual([]);
    expect(await kinds(other)).toEqual([]);
  });

  it('marks one or all as read, only its own', async () => {
    const [first] = (await bell(owner)).items;
    data(await call(desk, 'POST', '/me/notifications/read', { ids: [first!.id] }));
    expect((await bell(owner)).unread).toBe(1);
    data(await call(owner, 'POST', '/me/notifications/read', { ids: [first!.id] }));
    expect(await bell(owner)).toMatchObject({ unread: 0, items: [{ read: true }] });
    expect((await call(owner, 'POST', '/me/notifications/read', { ids: ['x'] })).statusCode).toBe(422);
  });

  it('an expense above the limit goes to approvers, again when it is handed in again, and mail follows the preference', async () => {
    const put = (user: User, email: object) => call(user, 'PUT', '/me/notification-preferences', { email });
    expect(data<NotificationPreferences>(await call(viewer, 'GET', '/me/notification-preferences')).email).not.toHaveProperty('expense_approval');
    expect(data<NotificationPreferences>(await put(owner, { expense_approval: false })).email).toMatchObject({ expense_approval: false, booking_cancelled: true });
    expect((await put(owner, { gossip: false })).statusCode).toBe(422);
    data(await call(owner, 'PUT', `${base}/expense-settings`, { approvalThreshold: 5_000 }));
    const e = data<{ id: string; number: string; updatedAt: string }>(await call(desk, 'POST', `${base}/expenses`, { date: today, categoryId, amount: 9_000 }), 201);
    expect((await bell(owner)).items[0]).toMatchObject({ kind: 'expense_approval', path: `expenses?expense=${e.id}`, data: { number: e.number, amount: 9_000 } });
    expect(mailsTo(owner, e.number)).toHaveLength(0);
    expect(await kinds(desk)).not.toContain('expense_approval');
    const rejected = data<{ updatedAt: string }>(await call(owner, 'POST', `${base}/expenses/${e.id}/decision`, { decision: 'reject', updatedAt: e.updatedAt, reason: 'No receipt' }));
    const before = (await kinds(owner)).length;
    data(await call(desk, 'PATCH', `${base}/expenses/${e.id}`, { updatedAt: rejected.updatedAt, notes: 'Receipt follows' }));
    expect((await kinds(owner)).length).toBe(before + 1);
    data(await call(owner, 'POST', '/me/notifications/read', {}));
    expect((await bell(owner)).unread).toBe(0);
  });

  it('an arrival whose deposit is short is told once a day, from eight in the morning', async () => {
    const b = await book(owner, 1, { deposit: { amount: 40_000, received: null } });
    const paid = await book(owner, 0, { deposit: { amount: 40_000, received: { method: 'cash', reference: '' } } });
    const at = (time: string) => new Date(`${today}T${time}:00+04:00`);
    const count = async () => (await bell(desk)).items.filter((n) => n.kind === 'deposit_unpaid');
    await remindUnpaidDeposits(ctx.app, at('07:50'));
    expect(await count()).toEqual([]);
    await Promise.all([remindUnpaidDeposits(ctx.app, at('08:00')), remindUnpaidDeposits(ctx.app, at('08:00'))]);
    await remindUnpaidDeposits(ctx.app, at('08:10'));
    expect(await count()).toEqual([expect.objectContaining({ data: expect.objectContaining({ number: b.confirmationNo, amount: 40_000 }) })]);
    expect(mailsTo(desk, b.confirmationNo)).toHaveLength(1);
    expect(mailsTo(desk, paid.confirmationNo)).toHaveLength(0);
  });
});
