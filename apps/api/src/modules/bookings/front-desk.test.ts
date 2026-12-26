import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { addDays } from '@resort/shared';
import type { BookingRecord, CalendarBar, FrontDeskData } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Booking, UnitNight } from './models';
import { heldNights, todayInZone } from './service';

let ctx: Awaited<ReturnType<typeof testApp>>;
type User = { headers: { authorization: string } };
let owner: User;
let desk: User;
let viewer: User;
let other: User;
let propertyId = '';
let guestId = '';
let friendId = '';
const units: Record<string, string> = {};
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, user: User, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const base = () => `/properties/${propertyId}`;

async function book(names: string[], from: number, to: number, over: Record<string, unknown> = {}): Promise<BookingRecord> {
  const res = await call('POST', `${base()}/bookings`, owner, { arrival: day(from), departure: day(to), guestId, units: names.map((n) => ({ unitId: units[n], ratePlanId: null, adults: 2, children: 0 })), ...over });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().data;
}
const act = (b: BookingRecord, action: 'check-in' | 'move' | 'check-out', body: unknown = {}, user = desk, line = 0) => call('POST', `${base()}/bookings/${b.id}/units/${b.units[line]!.lineId}/${action}`, user, body);
const pay = (b: BookingRecord) => call('POST', `${base()}/folios/${b.id}/payments`, desk, { parts: [{ amount: b.balance, method: 'cash' }] });
const unitStatus = async (name: string) => (await call('GET', `${base()}/units/${units[name]}`, owner)).json().data.status;
const nightsOf = (b: BookingRecord) =>
  runAsSystem(async () => (await UnitNight.find({ bookingId: new Types.ObjectId(b.id) }).lean<{ unitId: Types.ObjectId; date: string }[]>()).map((n) => `${Object.keys(units).find((k) => units[k] === String(n.unitId))} ${n.date}`).sort());

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  const org = await createOrg('Front desk');
  owner = await createUserWithRole(org.orgId, 'owner');
  desk = await createUserWithRole(org.orgId, 'front-office');
  viewer = await createUserWithRole(org.orgId, 'viewer');
  other = await createUserWithRole((await createOrg('Front desk other')).orgId, 'owner');
  propertyId = (await call('POST', '/properties', owner, { name: 'Desk Villas' })).json().data.id;
  const type = async (name: string, baseRate: number, names: string[]) => {
    const id = (await call('POST', `${base()}/unit-types`, owner, { name, category: 'room', defaultOccupancy: 2, baseRate })).json().data.id;
    for (const u of (await call('POST', `${base()}/units`, owner, { unitTypeId: id, names })).json().data as { id: string; name: string }[]) units[u.name] = u.id;
  };
  await type('Room', 100_000, Array.from({ length: 14 }, (_, i) => `R${i + 1}`));
  await type('Suite', 300_000, ['S1', 'S2']);
  const guest = async (firstName: string, phone: string) => (await call('POST', '/guests', owner, { firstName, lastName: 'Khan', phone })).json().data.id;
  guestId = await guest('Mona', '0509991111');
  friendId = await guest('Omar', '0509992222');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('nights a line holds', () => {
  const line = { unitId: 'c', arrival: '2026-03-01', departure: '2026-03-06' };
  const move = (from: string, to: string, date: string) => ({ fromUnitId: from as never, toUnitId: to as never, date, at: new Date(), by: '', reason: '' });
  const stay = { checkedInAt: null, checkedInBy: '', checkedOutAt: null, checkedOutBy: '', leftOn: null, keyNumber: '', guestIds: [], moves: [] };
  it('follows the guest from room to room and stops when they leave', () => {
    expect(heldNights(line)).toEqual([line]);
    const moved = { ...stay, moves: [move('a', 'b', '2026-03-03'), move('b', 'c', '2026-03-03')] };
    expect(heldNights(line, moved)).toEqual([{ unitId: 'a', arrival: '2026-03-01', departure: '2026-03-03' }, { unitId: 'c', arrival: '2026-03-03', departure: '2026-03-06' }]);
    expect(heldNights(line, { ...moved, leftOn: '2026-03-04' }).at(-1)).toEqual({ unitId: 'c', arrival: '2026-03-03', departure: '2026-03-04' });
    // Moved on the arrival day: the first room never had a night.
    expect(heldNights(line, { ...stay, moves: [move('a', 'c', '2026-03-01')] })).toEqual([line]);
  });
});

describe('check-in', () => {
  it('records the stay, occupies the unit and shows it in house', async () => {
    const b = await book(['R1'], 0, 2);
    expect((await call('GET', `${base()}/front-desk`, viewer)).json().data.arrivals.map((r: { bookingId: string }) => r.bookingId)).toContain(b.id);
    const res = await act(b, 'check-in', { keyNumber: 'K-12', guestIds: [friendId] });
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json().data as BookingRecord;
    expect(after.status).toBe('checked_in');
    expect(after.units[0]).toMatchObject({ lineId: b.units[0]!.lineId, stayState: 'in_house', stay: { keyNumber: 'K-12', checkedOutAt: null, guests: [{ name: 'Omar Khan' }] } });
    expect(await unitStatus('R1')).toBe('occupied');
    const board = (await call('GET', `${base()}/front-desk`, viewer)).json().data as FrontDeskData;
    expect(board.inHouse.map((r) => r.bookingId)).toContain(b.id);
    expect(board.arrivals.map((r) => r.bookingId)).not.toContain(b.id);
    expect((await act(b, 'check-in')).statusCode).toBe(409);
  });

  it('gives another free unit of the same type at the same price, and only that', async () => {
    const b = await book(['R2'], 0, 2);
    expect((await act(b, 'check-in', { unitId: units.S1 })).statusCode).toBe(422);
    expect((await act(b, 'check-in', { unitId: units.R1 })).statusCode).toBe(409);
    const res = await act(b, 'check-in', { unitId: units.R3 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ total: b.total, units: [{ unitName: 'R3' }], pricing: { units: [{ key: units.R3 }] } });
    expect(await nightsOf(b)).toEqual([`R3 ${today}`, `R3 ${day(1)}`]);
  });

  it('refuses the wrong day, a room that is still occupied, too many guests, viewers and other organizations', async () => {
    expect((await act(await book(['R4'], 1, 3), 'check-in')).statusCode).toBe(409);
    const b = await book(['R4'], 0, 1);
    expect((await act(b, 'check-in', {}, viewer)).statusCode).toBe(403);
    expect((await act(b, 'check-in', {}, other)).statusCode).toBe(404);
    const third = (await call('POST', '/guests', owner, { firstName: 'Lea', lastName: 'Roy', phone: '0509993333' })).json().data.id;
    expect((await act(b, 'check-in', { guestIds: [friendId, third] })).statusCode).toBe(422);
    await call('POST', `/guests/${third}/blacklist`, owner, { reason: 'Damaged the room' });
    expect((await act(b, 'check-in', { guestIds: [third] })).statusCode).toBe(409);
    expect((await act(b, 'check-in', { guestIds: [third], acknowledgeBlacklist: true })).statusCode).toBe(200);
    // The guest of R4 should have left today but is still in the room when the next one arrives.
    await runAsSystem(() => Booking.updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { arrival: day(-1), departure: today, 'units.0.arrival': day(-1), 'units.0.departure': today } }));
    await runAsSystem(() => UnitNight.deleteMany({ bookingId: new Types.ObjectId(b.id) }));
    await call('POST', `${base()}/bookings/${(await call('GET', `${base()}/bookings?view=`, owner)).json().data.find((x: { arrival: string; unitNames: string[] }) => x.arrival === day(1) && x.unitNames[0] === 'R4').id}/cancel`, owner, { reason: 'Test', waivePenalty: true });
    const next = await book(['R4'], 0, 2);
    const refused = await act(next, 'check-in');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toContain('has not checked out');
  });
});

describe('room move', () => {
  it('keeps past nights in the old room, the price as agreed, and later edits working', async () => {
    await book(['S1'], -2, -1); // another guest, gone before the move
    const b = await book(['R5'], -2, 2);
    expect((await act(b, 'check-in')).statusCode).toBe(200);
    const res = await act(b, 'move', { unitId: units.S1, reason: 'Air conditioning' });
    expect(res.statusCode, res.body).toBe(200);
    const moved = res.json().data as BookingRecord;
    expect(moved).toMatchObject({ total: b.total, units: [{ unitName: 'S1', stay: { moves: [{ fromUnitName: 'R5', toUnitName: 'S1', date: today, reason: 'Air conditioning' }] } }] });
    const held = [`R5 ${day(-1)}`, `R5 ${day(-2)}`, `S1 ${today}`, `S1 ${day(1)}`].sort();
    expect(await nightsOf(b)).toEqual(held);
    expect(await unitStatus('R5')).toBe('vacant_dirty');
    expect(await unitStatus('S1')).toBe('occupied');

    // Two bars on the calendar; the old room can be sold again from today.
    const bars = ((await call('GET', `${base()}/calendar?from=${day(-3)}&days=10`, viewer)).json().data.bars as CalendarBar[]).filter((x) => x.bookingId === b.id);
    expect(bars.map((x) => [x.unitId, x.arrival, x.departure, x.past])).toEqual([[units.R5, day(-2), today, true], [units.S1, today, day(2), false]]);
    await book(['R5'], 0, 1);

    // Extending must not claim those nights, and prices the extra night as the type that was sold.
    const extend = { units: [{ unitId: units.S1, ratePlanId: null, adults: 2, children: 0, arrival: day(-2), departure: day(3) }] };
    const preview = await call('POST', `${base()}/bookings/${b.id}/preview-change`, desk, extend);
    expect(preview.json().data, preview.body).toMatchObject({ changedNights: 1, conflicts: [], difference: 105_000 });
    const saved = await call('PATCH', `${base()}/bookings/${b.id}`, desk, { ...extend, confirmTotal: preview.json().data.after.grandTotal });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().data.units[0].stay.moves).toHaveLength(1);
    expect(await nightsOf(b)).toEqual([...held, `S1 ${day(2)}`].sort());
  });

  it('refuses taken units and guests who are not in house, and the change screen cannot swap an occupied room', async () => {
    const b = await book(['R6'], 0, 3);
    expect((await act(b, 'move', { unitId: units.S2 })).statusCode).toBe(409);
    await act(b, 'check-in');
    await book(['S2'], 2, 4);
    const taken = await act(b, 'move', { unitId: units.S2 });
    expect(taken.statusCode).toBe(409);
    expect(await nightsOf(b)).toHaveLength(3);
    const swap = await call('PATCH', `${base()}/bookings/${b.id}`, desk, { units: [{ unitId: units.R14, ratePlanId: null, adults: 2, children: 0 }], confirmTotal: b.total });
    expect(swap.statusCode).toBe(409);
  });
});

describe('check-out', () => {
  it('closes a paid stay, leaves the unit dirty and counts the stay for the guest', async () => {
    const b = await book(['R7'], 0, 1);
    await act(b, 'check-in');
    await pay(b);
    expect((await act(b, 'check-out')).statusCode).toBe(409); // leaves early without saying so
    const before = (await call('GET', `/guests/${guestId}`, owner)).json().data;
    const res = await act(b, 'check-out', { keepPrice: true });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ status: 'checked_out', openBalance: null, units: [{ stayState: 'checked_out' }] });
    expect(await unitStatus('R7')).toBe('vacant_dirty');
    expect(await nightsOf(b)).toEqual([]);
    expect((await call('GET', `/guests/${guestId}`, owner)).json().data).toMatchObject({ stayCount: before.stayCount + 1, totalSpend: before.totalSpend + b.total });
    await book(['R7'], 0, 1); // the freed night can be sold again
  });

  it('lets a guest leave with a balance only with the permission and a reason, logged, and still unpaid', async () => {
    const b = await book(['R8'], 0, 1);
    await act(b, 'check-in');
    expect((await act(b, 'check-out', { keepPrice: true, balanceReason: 'Company pays' }, desk)).statusCode).toBe(403);
    expect((await act(b, 'check-out', { keepPrice: true }, owner)).statusCode).toBe(422);
    const res = await act(b, 'check-out', { keepPrice: true, balanceReason: 'Company pays' }, owner);
    expect(res.json().data, res.body).toMatchObject({ status: 'checked_out', balance: b.total, openBalance: { amount: b.total, reason: 'Company pays' } });
    const unpaid = (await call('GET', `${base()}/bookings?view=unpaid`, owner)).json().data as { id: string }[];
    expect(unpaid.map((x) => x.id)).toContain(b.id);
    const log = (await call('GET', `${base()}/bookings/${b.id}/activity`, owner)).json().data as { action: string; changes: { field: string; to: unknown }[] }[];
    expect(log.find((x) => x.action === 'booking.check_out')!.changes).toEqual(expect.arrayContaining([{ field: 'left unpaid', from: null, to: b.total }, { field: 'reason', from: null, to: 'Company pays' }]));
  });

  it('handles a group unit by unit: the balance matters when the last guest leaves', async () => {
    const b = await book(['R9', 'R10'], 0, 1);
    await act(b, 'check-in', {}, desk, 0);
    const board = (await call('GET', `${base()}/front-desk`, desk)).json().data as FrontDeskData;
    expect(board.arrivals.filter((r) => r.bookingId === b.id).map((r) => r.unitName)).toEqual(['R10']);
    await act(b, 'check-in', {}, desk, 1);
    const first = await act(b, 'check-out', { keepPrice: true }, desk, 0);
    expect(first.json().data, first.body).toMatchObject({ status: 'checked_in' });
    expect((await act(b, 'check-out', { keepPrice: true }, desk, 1)).statusCode).toBe(403);
    await pay(b);
    expect((await act(b, 'check-out', { keepPrice: true }, desk, 1)).json().data.status).toBe('checked_out');
  });

  it('works for guests who were in house before stays were recorded', async () => {
    const b = await book(['R11', 'R12'], 0, 1);
    await runAsSystem(() => Booking.updateOne({ _id: new Types.ObjectId(b.id) }, { $set: { status: 'checked_in' } }));
    await pay(b);
    expect((await act(b, 'check-out', { keepPrice: true }, desk, 0)).json().data).toMatchObject({ status: 'checked_in', units: [{ stayState: 'checked_out' }, { stayState: 'in_house' }] });
    expect((await act(b, 'check-out', { keepPrice: true }, desk, 1)).json().data.status).toBe('checked_out');
  });
});

describe('two people at once', () => {
  it('gives a room to one of two guests checking in, and keeps one of two check-ins of the same guest', async () => {
    const [a, b] = [await book(['R13'], 0, 1), await book(['R14'], 0, 1)];
    const free = await act(b, 'check-in', { unitId: units.R2 }).then(async (first) => [first.statusCode, (await act(a, 'check-in', { unitId: units.R2 })).statusCode]);
    expect(free).toEqual([200, 409]);
    const same = await Promise.all([act(a, 'check-in'), act(a, 'check-in')]);
    expect(same.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });
});

describe('property settings', () => {
  it('stores the fee presets', async () => {
    const res = await call('PATCH', base(), owner, { earlyCheckInFee: { mode: 'percent_of_night', value: 5000 }, lateCheckOutFee: { mode: 'fixed', value: 15_000 } });
    expect(res.json().data, res.body).toMatchObject({ earlyCheckInFee: { mode: 'percent_of_night', value: 5000 }, lateCheckOutFee: { mode: 'fixed', value: 15_000 } });
    expect((await call('PATCH', base(), owner, { earlyCheckInFee: { mode: 'percent_of_night', value: 20_000 } })).statusCode).toBe(422);
    expect((await call('PATCH', base(), desk, { lateCheckOutFee: { mode: 'fixed', value: 0 } })).statusCode).toBe(403);
  });
});
