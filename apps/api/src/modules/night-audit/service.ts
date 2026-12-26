import { Types } from 'mongoose';
import { ROLES, addDays, netRevenue, roleHasPermission } from '@resort/shared';
import type { BusinessDay, CloseDayInput, DayTotals, FrontDeskData, MissingArrival, NightAuditPreview, NightAuditRecord, NightCharge, Role } from '@resort/shared';
import type { FastifyInstance } from 'fastify';
import { conflict, invalid } from '../../core/errors';
import { runAsSystem } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { cashBetween, startOfDay, unbalanced } from '../billing/service';
import { frontDeskOf } from '../bookings/front-desk-routes';
import { dailyMetrics, outstandingTotal, todayCounts } from '../bookings/metrics';
import { Booking } from '../bookings/models';
import { cancellationFor, closeBooking } from '../bookings/routes';
import { actor, isDuplicateKey } from '../bookings/service';
import type { BookingRow, PropertyInfo, Scope } from '../bookings/service';
import { Membership, Property, User } from '../identity/models';
import { nightAuditMail } from '../mail/templates';
import { businessDay, lastClosed } from './business-day';
import { NightAudit } from './models';
import type { NightAuditDoc } from './models';

type FullTotals = NonNullable<NightAuditDoc['totals']>;
type AuditRow = NightAuditDoc & { _id: Types.ObjectId };

const ALREADY = 'This business day is already closed, or someone is closing it now';
/** A close that stopped half way (for example a restart) can be taken over after this long. */
const STALE_MS = 2 * 60_000;

/** Room nights up to `date` of the guests in house that no audit has posted yet, at the agreed price before tax. */
async function chargesFor(scope: Scope, date: string, inHouse: FrontDeskData['inHouse']): Promise<NightCharge[]> {
  const ids = [...new Set(inHouse.map((r) => r.bookingId))];
  const [bookings, audits] = await Promise.all([
    Booking.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }).select('pricing taxRules').lean<Pick<BookingRow, '_id' | 'pricing' | 'taxRules'>[]>(),
    NightAudit.find({ propertyId: scope.propertyId, closedAt: { $ne: null }, 'charges.bookingId': { $in: ids } }).select('charges').lean<Pick<NightAuditDoc, 'charges'>[]>(),
  ]);
  const posted = new Set(audits.flatMap((a) => a.charges.map((c) => `${c.lineId}:${c.date}`)));
  const nights = new Map(bookings.map((b) => [String(b._id), netRevenue(b.pricing, b.taxRules).nights]));
  return inHouse.flatMap(({ bookingId, lineId, confirmationNo, guestName, unitName, unitId }) =>
    (nights.get(bookingId) ?? [])
      .filter((n) => n.key === unitId && n.date <= date && !posted.has(`${lineId}:${n.date}`))
      .map((n) => ({ bookingId, lineId, confirmationNo, guestName, unitName, date: n.date, amount: n.amount })),
  );
}

/** Bookings expected by now that have not arrived, one row per booking. */
async function missingArrivals(date: string, arrivals: FrontDeskData['arrivals']): Promise<MissingArrival[]> {
  const byBooking = new Map<string, FrontDeskData['arrivals']>();
  for (const r of arrivals) byBooking.set(r.bookingId, [...(byBooking.get(r.bookingId) ?? []), r]);
  const bookings = await Booking.find({ _id: { $in: [...byBooking.keys()].map((id) => new Types.ObjectId(id)) } }).lean<BookingRow[]>();
  const row = new Map(bookings.map((b) => [String(b._id), b]));
  return [...byBooking].flatMap(([bookingId, lines]): MissingArrival[] => {
    const b = row.get(bookingId);
    if (!b) return [];
    const open = b.status === 'confirmed' && !b.invoiceId;
    return [{ bookingId, confirmationNo: b.confirmationNo, guestName: lines[0]!.guestName, unitNames: lines.map((l) => l.unitName), arrival: b.arrival, departure: b.departure, noShowFee: open ? cancellationFor(b, date, true).charge : null }];
  });
}

/** The state of the business day at `at`: everything the audit checks, posts and counts. */
async function dayState(scope: Scope, property: PropertyInfo, at: Date) {
  const { date } = property.day;
  const [desk, before] = await Promise.all([frontDeskOf(scope, date), lastClosed(scope.propertyId)]);
  const since = before?.closedAt ?? startOfDay(date, property.timezone);
  const [charges, arrivals, open, counts, [metrics], cash, outstanding, noShows] = await Promise.all([
    chargesFor(scope, date, desk.inHouse),
    missingArrivals(date, desk.arrivals),
    unbalanced(scope, date),
    todayCounts(scope.propertyId, date),
    dailyMetrics(scope.propertyId, date, date, date),
    cashBetween(scope, since, at),
    outstandingTotal(scope.propertyId),
    Booking.countDocuments({ propertyId: scope.propertyId, status: 'no_show', 'cancellation.at': { $gte: since, $lt: at } }),
  ]);
  const paid = Object.values(cash.totals);
  const totals: FullTotals = {
    soldNights: metrics!.soldNights,
    availableNights: metrics!.availableNights,
    inHouseUnits: counts.inHouse.units,
    inHouseGuests: counts.inHouse.guests,
    arrivals: counts.arrivals.total - counts.arrivals.pending,
    departures: counts.departures.total - counts.departures.pending,
    noShows,
    notArrived: arrivals.length,
    unbalanced: open.length,
    postedNights: charges.length,
    money: {
      roomRevenue: metrics!.roomRevenue,
      otherRevenue: metrics!.otherRevenue,
      credits: metrics!.credits,
      posted: charges.reduce((s, c) => s + c.amount, 0),
      received: paid.reduce((s, p) => s + p.in, 0),
      refunded: paid.reduce((s, p) => s + p.out, 0),
      outstanding,
    },
  };
  return { before, charges, arrivals, overstays: desk.departures.filter((r) => r.overdue), unbalanced: open, totals };
}

const visible = (t: FullTotals, canSeeMoney: boolean): DayTotals => ({ ...t, money: canSeeMoney ? { ...t.money, credits: t.money.credits ?? 0 } : null });

const toRecord = (r: AuditRow, canSeeMoney: boolean): NightAuditRecord => ({ id: String(r._id), date: r.date, closedAt: r.closedAt!.toISOString(), closedBy: r.closedBy, totals: visible(r.totals!, canSeeMoney) });

/** What closing the day would do and what still needs attention. Changes nothing. */
export async function previewDay(scope: Scope, property: PropertyInfo, canSeeMoney: boolean): Promise<NightAuditPreview> {
  const { before, totals, ...rest } = await dayState(scope, property, new Date());
  return {
    day: property.day,
    canClose: property.day.date <= property.day.calendarDay,
    lastClosed: before ? { date: before.date, closedAt: before.closedAt.toISOString(), closedBy: before.closedBy } : null,
    ...rest,
    totals: visible(totals, canSeeMoney),
  };
}

export async function listAudits(scope: Scope, page: number, pageSize: number, canSeeMoney: boolean): Promise<{ data: NightAuditRecord[]; total: number }> {
  const where = { propertyId: scope.propertyId, closedAt: { $ne: null } };
  const [rows, total] = await Promise.all([
    NightAudit.find(where).sort({ date: -1 }).skip((page - 1) * pageSize).limit(pageSize).select('-charges').lean<AuditRow[]>(),
    NightAudit.countDocuments(where),
  ]);
  return { data: rows.map((r) => toRecord(r, canSeeMoney)), total };
}

/** Reserves the day for this request: the unique index lets one through. */
async function claim(scope: Scope, date: string): Promise<Types.ObjectId> {
  const startedAt = new Date();
  try {
    return (await NightAudit.create({ ...scope, date, startedAt }))._id;
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    const stale = await NightAudit.findOneAndUpdate({ propertyId: scope.propertyId, date, closedAt: null, startedAt: { $lt: new Date(startedAt.getTime() - STALE_MS) } }, { $set: { startedAt } }).select('_id').lean<{ _id: Types.ObjectId }>();
    if (!stale) throw conflict(ALREADY);
    return stale._id;
  }
}

/**
 * Closes the business day: marks the chosen no-shows, posts the room nights of the guests in house and stores the day's
 * totals. Saving the closed row is what rolls the business date, so the day is either closed with its totals or still open.
 */
export async function closeDay(scope: Scope, property: PropertyInfo, input: Required<CloseDayInput>, canSeeMoney: boolean): Promise<NightAuditRecord> {
  const { date, calendarDay } = property.day;
  if (input.date !== date) throw conflict(ALREADY);
  if (date > calendarDay) throw conflict('This day has not begun yet, so it cannot be closed');
  const auditId = await claim(scope, date);
  try {
    if (input.noShows.length > 0) {
      const missing = await missingArrivals(date, (await frontDeskOf(scope, date)).arrivals);
      const allowed = new Set(missing.filter((m) => m.noShowFee !== null).map((m) => m.bookingId));
      if (input.noShows.some((id) => !allowed.has(id))) throw invalid({ noShows: 'One of these bookings has arrived, was changed or cannot be a no-show. Look at the list again.' });
      for (const id of new Set(input.noShows)) await closeBooking(scope, property, id, 'no_show', 'Marked by the night audit', false, 'refund');
    }
    const at = new Date();
    const [{ charges, totals }, who] = await Promise.all([dayState(scope, property, at), actor()]);
    const row = await NightAudit.findOneAndUpdate({ _id: auditId, closedAt: null }, { $set: { charges, totals, closedAt: at, closedBy: who.by, closedById: who.userId } }, { returnDocument: 'after' }).lean<AuditRow>();
    if (!row) throw conflict(ALREADY);
    await writeAudit({
      action: 'night_audit.close',
      entity: 'night_audit',
      entityId: String(auditId),
      propertyId: String(scope.propertyId),
      changes: [
        { field: 'business date', from: date, to: addDays(date, 1) },
        { field: 'room nights posted', from: null, to: totals.postedNights },
        { field: 'amount posted', from: null, to: totals.money.posted },
        { field: 'no-shows', from: null, to: input.noShows.length },
        { field: 'not arrived', from: null, to: totals.notArrived },
        { field: 'unbalanced folios', from: null, to: totals.unbalanced },
      ],
    });
    return toRecord(row, canSeeMoney);
  } catch (e) {
    await NightAudit.deleteOne({ _id: auditId, closedAt: null });
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Reminder
// ---------------------------------------------------------------------------

/** Staff who can close the day at a property: the people on site, or the owners when there is nobody else. */
async function closersOf(orgId: Types.ObjectId, propertyId: Types.ObjectId): Promise<{ name: string; email: string; locale?: 'en' | 'ar' }[]> {
  const roles = ROLES.filter((r) => roleHasPermission(r, 'nightAudit.run'));
  const members = await Membership.find({ orgId, propertyId: { $in: [null, propertyId] }, role: { $in: roles } }).select('userId role').lean<{ userId: Types.ObjectId; role: Role }[]>();
  const people = async (only: typeof members) => User.find({ _id: { $in: only.map((m) => m.userId) }, status: 'active' }).select('name email locale').lean<{ name: string; email: string; locale?: 'en' | 'ar' }[]>();
  const onSite = await people(members.filter((m) => m.role !== 'owner'));
  return onSite.length > 0 ? onSite : people(members);
}

/**
 * Emails staff once for every business day that is still open at two in the night after it. Runs every few minutes; the
 * `remindedAt` write makes sure only one server sends it. Properties that never closed a day are left alone.
 */
// ponytail: an in-process timer; move it to the BullMQ worker when that exists.
export async function remindOpenDays(app: FastifyInstance, now = new Date()): Promise<number> {
  return runAsSystem(async () => {
    const latest = await NightAudit.aggregate<{ _id: Types.ObjectId; auditId: Types.ObjectId; remindedAt: Date | null }>([
      { $match: { closedAt: { $ne: null } } },
      { $sort: { propertyId: 1, date: -1 } },
      { $group: { _id: '$propertyId', auditId: { $first: '$_id' }, remindedAt: { $first: '$remindedAt' } } },
      { $match: { remindedAt: null } },
    ]);
    const properties = await Property.find({ _id: { $in: latest.map((l) => l._id) }, status: 'active' }).select('orgId name slug timezone').lean<{ _id: Types.ObjectId; orgId: Types.ObjectId; name: string; slug: string; timezone?: string }[]>();
    let sent = 0;
    for (const p of properties) {
      const day: BusinessDay = await businessDay(p._id, p.timezone || 'Asia/Dubai', now);
      if (!day.overdue) continue;
      const mine = await NightAudit.updateOne({ _id: latest.find((l) => String(l._id) === String(p._id))!.auditId, remindedAt: null }, { $set: { remindedAt: now } });
      if (mine.modifiedCount === 0) continue;
      for (const u of await closersOf(p.orgId, p._id)) {
        await app.mailer.send(nightAuditMail(u.email, u.locale ?? 'en', { name: u.name, property: p.name, date: day.date, link: `${app.env.APP_URL}/p/${p.slug}/front-desk/night-audit` }));
        sent += 1;
      }
    }
    return sent;
  });
}
