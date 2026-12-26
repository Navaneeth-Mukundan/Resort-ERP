/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped JSON responses */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Unit } from '../properties/models';
import { todayInZone } from './service';

/**
 * Regression tests for the booking review: price and policy snapshots, collectable cancellation fees, protected
 * units, disabled rate plans and group bookings. Each one was written to fail before the fix.
 */
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };
let propertyId = '';
let typeId = '';
let planId = '';
let guestId = '';
const units: { id: string; name: string }[] = [];

type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/api/v1/properties/${propertyId}`;
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);

const line = (unitId: string, extra: Record<string, unknown> = {}) => ({ unitId, ratePlanId: planId, adults: 2, children: 0, ...extra });
const book = async (arrival: string, departure: string, unitIds: string[], extra: Record<string, unknown> = {}) => {
  const res = await call('POST', `${base()}/bookings`, owner.headers, { arrival, departure, guestId, source: 'direct', units: unitIds.map((u) => line(u)), ...extra });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().data as Record<string, any>;
};
const patch = (id: string, body: Record<string, unknown>) => call('PATCH', `${base()}/bookings/${id}`, owner.headers, body);
const get = async (id: string) => (await call('GET', `${base()}/bookings/${id}`, owner.headers)).json().data as Record<string, any>;
const setPlan = (body: Record<string, unknown>) => call('PATCH', `${base()}/rate-plans/${planId}`, owner.headers, body);

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Fixes');
  owner = await createUserWithRole(org.orgId, 'owner');
  frontOffice = await createUserWithRole(org.orgId, 'front-office');
  propertyId = (await call('POST', '/api/v1/properties', owner.headers, { name: 'Fix Beach Villas' })).json().data.id;
  typeId = (await call('POST', `${base()}/unit-types`, owner.headers, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100000 })).json().data.id;
  const created = await call('POST', `${base()}/units`, owner.headers, { unitTypeId: typeId, names: ['F-1', 'F-2', 'F-3', 'F-4', 'F-5', 'F-6', 'F-7', 'F-8'] });
  for (const u of created.json().data as { id: string; name: string }[]) units.push({ id: u.id, name: u.name });
  planId = (
    await call('POST', `${base()}/rate-plans`, owner.headers, {
      name: 'Standard',
      unitTypeId: typeId,
      baseRate: 100000,
      weekendRate: null,
      weekendDays: [5, 6],
      seasonalOverrides: [],
      minStay: 1,
      maxStay: 30,
      extraAdult: 20000,
      extraChild: 10000,
      mealPlan: 'breakfast',
      cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 },
      active: true,
    })
  ).json().data.id;
  guestId = (await call('POST', '/api/v1/guests', owner.headers, { firstName: 'Noor', lastName: 'Saeed', phone: '0507654321' })).json().data.id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('1. price and policy are a snapshot', () => {
  it('does not re-price or change the policy when only notes change', async () => {
    const b = await book(day(100), day(103), [units[0]!.id]);
    expect(b.total).toBe(315000);
    await setPlan({ baseRate: 150000, cancellation: { policy: 'strict', freeUntilDays: 14, penaltyNights: 2 } });
    const res = await patch(b.id, { notes: 'Late arrival', specialRequests: 'Extra pillows' });
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json().data;
    expect(after.total).toBe(315000);
    expect(after.pricing.grandTotal).toBe(315000);
    expect(after.terms).toEqual({ policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 });
    expect(after.notes).toBe('Late arrival');
    expect(after.specialRequests).toBe('Extra pillows');
    // Sending the same dates and units again is not a change either.
    const same = await patch(b.id, { arrival: day(100), departure: day(103), units: [{ unitId: units[0]!.id, ratePlanId: planId, adults: 2, children: 0 }], notes: 'Same stay' });
    expect(same.statusCode, same.body).toBe(200);
    expect(same.json().data.total).toBe(315000);
    await setPlan({ baseRate: 100000, cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 } });
  });

  it('re-prices only the new nights and keeps the original policy unless asked', async () => {
    const b = await book(day(110), day(112), [units[0]!.id]);
    expect(b.total).toBe(210000);
    await setPlan({ baseRate: 150000, cancellation: { policy: 'strict', freeUntilDays: 14, penaltyNights: 2 } });
    const preview = await call('POST', `${base()}/bookings/${b.id}/preview-change`, owner.headers, { departure: day(113) });
    expect(preview.statusCode, preview.body).toBe(200);
    const p = preview.json().data;
    // Two kept nights at 1,000 each, one new night at the current 1,500, plus VAT.
    expect(p.before.grandTotal).toBe(210000);
    expect(p.after.grandTotal).toBe(Math.round((100000 * 2 + 150000) * 1.05));
    expect(p.difference).toBe(p.after.grandTotal - 210000);
    expect(p.changedNights).toBe(1);
    expect(p.termsBefore).toEqual({ policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 });
    expect(p.termsCurrent).toEqual({ policy: 'strict', freeUntilDays: 14, penaltyNights: 2 });
    expect(p.termsAfter).toEqual(p.termsBefore);

    const applied = await call('POST', `${base()}/bookings/${b.id}/preview-change`, owner.headers, { departure: day(113), applyCurrentPolicy: true });
    expect(applied.json().data.termsAfter).toEqual({ policy: 'strict', freeUntilDays: 14, penaltyNights: 2 });

    // The change needs the guest or staff to confirm the new total.
    const unconfirmed = await patch(b.id, { departure: day(113) });
    expect(unconfirmed.statusCode).toBe(409);
    const wrong = await patch(b.id, { departure: day(113), confirmTotal: 1 });
    expect(wrong.statusCode).toBe(409);
    const saved = await patch(b.id, { departure: day(113), confirmTotal: p.after.grandTotal });
    expect(saved.statusCode, saved.body).toBe(200);
    const record = saved.json().data;
    expect(record.total).toBe(p.after.grandTotal);
    expect(record.terms.policy).toBe('moderate');
    expect(record.pricing.units[0].nights.map((n: { rate: number }) => n.rate)).toEqual([100000, 100000, 150000]);

    const switched = await patch(b.id, { departure: day(114), applyCurrentPolicy: true, confirmTotal: Math.round((100000 * 2 + 150000 * 2) * 1.05) });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(switched.json().data.terms).toEqual({ policy: 'strict', freeUntilDays: 14, penaltyNights: 2 });
    await setPlan({ baseRate: 100000, cancellation: { policy: 'moderate', freeUntilDays: 3, penaltyNights: 1 } });
  });

  it('stores the plan terms and tax rules on the booking', async () => {
    const b = await book(day(120), day(122), [units[1]!.id]);
    expect(b.units[0].planSnapshot).toMatchObject({ name: 'Standard', mealPlan: 'breakfast', cancellation: { policy: 'moderate' } });
    expect(b.taxRules.map((t: { name: string }) => t.name)).toContain('VAT');
  });
});

describe('2. cancellation fees can be collected', () => {
  it('charges the first night price and its taxes, not the average', async () => {
    // Night one costs 2,000, the next two 1,000 each: average 1,333.33.
    await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: typeId, from: day(1), to: day(1), rate: 200000 });
    const b = await book(day(1), day(4), [units[2]!.id]);
    const preview = await call('GET', `${base()}/bookings/${b.id}/cancellation-preview`, owner.headers);
    expect(preview.json().data.charge).toBe(210000);
    const done = await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Guest changed plans' });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().data.cancellation.penalty).toBe(210000);
    expect(done.json().data.balance).toBe(210000);
    await call('PUT', `${base()}/rate-calendar`, owner.headers, { unitTypeId: typeId, from: day(1), to: day(1), rate: null });
  });

  it('keeps the folio open: payments work, it stays unpaid and closes at zero', async () => {
    const b = await book(day(1), day(3), [units[3]!.id]);
    const cancelled = await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Changed plans' });
    expect(cancelled.json().data.balance).toBe(105000);
    const unpaid = async () => ((await call('GET', `${base()}/bookings?view=unpaid&pageSize=100`, owner.headers)).json().data as { id: string }[]).map((x) => x.id);
    expect(await unpaid()).toContain(b.id);
    const counts = (await call('GET', `${base()}/bookings/views`, owner.headers)).json().data.counts;
    expect(counts.unpaid).toBeGreaterThan(0);

    const part = await call('POST', `${base()}/folios/${b.id}/payments`, owner.headers, { parts: [{ amount: 50000, method: 'cash' }] });
    expect(part.statusCode, part.body).toBe(201);
    expect(part.json().data.balance).toBe(55000);
    expect(await unpaid()).toContain(b.id);
    expect((await call('POST', `${base()}/folios/${b.id}/payments`, owner.headers, { parts: [{ amount: 60000, method: 'cash' }] })).statusCode).toBe(409);
    const rest = await call('POST', `${base()}/folios/${b.id}/payments`, owner.headers, { parts: [{ amount: 55000, method: 'cash' }] });
    expect(rest.json().data.balance).toBe(0);
    expect(await unpaid()).not.toContain(b.id);
  });

  it('writes a fee off only with the permission and a reason', async () => {
    const b = await book(day(1), day(3), [units[4]!.id]);
    await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Changed plans' });
    expect((await call('POST', `${base()}/bookings/${b.id}/write-off`, frontOffice.headers, { reason: 'Goodwill gesture' })).statusCode).toBe(403);
    expect((await call('POST', `${base()}/bookings/${b.id}/write-off`, owner.headers, { reason: '' })).statusCode).toBe(422);
    const res = await call('POST', `${base()}/bookings/${b.id}/write-off`, owner.headers, { reason: 'Goodwill gesture' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.balance).toBe(0);
    expect(res.json().data.writeOff).toMatchObject({ amount: 105000, reason: 'Goodwill gesture' });
    const unpaid = ((await call('GET', `${base()}/bookings?view=unpaid&pageSize=100`, owner.headers)).json().data as { id: string }[]).map((x) => x.id);
    expect(unpaid).not.toContain(b.id);
    // A booking that is not closed has nothing to write off.
    const open = await book(day(160), day(162), [units[3]!.id]);
    expect((await call('POST', `${base()}/bookings/${open.id}/write-off`, owner.headers, { reason: 'Not allowed here' })).statusCode).toBe(409);
  });
});

describe('3. units with future bookings are protected', () => {
  it('blocks deactivate, bulk deactivate and delete, and lists the bookings to move', async () => {
    const b = await book(day(170), day(172), [units[4]!.id]);
    const off = await call('PATCH', `${base()}/units/${units[4]!.id}`, owner.headers, { active: false });
    expect(off.statusCode).toBe(409);
    expect(off.json().error.message).toMatch(/move/i);
    expect(off.json().error.details.bookings[0]).toMatchObject({ id: b.id, confirmationNo: b.confirmationNo, arrival: day(170), departure: day(172) });
    expect((await call('DELETE', `${base()}/units/${units[4]!.id}`, owner.headers)).statusCode).toBe(409);
    const bulk = await call('POST', `${base()}/units/bulk-update`, owner.headers, { ids: [units[4]!.id, units[5]!.id], active: false });
    expect(bulk.statusCode).toBe(409);
    expect((await call('GET', `${base()}/units/${units[5]!.id}`, owner.headers)).json().data.active).toBe(true);
    // Once the booking is cancelled the unit is free to retire.
    await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Moved elsewhere', waivePenalty: true });
    expect((await call('PATCH', `${base()}/units/${units[4]!.id}`, owner.headers, { active: false })).statusCode).toBe(200);
    await call('PATCH', `${base()}/units/${units[4]!.id}`, owner.headers, { active: true });
  });

  it('still lets staff edit existing bookings on an inactive unit', async () => {
    const b = await book(day(180), day(182), [units[5]!.id]);
    await runAsSystem(() => Unit.updateOne({ _id: units[5]!.id }, { $set: { active: false } }));
    const notes = await patch(b.id, { notes: 'Still fine' });
    expect(notes.statusCode, notes.body).toBe(200);
    const longer = await call('POST', `${base()}/bookings/${b.id}/preview-change`, owner.headers, { departure: day(183) });
    expect(longer.statusCode, longer.body).toBe(200);
    const saved = await patch(b.id, { departure: day(183), confirmTotal: longer.json().data.after.grandTotal });
    expect(saved.statusCode, saved.body).toBe(200);
    // A new booking cannot use it.
    const fresh = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(200), departure: day(201), guestId, units: [line(units[5]!.id)] });
    expect(fresh.statusCode).toBe(422);
    await runAsSystem(() => Unit.updateOne({ _id: units[5]!.id }, { $set: { active: true } }));
  });
});

describe('4. a disabled rate plan does not lock its bookings', () => {
  it('keeps existing bookings working but hides the plan from new ones', async () => {
    const extra = (await call('POST', `${base()}/rate-plans`, owner.headers, {
      name: 'Promo', unitTypeId: typeId, baseRate: 80000, weekendRate: null, weekendDays: [5, 6], seasonalOverrides: [], minStay: 1, maxStay: 30,
      extraAdult: 0, extraChild: 0, mealPlan: 'room_only', cancellation: { policy: 'flexible', freeUntilDays: 1, penaltyNights: 1 }, active: true,
    })).json().data.id as string;
    const b = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(210), departure: day(212), guestId, units: [{ unitId: units[6]!.id, ratePlanId: extra, adults: 2, children: 0 }] });
    expect(b.statusCode, b.body).toBe(201);
    const id = b.json().data.id as string;
    expect((await call('PATCH', `${base()}/rate-plans/${extra}`, owner.headers, { active: false })).statusCode).toBe(200);

    const record = await get(id);
    expect(record.units[0].ratePlanName).toBe('Promo');
    expect((await patch(id, { notes: 'Works' })).statusCode).toBe(200);
    const preview = await call('POST', `${base()}/bookings/${id}/preview-change`, owner.headers, { departure: day(213) });
    expect(preview.statusCode, preview.body).toBe(200);
    // The extra night is priced from the plan terms the booking kept.
    expect(preview.json().data.after.units[0].nights.map((n: { rate: number }) => n.rate)).toEqual([80000, 80000, 80000]);
    const saved = await patch(id, { departure: day(213), confirmTotal: preview.json().data.after.grandTotal });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await call('GET', `${base()}/bookings/${id}/cancellation-preview`, owner.headers)).statusCode).toBe(200);

    const again = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(220), departure: day(221), guestId, units: [{ unitId: units[6]!.id, ratePlanId: extra, adults: 2, children: 0 }] });
    expect(again.statusCode).toBe(422);
    const avail = await call('GET', `${base()}/availability?arrival=${day(220)}&departure=${day(221)}`, owner.headers);
    expect(avail.json().data.types[0].plans.map((p: { name: string }) => p.name)).toEqual(['Standard']);
  });
});

describe('5. group bookings', () => {
  it('gives each unit its own dates and locks only those nights', async () => {
    const res = await call('POST', `${base()}/bookings`, owner.headers, {
      arrival: day(230), departure: day(235), guestId, groupName: 'Hassan wedding',
      units: [line(units[0]!.id), line(units[1]!.id, { arrival: day(231), departure: day(234) })],
    });
    expect(res.statusCode, res.body).toBe(201);
    const g = res.json().data;
    expect(g.arrival).toBe(day(230));
    expect(g.departure).toBe(day(235));
    expect(g.units.map((u: { arrival: string; departure: string }) => [u.arrival, u.departure])).toEqual([[day(230), day(235)], [day(231), day(234)]]);
    // 5 nights + 3 nights at 1,000 each, with extra 0, plus VAT.
    expect(g.total).toBe(Math.round(800000 * 1.05));
    // The second unit is free on the edges of its own stay.
    const free = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(230), departure: day(231), guestId, units: [line(units[1]!.id)] });
    expect(free.statusCode, free.body).toBe(201);
    const taken = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(232), departure: day(233), guestId, units: [line(units[1]!.id)] });
    expect(taken.statusCode).toBe(409);
  });

  it('adds and removes a unit from the Change screen, with availability and re-pricing', async () => {
    const g = await book(day(240), day(243), [units[0]!.id, units[1]!.id]);
    await book(day(241), day(242), [units[2]!.id]);
    const units2 = (extra: unknown[]) => [line(units[0]!.id), line(units[1]!.id), ...(extra as object[])];
    // Adding a unit that is taken is a conflict in the preview and in the save.
    const busy = await call('POST', `${base()}/bookings/${g.id}/preview-change`, owner.headers, { units: units2([line(units[2]!.id)]) });
    expect(busy.json().data.conflicts.map((c: { unitName: string }) => c.unitName)).toEqual(['F-3']);
    expect((await patch(g.id, { units: units2([line(units[2]!.id)]), confirmTotal: 1 })).statusCode).toBe(409);
    // A free unit, arriving a day later, is priced for its own nights only.
    const add = await call('POST', `${base()}/bookings/${g.id}/preview-change`, owner.headers, { units: units2([line(units[3]!.id, { arrival: day(241), departure: day(243) })]) });
    expect(add.statusCode, add.body).toBe(200);
    expect(add.json().data.after.grandTotal).toBe(Math.round(800000 * 1.05));
    expect(add.json().data.before.grandTotal).toBe(Math.round(600000 * 1.05));
    const saved = await patch(g.id, { units: units2([line(units[3]!.id, { arrival: day(241), departure: day(243) })]), confirmTotal: add.json().data.after.grandTotal });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().data.units).toHaveLength(3);
    // The kept units keep their snapshot nights and the new nights are held.
    const clash = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(241), departure: day(242), guestId, units: [line(units[3]!.id)] });
    expect(clash.statusCode).toBe(409);
    // Removing a unit gives its nights back.
    const removed = await patch(g.id, { units: [line(units[0]!.id), line(units[1]!.id)], confirmTotal: Math.round(600000 * 1.05) });
    expect(removed.statusCode, removed.body).toBe(200);
    const freed = await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(241), departure: day(242), guestId, units: [line(units[3]!.id)] });
    expect(freed.statusCode, freed.body).toBe(201);
    expect((await patch(g.id, { units: [] })).statusCode).toBe(422);
  });

  it('rejects fields it does not support instead of ignoring them', async () => {
    const b = await book(day(250), day(252), [units[7]!.id]);
    expect((await patch(b.id, { colour: 'red' })).statusCode).toBe(422);
    expect((await patch(b.id, { units: [{ ...line(units[7]!.id), floor: 3 }] })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/bookings`, owner.headers, { arrival: day(260), departure: day(261), guestId, units: [line(units[7]!.id)], vip: true })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/bookings/quote`, owner.headers, { arrival: day(260), departure: day(261), units: [line(units[7]!.id)], guestId })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/bookings/${b.id}/cancel`, owner.headers, { reason: 'Because', refund: true })).statusCode).toBe(422);
    expect((await call('POST', `${base()}/folios/${b.id}/payments`, owner.headers, { parts: [{ amount: 100, method: 'cash', note: 'x' }] })).statusCode).toBe(422);
  });
});
