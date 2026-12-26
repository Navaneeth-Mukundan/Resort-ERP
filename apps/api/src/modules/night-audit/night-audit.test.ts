import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { addDays } from '@resort/shared';
import type { BookingRecord, BusinessDay, FolioRecord, FrontDeskData, NightAuditPreview, NightAuditRecord } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { AuditLog } from '../audit/model';
import { Booking, UnitNight } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import { startOfDay } from '../billing/service';
import { Property } from '../identity/models';
import { NightAudit } from './models';
import { remindOpenDays } from './service';

type User = { headers: { authorization: string }; userId: string; email: string };
let ctx: Awaited<ReturnType<typeof testApp>>;
let orgId = '';
let owner: User;
let desk: User;
let viewer: User;
let other: User;
let guestId = '';
let typeCount = 0;
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, user: User, payload?: unknown) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, ...(payload === undefined ? {} : { payload: payload as object }) });
const data = <T>(res: { statusCode: number; body: string; json(): { data: T } }, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};

/** A property of its own per test, because closing a day changes what "today" is there. */
async function property(name: string) {
  const id = data<{ id: string }>(await call('POST', '/properties', owner, { name }), 201).id;
  await runAsSystem(() => Property.updateOne({ _id: id }, { $set: { status: 'active' } }));
  const base = `/properties/${id}`;
  typeCount += 1;
  const unitTypeId = data<{ id: string }>(await call('POST', `${base}/unit-types`, owner, { name: `Room ${typeCount}`, category: 'room', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  const units = data<{ id: string }[]>(await call('POST', `${base}/units`, owner, { unitTypeId, names: ['A', 'B', 'C', 'D', 'E'] }), 201).map((u) => u.id);
  const book = async (unit: number[], from: number, to: number, over: object = {}) =>
    data<BookingRecord>(await call('POST', `${base}/bookings`, owner, { arrival: day(from), departure: day(to), guestId, units: unit.map((i) => ({ unitId: units[i], ratePlanId: null, adults: 2, children: 0 })), ...over }), 201);
  return {
    id,
    base,
    book,
    act: (b: BookingRecord, action: string, body: unknown = {}, user = owner, line = 0) => call('POST', `${base}/bookings/${b.id}/units/${b.units[line]!.lineId}/${action}`, user, body),
    preview: async (user = owner) => data<NightAuditPreview>(await call('GET', `${base}/night-audit`, user)),
    close: (date: string, noShows: string[] = [], user = desk) => call('POST', `${base}/night-audit/close`, user, { date, noShows }),
    businessDay: async () => data<BusinessDay>(await call('GET', `${base}/business-day`, owner)),
    /** As if the night audit had closed the day before `date`, at the end of it. */
    openOn: (date: string) =>
      runAsSystem(() =>
        NightAudit.create({ orgId: new Types.ObjectId(orgId), propertyId: new Types.ObjectId(id), date: addDays(date, -1), startedAt: new Date(), closedAt: startOfDay(date, 'Asia/Dubai'), closedBy: 'Test', totals: {} as never }),
      ),
  };
}

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  orgId = (await createOrg('Audit')).orgId;
  owner = await createUserWithRole(orgId, 'owner');
  desk = await createUserWithRole(orgId, 'front-office');
  viewer = await createUserWithRole(orgId, 'viewer');
  other = await createUserWithRole((await createOrg('Audit other')).orgId, 'owner');
  guestId = data<{ id: string }>(await call('POST', '/guests', owner, { firstName: 'Mona', lastName: 'Khan', phone: '0509991111' }), 201).id;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('closing the business day', () => {
  it('lists what is open, posts the nights, marks no-shows, stores the totals and rolls the date', async () => {
    const p = await property('Close Villas');
    // Two nights at AED 1,000 less 10%.
    const staying = await p.book([0], 0, 2, { discount: { type: 'percent', value: 1000, reason: 'Loyal' }, extras: [{ name: 'Transfer', quantity: 1, unitPrice: 20_000, mode: 'per_stay' }], deposit: { amount: 50_000, received: { method: 'cash', reference: '' } } });
    data(await p.act(staying, 'check-in'));
    const noShow = await p.book([1], 0, 3);
    const late = await p.book([2], 0, 1);
    const left = await p.book([3], 0, 1);
    data(await p.act(left, 'check-in'));
    data(await p.act(left, 'check-out', { keepPrice: true, balanceReason: 'Pays later' }));

    const before = await p.preview();
    expect(before).toMatchObject({ day: { date: today, started: false, calendarDay: today }, canClose: true, lastClosed: null, overstays: [] });
    expect(before.arrivals.map((a) => [a.bookingId, a.noShowFee]).sort()).toEqual([[noShow.id, 105_000], [late.id, 105_000]].sort());
    expect(before.unbalanced.map((f) => f.id)).toEqual([left.id]);
    expect(before.charges).toEqual([expect.objectContaining({ bookingId: staying.id, unitName: 'A', guestName: 'Mona Khan', date: today, amount: 90_000 })]);

    const closed = data<NightAuditRecord>(await p.close(today, [noShow.id], owner));
    expect(closed).toMatchObject({ date: today, closedBy: 'owner user' });
    expect(closed.totals).toEqual({
      soldNights: 2, // the guest in house and the late one; the no-show and the guest who left gave theirs back
      availableNights: 5,
      inHouseUnits: 1,
      inHouseGuests: 2,
      arrivals: 2,
      departures: 1,
      noShows: 1,
      notArrived: 1,
      unbalanced: 2, // the guest who left and the no-show fee
      postedNights: 1,
      money: { roomRevenue: 90_000 + 100_000 + 100_000, otherRevenue: 20_000 + 100_000, credits: 0, posted: 90_000, received: 50_000, refunded: 0, outstanding: staying.total - 50_000 + left.total + 105_000 },
    });
    expect(data<BookingRecord>(await call('GET', `${p.base}/bookings/${noShow.id}`, owner))).toMatchObject({ status: 'no_show', balance: 105_000 });
    expect(await runAsSystem(() => UnitNight.countDocuments({ bookingId: new Types.ObjectId(noShow.id) }))).toBe(0);

    // The date has rolled: "today" is the next day everywhere at the front desk.
    expect(await p.businessDay()).toMatchObject({ date: day(1), started: true, calendarDay: today, overdue: false });
    const front = data<FrontDeskData>(await call('GET', `${p.base}/front-desk`, desk));
    expect(front.today).toBe(day(1));
    expect(front.arrivals).toEqual([expect.objectContaining({ bookingId: late.id, overdue: true })]);

    const folio = data<FolioRecord>(await call('GET', `${p.base}/folios/${staying.id}`, desk));
    expect(folio).toMatchObject({ posted: { nights: 1, amount: 90_000 }, balance: staying.total - 50_000 });

    const log = await runAsSystem(() => AuditLog.findOne({ action: 'night_audit.close', propertyId: new Types.ObjectId(p.id) }).lean());
    expect(String(log!.actorId)).toBe(owner.userId);
    expect(log!.changes).toContainEqual(expect.objectContaining({ field: 'business date', from: today, to: day(1) }));
  });

  it('closes a date once, whatever arrives at the same moment', async () => {
    const p = await property('Twice Villas');
    const b = await p.book([0], 0, 2);
    data(await p.act(b, 'check-in'));
    const answers = await Promise.all(Array.from({ length: 6 }, () => p.close(today)));
    expect(answers.map((r) => r.statusCode).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    expect((await p.close(today)).statusCode).toBe(409);
    // Tomorrow has not begun, so it cannot be closed either.
    expect((await p.preview()).canClose).toBe(false);
    expect((await p.close(day(1))).statusCode).toBe(409);
    expect(await runAsSystem(() => NightAudit.countDocuments({ propertyId: new Types.ObjectId(p.id) }))).toBe(1);
    expect(await runAsSystem(() => AuditLog.countDocuments({ action: 'night_audit.close', propertyId: new Types.ObjectId(p.id) }))).toBe(1);
    expect((await p.businessDay()).date).toBe(day(1));
  });

  it('catches up day by day and posts every night exactly once', async () => {
    const p = await property('Late Villas');
    await p.openOn(day(-2));
    const b = await p.book([0], -2, 1);
    data(await p.act(b, 'check-in'));
    expect((await p.businessDay()).overdue).toBe(true);
    for (const n of [-2, -1, 0]) {
      const r = data<NightAuditRecord>(await p.close(day(n), [], owner));
      expect(r.totals).toMatchObject({ postedNights: 1, soldNights: 1, arrivals: n === -2 ? 1 : 0, money: { posted: 100_000 } });
    }
    expect(data<FolioRecord>(await call('GET', `${p.base}/folios/${b.id}`, desk)).posted).toEqual({ nights: 3, amount: 300_000 });
    const list = await call('GET', `${p.base}/night-audits`, viewer);
    expect(list.json().meta.total).toBe(4);
    expect(list.json().data[0]).toMatchObject({ date: today, totals: { postedNights: 1, money: null } });
  });

  it('leaves the day open when a no-show is refused, and takes over a close that stopped half way', async () => {
    const p = await property('Broken Villas');
    const group = await p.book([0, 1], 0, 2);
    data(await p.act(group, 'check-in'));
    // Part of the group is in house, so it cannot be a no-show.
    expect((await p.preview()).arrivals).toEqual([expect.objectContaining({ bookingId: group.id, noShowFee: null, unitNames: ['B'] })]);
    expect((await p.close(today, [group.id])).statusCode).toBe(422);
    expect((await p.businessDay()).date).toBe(today);

    const stuck = (startedAt: Date) => runAsSystem(() => NightAudit.create({ orgId: new Types.ObjectId(orgId), propertyId: new Types.ObjectId(p.id), date: today, startedAt }));
    const running = await stuck(new Date());
    expect((await p.close(today)).statusCode).toBe(409);
    await runAsSystem(() => NightAudit.updateOne({ _id: running._id }, { $set: { startedAt: new Date(Date.now() - 5 * 60_000) } }));
    expect(data<NightAuditRecord>(await p.close(today)).totals.postedNights).toBe(1);
  });

  it('is for the front desk and managers of the property only, and hides money from the rest', async () => {
    const p = await property('Private Villas');
    expect((await p.close(today, [], viewer)).statusCode).toBe(403);
    expect((await p.close(today, [], other)).statusCode).toBe(404);
    expect((await call('GET', `${p.base}/night-audit`, other)).statusCode).toBe(404);
    expect((await call('POST', `${p.base}/night-audit/close`, owner, { date: today, force: true })).statusCode).toBe(422);
    expect((await p.preview(desk)).totals.money).toBeNull();
    expect((await p.preview(owner)).totals.money).not.toBeNull();
  });
});

describe('what "today" means after a close', () => {
  it('undoes check-in and check-out only on the business day they were made', async () => {
    const p = await property('Undo Villas');
    const [a, b] = [await p.book([0], 0, 3), await p.book([1], 0, 3)];
    data(await p.act(a, 'check-in'));
    data(await p.act(b, 'check-in'));
    data(await p.act(b, 'undo-check-in', { reason: 'Wrong guest' }));
    data(await p.act(b, 'check-in'));
    data(await p.close(today));
    // Still the same calendar day, but the day is closed.
    expect((await p.act(a, 'undo-check-in', { reason: 'Wrong guest' })).statusCode).toBe(409);
    data(await p.act(b, 'check-out', { keepPrice: true, balanceReason: 'Pays later' }));
    const back = data<BookingRecord>(await p.act(b, 'undo-check-out', { reason: 'Wrong room' }));
    expect(back.units[0]!.stay).toMatchObject({ checkedInOn: today, leftOn: null });
  });

  it('keeps the day open past midnight: a walk-in still arrives on the business day', async () => {
    const p = await property('Midnight Villas');
    await p.openOn(day(-1));
    const walkIn = await p.book([0], -1, 1);
    const back = data<BookingRecord>(await p.act(walkIn, 'check-in'));
    expect(back.units[0]!.stay!.checkedInOn).toBe(day(-1));
    // Checked in by the clock today, on yesterday's business day: it can be undone until that day is closed.
    data(await p.act(walkIn, 'undo-check-in', { reason: 'Wrong guest' }));
    // Tomorrow's arrival by the business day has to wait for the audit.
    expect((await p.act(await p.book([1], 0, 1), 'check-in')).statusCode).toBe(409);
  });
});

describe('reminder', () => {
  it('emails the people who can close once, from two in the night after', async () => {
    const p = await property('Reminder Villas');
    await runAsSystem(() => NightAudit.updateMany({ propertyId: { $ne: new Types.ObjectId(p.id) } }, { $set: { remindedAt: new Date() } }));
    await p.openOn(today);
    const at = (time: string) => new Date(`${day(1)}T${time}:00+04:00`);
    const mails = () => ctx.mailer.outbox.filter((m) => m.text.includes('Reminder Villas'));
    expect(await remindOpenDays(ctx.app, at('01:55'))).toBe(0);
    // Two servers at the same moment still send one mail to each person who may close the day.
    await Promise.all([remindOpenDays(ctx.app, at('02:00')), remindOpenDays(ctx.app, at('02:00'))]);
    await remindOpenDays(ctx.app, at('02:10'));
    expect(mails().map((m) => m.to).sort()).toEqual([desk.email, owner.email].sort());
    expect(mails()[0]!.text).toContain('/front-desk/night-audit');
    expect(mails()[0]!.subject).toBe(`Reminder Villas: ${today} is still open`);
  });
});

describe('no-shows sent twice', () => {
  it('are marked once', async () => {
    const p = await property('Double Villas');
    const b = await p.book([0], 0, 2);
    expect(data<NightAuditRecord>(await p.close(today, [b.id, b.id])).totals.noShows).toBe(1);
    expect(await runAsSystem(() => Booking.countDocuments({ _id: new Types.ObjectId(b.id), status: 'no_show' }))).toBe(1);
  });
});
