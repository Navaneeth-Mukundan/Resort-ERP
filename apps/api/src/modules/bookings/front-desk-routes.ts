import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { checkInSchema, checkOutSchema, daysBetween, moveRoomSchema, undoStaySchema } from '@resort/shared';
import type { FrontDeskData, FrontDeskRow } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { ok } from '../../core/envelope';
import { AppError, conflict, forbidden, invalid, notFound } from '../../core/errors';
import { withDeleted } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import { Guest } from '../guests/models';
import { Unit, UnitType } from '../properties/models';
import type { UnitDoc } from '../properties/models';
import { Booking, UnitNight } from './models';
import type { BookingLineDoc, StayDoc } from './models';
import { autoIssue } from '../billing/service';
import { CHANGED_MEANWHILE, INVOICED, loadBooking, scopeOf } from './routes';
import { actorName, assertNotBlocked, lockNights, nightPairs, releaseLock, stayStateOf, toBookingRecords, todayInZone } from './service';
import type { BookingRow, Scope } from './service';

type P = { Params: { propertyId: string } };
type PL = { Params: { propertyId: string; bookingId: string; lineId: string } };
type Unit_ = UnitDoc & { _id: Types.ObjectId };

const newStay = (over: Partial<StayDoc> = {}): StayDoc => ({ checkedInAt: null, checkedInBy: '', checkedOutAt: null, checkedOutBy: '', leftOn: null, keyNumber: '', guestIds: [], moves: [], ...over });

/** Who is expected, in house and leaving on the business day, one row per unit. */
export async function frontDeskOf(scope: Scope, today: string): Promise<FrontDeskData> {
  const bookings = await Booking.find({ propertyId: scope.propertyId, status: { $in: ['confirmed', 'checked_in'] }, arrival: { $lte: today } }).sort({ arrival: 1, confirmationNo: 1 }).lean<BookingRow[]>();
  const lines = bookings.flatMap((b) => b.units.map((l) => ({ b, l, state: stayStateOf(b, l), arrival: l.arrival ?? b.arrival, departure: l.departure ?? b.departure })));
  const ids = <T>(pick: (x: (typeof lines)[number]) => T) => [...new Map(lines.map((x) => [String(pick(x)), pick(x)])).values()];
  const [guests, units, types] = await Promise.all([
    withDeleted(Guest.find({ _id: { $in: ids((x) => x.b.guestId) } })).select('firstName lastName phone vip blacklisted').lean<{ _id: Types.ObjectId; firstName: string; lastName: string; phone: string; vip: boolean; blacklisted: boolean }[]>(),
    withDeleted(Unit.find({ _id: { $in: ids((x) => x.l.unitId) } })).select('name status unitTypeId').lean<Unit_[]>(),
    withDeleted(UnitType.find({ propertyId: scope.propertyId })).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
  ]);
  const guestOf = new Map(guests.map((g) => [String(g._id), g]));
  const unitOf = new Map(units.map((u) => [String(u._id), u]));
  const typeOf = new Map(types.map((t) => [String(t._id), t.name]));
  const row = ({ b, l, arrival, departure }: (typeof lines)[number], overdue: boolean): FrontDeskRow => {
    const g = guestOf.get(String(b.guestId));
    const u = unitOf.get(String(l.unitId));
    return {
      bookingId: String(b._id),
      lineId: String(l._id),
      confirmationNo: b.confirmationNo,
      guestId: String(b.guestId),
      guestName: g ? `${g.firstName} ${g.lastName}`.trim() : 'Deleted guest',
      guestPhone: g?.phone ?? '',
      vip: g?.vip ?? false,
      blacklisted: g?.blacklisted ?? false,
      unitId: String(l.unitId),
      unitName: u?.name ?? 'Removed unit',
      unitTypeName: u ? typeOf.get(String(u.unitTypeId)) ?? '' : '',
      unitStatus: u?.status ?? 'vacant_clean',
      arrival,
      departure,
      nights: daysBetween(arrival, departure),
      adults: l.adults,
      children: l.children,
      keyNumber: l.stay?.keyNumber ?? '',
      balance: b.balance,
      unitCount: b.units.length,
      groupName: b.groupName ?? '',
      overdue,
    };
  };
  const inHouse = lines.filter((x) => x.state === 'in_house');
  return {
    today,
    arrivals: lines.filter((x) => x.state === 'expected' && x.arrival <= today).map((x) => row(x, x.arrival < today)),
    inHouse: inHouse.map((x) => row(x, x.departure < today)),
    departures: inHouse.filter((x) => x.departure <= today).map((x) => row(x, x.departure < today)),
  };
}

/** The front desk: arrivals, in-house and departures of the day, check-in, room move and check-out, one unit at a time. */
export function frontDeskRoutes(app: FastifyInstance): void {
  const base = '/api/v1/properties/:propertyId';
  const line = `${base}/bookings/:bookingId/units/:lineId`;

  async function load(params: PL['Params']) {
    const { scope, property } = await scopeOf(params.propertyId);
    const booking = await loadBooking(scope, params.bookingId);
    const found = booking.units.find((l) => String(l._id) === params.lineId);
    if (!found) throw notFound('Unit of this booking');
    return { scope, booking, line: found, state: stayStateOf(booking, found), today: property.day.date, zone: property.timezone, departure: found.departure ?? booking.departure, arrival: found.arrival ?? booking.arrival };
  }

  /** The unit a guest is about to be given: it exists, is in service, fits the party and nobody is still in it. */
  async function roomFor(scope: Scope, unitId: Types.ObjectId, party: BookingLineDoc): Promise<Unit_> {
    const unit = await Unit.findOne({ _id: unitId, propertyId: scope.propertyId }).lean<Unit_>();
    if (!unit || unit.active === false) throw invalid({ unitId: 'This unit is not available' });
    if (unit.status === 'out_of_order') throw conflict(`${unit.name} is out of order`);
    if (party.adults > (unit.maxAdults ?? 2) || party.children > (unit.maxChildren ?? 0)) throw invalid({ unitId: `${unit.name} is too small for this party` });
    const others = await Booking.find({ propertyId: scope.propertyId, status: 'checked_in', 'units.unitId': unit._id }).lean<BookingRow[]>();
    const occupied = others.find((b) => b.units.some((l) => String(l.unitId) === String(unit._id) && String(l._id) !== String(party._id) && stayStateOf(b, l) === 'in_house'));
    if (occupied) throw conflict(`The guest of ${occupied.confirmationNo} has not checked out of ${unit.name} yet`);
    return unit;
  }

  /** Writes the booking only if nobody changed it since it was read. */
  async function save(booking: BookingRow, set: Record<string, unknown>): Promise<void> {
    const res = await Booking.updateOne({ _id: booking._id, updatedAt: booking.updatedAt }, { $set: set });
    if (res.matchedCount === 0) throw conflict(CHANGED_MEANWHILE);
  }

  /**
   * Gives a line another room from `from` on: claims the new nights, saves, then gives the old ones back. The agreed
   * price moves with the guest. If the save fails the claimed nights are released again.
   */
  async function relocate(scope: Scope, booking: BookingRow, current: BookingLineDoc, unit: Unit_, from: string, departure: string, stay: StayDoc, set: Record<string, unknown> = {}): Promise<void> {
    const nights = { arrival: from, departure, units: [{ unitId: String(unit._id) }] };
    const lockId = await lockNights(scope, booking._id, nightPairs(nights.units, from, departure));
    try {
      await assertNotBlocked(scope, nights);
      await save(booking, {
        ...set,
        units: booking.units.map((l) => (String(l._id) === String(current._id) ? { ...l, unitId: unit._id, stay } : l)),
        pricing: { ...booking.pricing, units: booking.pricing.units.map((u) => (u.key === String(current.unitId) ? { ...u, key: String(unit._id) } : u)) },
      });
    } catch (e) {
      await releaseLock(lockId);
      throw e;
    }
    await UnitNight.deleteMany({ propertyId: scope.propertyId, bookingId: booking._id, unitId: current.unitId, date: { $gte: from } });
  }

  const setUnitStatus = (scope: Scope, unitId: Types.ObjectId, status: UnitDoc['status']) => Unit.updateOne({ _id: unitId, propertyId: scope.propertyId }, { $set: { status } });
  const unitName = async (id: Types.ObjectId): Promise<string> => (await withDeleted(Unit.findOne({ _id: id })).select('name').lean<{ name: string }>())?.name ?? '';
  const audit = (scope: Scope, booking: BookingRow, action: string, changes: { field: string; from: unknown; to: unknown }[]) =>
    writeAudit({ action, entity: 'booking', entityId: String(booking._id), propertyId: String(scope.propertyId), changes: changes.filter((c) => c.to !== '' && c.to !== 0) });
  const answer = async (scope: Scope, booking: BookingRow) => ok((await toBookingRecords([await loadBooking(scope, String(booking._id))]))[0]);

  // ---- The day ---------------------------------------------------------------------------------------------------

  app.get<P>(`${base}/front-desk`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    return ok(await frontDeskOf(scope, property.day.date));
  });

  // ---- Check-in --------------------------------------------------------------------------------------------------

  app.post<PL>(`${line}/check-in`, { config: { permission: 'bookings.update' } }, async (request) => {
    const body = checkInSchema.parse(request.body ?? {});
    const { scope, booking, line: current, state, today, arrival, departure } = await load(request.params);
    if ((booking.status !== 'confirmed' && booking.status !== 'checked_in') || state !== 'expected') throw conflict('This unit is not waiting for a check-in');
    if (arrival > today) throw conflict('This stay starts on a later day. Change the arrival first.');
    if (departure <= today) throw conflict('This stay is already over. Change the dates or mark it as a no-show.');

    const guestIds = [...new Set(body.guestIds)].filter((id) => id !== String(booking.guestId)).map((id) => new Types.ObjectId(id));
    if (guestIds.length > current.adults + current.children - 1) throw invalid({ guestIds: 'That is more guests than the booking has for this unit. Change the booking first.' });
    const others = await Guest.find({ _id: { $in: guestIds } }).select('blacklisted').lean<{ blacklisted: boolean }[]>();
    if (others.length !== guestIds.length) throw invalid({ guestIds: 'Guest not found' });
    if (others.some((g) => g.blacklisted) && !body.acknowledgeBlacklist) throw new AppError('conflict', 'One of the guests is blacklisted. Confirm to check in anyway.', { guestIds: 'blacklisted' });

    const unit = await roomFor(scope, body.unitId ? new Types.ObjectId(body.unitId) : current.unitId, current);
    const changed = String(unit._id) !== String(current.unitId);
    if (changed && String(unit.unitTypeId) !== String(current.unitTypeId)) throw invalid({ unitId: 'Pick a unit of the booked type, or change the booking' });

    const by = await actorName();
    const at = new Date();
    // Nights before today stay on the booked unit when a late guest is given another one.
    const moves = changed && arrival < today ? [{ fromUnitId: current.unitId, toUnitId: unit._id, date: today, at, by, reason: '' }] : [];
    const stay = newStay({ checkedInAt: at, checkedInBy: by, checkedInOn: today, keyNumber: body.keyNumber, guestIds, moves });
    if (changed) await relocate(scope, booking, current, unit, today, departure, stay, { status: 'checked_in' });
    else await save(booking, { status: 'checked_in', units: booking.units.map((l) => (l === current ? { ...l, stay } : l)) });
    await setUnitStatus(scope, unit._id, 'occupied');
    await audit(scope, booking, 'booking.check_in', [
      { field: 'unit', from: changed ? await unitName(current.unitId) : null, to: unit.name },
      { field: 'key', from: null, to: body.keyNumber },
      { field: 'other guests', from: null, to: guestIds.length },
    ]);
    return answer(scope, booking);
  });

  // ---- Room move -------------------------------------------------------------------------------------------------

  app.post<PL>(`${line}/move`, { config: { permission: 'bookings.update' } }, async (request) => {
    const body = moveRoomSchema.parse(request.body);
    const { scope, booking, line: current, state, today, departure } = await load(request.params);
    if (state !== 'in_house') throw conflict('Only a guest who is in house can move room');
    if (departure <= today) throw conflict('This guest leaves today. Extend the stay first.');
    if (body.unitId === String(current.unitId)) throw invalid({ unitId: 'The guest is already in this unit' });
    const unit = await roomFor(scope, new Types.ObjectId(body.unitId), current);
    const stay = current.stay ?? newStay();
    const move = { fromUnitId: current.unitId, toUnitId: unit._id, date: today, at: new Date(), by: await actorName(), reason: body.reason };
    // Once one line has a stay, the others need one too: without it they would read as not arrived.
    const settled = { ...booking, units: withStays(booking) };
    await relocate(scope, settled, current, unit, today, departure, { ...stay, moves: [...stay.moves, move] });
    await setUnitStatus(scope, current.unitId, 'vacant_dirty');
    await setUnitStatus(scope, unit._id, 'occupied');
    await audit(scope, booking, 'booking.move_room', [
      { field: 'unit', from: await unitName(current.unitId), to: unit.name },
      { field: 'reason', from: null, to: body.reason },
    ]);
    return answer(scope, booking);
  });

  // ---- Check-out -------------------------------------------------------------------------------------------------

  app.post<PL>(`${line}/check-out`, { config: { permission: 'bookings.update' } }, async (request) => {
    const body = checkOutSchema.parse(request.body ?? {});
    const { scope, booking, line: current, state, today, departure } = await load(request.params);
    if (state !== 'in_house') throw conflict('This guest is not in house');
    if (departure > today && !body.keepPrice) throw conflict('The guest leaves before the departure day. Shorten the stay, or keep the agreed price.');

    const units = withStays(booking);
    const rest = units.filter((l) => String(l._id) !== String(current._id));
    const last = !rest.some((l) => l.stay && !l.stay.checkedOutAt);
    const owes = last && booking.balance > 0;
    if (owes) {
      if (!request.auth || !hasPermission(request.auth, 'bookings.checkOutUnpaid', request.params.propertyId)) throw forbidden('The balance must be paid before check-out. A manager can allow it with a reason.');
      if (body.balanceReason.length < 3) throw invalid({ balanceReason: 'Give a reason for leaving the balance open' });
    }
    const by = await actorName();
    const at = new Date();
    const over = rest.every((l) => l.stay?.checkedOutAt);
    const stay: StayDoc = { ...(current.stay ?? newStay()), checkedOutAt: at, checkedOutBy: by, leftOn: today };
    await save(booking, {
      units: units.map((l) => (String(l._id) === String(current._id) ? { ...l, stay } : l)),
      ...(over ? { status: 'checked_out' } : {}),
      ...(owes ? { openBalance: { amount: booking.balance, reason: body.balanceReason, at, by } } : {}),
    });
    // The nights the guest does not stay can be sold again.
    if (departure > today) await UnitNight.deleteMany({ propertyId: scope.propertyId, bookingId: booking._id, unitId: current.unitId, date: { $gte: today } });
    await setUnitStatus(scope, current.unitId, 'vacant_dirty');
    if (over) await Guest.updateOne({ _id: booking.guestId }, { $inc: { stayCount: 1, totalSpend: spendOf(booking) } });
    await audit(scope, booking, 'booking.check_out', [
      { field: 'unit', from: null, to: await unitName(current.unitId) },
      ...(departure > today ? [{ field: 'left early', from: departure, to: today }] : []),
      ...(owes
        ? [
            { field: 'left unpaid', from: null, to: booking.balance },
            { field: 'reason', from: null, to: body.balanceReason },
          ]
        : []),
    ]);
    if (over) await autoIssue(app, scope, booking._id);
    return answer(scope, booking);
  });

  // ---- Taking back a mistake ---------------------------------------------------------------------------------------

  // Only on the business day it was made: once the night audit has closed the day, its nights are posted.
  app.post<PL>(`${line}/undo-check-in`, { config: { permission: 'bookings.undoStay' } }, async (request) => {
    const { reason } = undoStaySchema.parse(request.body);
    const { scope, booking, line: current, state, today, zone } = await load(request.params);
    if (booking.invoiceId) throw conflict(INVOICED);
    const stay = current.stay;
    if (state !== 'in_house' || !stay?.checkedInAt || (stay.checkedInOn ?? todayInZone(zone, new Date(stay.checkedInAt))) !== today) throw conflict('Only a check-in of today can be undone');
    if (stay.moves.length > 0) throw conflict('This guest has changed room since. Move the guest or change the booking instead.');
    const units = booking.units.map((l) => (l === current ? { ...l, stay: null } : l));
    // Once nobody of the group has arrived any more, the booking waits for its arrival again.
    await save(booking, { units, ...(units.some((l) => l.stay) ? {} : { status: 'confirmed' }) });
    await setUnitStatus(scope, current.unitId, 'vacant_clean');
    await audit(scope, booking, 'booking.undo_check_in', [{ field: 'unit', from: null, to: await unitName(current.unitId) }, { field: 'reason', from: null, to: reason }]);
    return answer(scope, booking);
  });

  app.post<PL>(`${line}/undo-check-out`, { config: { permission: 'bookings.undoStay' } }, async (request) => {
    const { reason } = undoStaySchema.parse(request.body);
    const { scope, booking, line: current, state, today, departure } = await load(request.params);
    if (booking.invoiceId) throw conflict(INVOICED);
    const stay = current.stay;
    if (state !== 'checked_out' || !stay?.checkedOutAt || stay.leftOn !== today) throw conflict('Only a check-out of today can be undone');
    await roomFor(scope, current.unitId, current);
    // The nights given back at check-out are taken again, if nobody has booked them since.
    const lockId = departure > today ? await lockNights(scope, booking._id, nightPairs([{ unitId: String(current.unitId) }], today, departure)) : null;
    try {
      if (departure > today) await assertNotBlocked(scope, { arrival: today, departure, units: [{ unitId: String(current.unitId) }] });
      await save(booking, { status: 'checked_in', openBalance: null, units: booking.units.map((l) => (l === current ? { ...l, stay: { ...stay, checkedOutAt: null, checkedOutBy: '', leftOn: null } } : l)) });
    } catch (e) {
      if (lockId) await releaseLock(lockId);
      throw e;
    }
    await setUnitStatus(scope, current.unitId, 'occupied');
    if (booking.status === 'checked_out') await Guest.updateOne({ _id: booking.guestId }, { $inc: { stayCount: -1, totalSpend: -spendOf(booking) } });
    await audit(scope, booking, 'booking.undo_check_out', [{ field: 'unit', from: null, to: await unitName(current.unitId) }, { field: 'reason', from: null, to: reason }]);
    return answer(scope, booking);
  });
}

const spendOf = (b: BookingRow): number => b.total - (b.credited ?? 0);

/** Lines with a stay on every unit, for bookings that were in house before stays were recorded. Others are returned as they are. */
function withStays(booking: BookingRow): BookingLineDoc[] {
  if (booking.status !== 'checked_in' || booking.units.some((l) => l.stay)) return booking.units;
  return booking.units.map((l) => ({ ...l, stay: newStay() }));
}
