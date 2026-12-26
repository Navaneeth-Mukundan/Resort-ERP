import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  BOOKING_VIEWS,
  ACTIVE_BOOKING_STATUSES,
  MAX_CALENDAR_DAYS,
  addDays,
  cancelBookingSchema,
  cancellationCharge,
  createBookingSchema,
  duplicateBookingSchema,
  modifyBookingSchema,
  noShowSchema,
  priceDifference,
  quoteBookingSchema,
  recordPaymentSchema,
  writeOffSchema,
  taxConfigSchema,
  updateTaxConfigSchema,
} from '@resort/shared';
import type {
  ActivityRecord,
  CancellationTerms,
  BookingView,
  BookingViewCounts,
  CalendarData,
  CancellationPreview,
  ModifyPreview,
  PlanSnapshot,
  TaxConfigRecord,
} from '@resort/shared';
import { AppError, conflict, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { requireOrgContext } from '../../tenancy/context';
import { softDeleteDoc, withDeleted } from '../../tenancy/plugin';
import { AuditLog } from '../audit/model';
import { diffChanges, writeAudit } from '../audit/service';
import { Guest } from '../guests/models';
import { Property, User } from '../identity/models';
import { Unit, UnitBlock, UnitType } from '../properties/models';
import { Booking, TaxConfig } from './models';
import type { TaxConfigDoc } from './models';
import {
  assertFree,
  createBooking,
  ensureTaxConfigs,
  datedLines,
  findBusy,
  findBusyLines,
  loadProperty,
  moveNights,
  releaseBooking,
  resolveStay,
  searchAvailability,
  stayOf,
  heldNights,
  heldStay,
  stayStateOf,
  toBookingRecords,
  toLineDocs,
  toListItems,
  todayInZone,
} from './service';
import type { BookingRow, Scope, StayInput } from './service';

type Row<T> = T & { _id: Types.ObjectId };

const listConfig: ListConfig = {
  sortable: ['arrival', 'departure', 'createdAt', 'total', 'balance', 'confirmationNo', 'nights'],
  filterable: { status: 'string', source: 'string' },
  defaultSort: 'arrival:desc',
};

const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const CHANGED_MEANWHILE = 'This booking was just changed by someone else. Look at it again and retry.';
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const oid = (id: string, what = 'Booking'): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

const taxRecord = (r: Row<TaxConfigDoc>): TaxConfigRecord => ({
  id: String(r._id),
  propertyId: String(r.propertyId),
  code: r.code ?? null,
  name: r.name,
  kind: r.kind,
  value: r.value,
  inclusive: r.inclusive,
  compound: r.compound,
  order: r.order,
  appliesTo: r.appliesTo,
  enabled: r.enabled,
});

/** The filter of each saved view of the booking list, for `today` at the property. */
export function viewFilter(view: BookingView, today: string): QueryFilter<unknown> {
  switch (view) {
    case 'arrivals_today':
      return { status: 'confirmed', arrival: today };
    case 'in_house':
      return { status: 'checked_in' };
    case 'departures_today':
      return { status: 'checked_in', departure: today };
    case 'unpaid':
      // A cancelled booking stays here while its fee is unpaid, until it is paid or written off.
      return { status: { $in: ['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'] }, balance: { $gt: 0 } };
    case 'cancelled':
      return { status: { $in: ['cancelled', 'no_show'] } };
  }
}

export async function scopeOf(propertyId: string): Promise<{ scope: Scope; property: Awaited<ReturnType<typeof loadProperty>> }> {
  const id = oid(propertyId, 'Property');
  if (!(await Property.exists({ _id: id }))) throw notFound('Property');
  return { scope: { orgId: new Types.ObjectId(requireOrgContext().orgId), propertyId: id }, property: await loadProperty(id) };
}

export async function loadBooking(scope: Scope, bookingId: string): Promise<BookingRow> {
  const row = await Booking.findOne({ _id: oid(bookingId), propertyId: scope.propertyId }).lean<BookingRow>();
  if (!row) throw notFound('Booking');
  return row;
}

/** Bookings: availability, pricing quotes, create, list, change, cancel, no-show, duplicate and deposits. */
export function bookingRoutes(app: FastifyInstance): void {
  type P = { Params: { propertyId: string } };
  type PB = { Params: { propertyId: string; bookingId: string } };
  const base = '/api/v1/properties/:propertyId';

  const summary = (r: Awaited<ReturnType<typeof toBookingRecords>>[number]): Record<string, unknown> => ({
    arrival: r.arrival,
    departure: r.departure,
    units: r.units.map((u) => `${u.unitName} ${u.arrival} to ${u.departure}`).join(', '),
    guests: r.units.map((u) => `${u.adults}+${u.children}`).join(', '),
    extras: r.extras.map((e) => `${e.name} x${e.quantity}`).join(', '),
    discount: r.discount ? `${r.discount.type} ${r.discount.value}` : '',
    source: r.source,
    groupName: r.groupName,
    notes: r.notes,
    specialRequests: r.specialRequests,
    policy: r.terms.policy,
    total: r.total,
  });

  // ---- Tax settings --------------------------------------------------------------------------------------------

  app.get<P>(`${base}/tax-configs`, { config: { permission: 'rates.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    await ensureTaxConfigs(scope);
    const rows = await TaxConfig.find({ propertyId: scope.propertyId }).sort({ order: 1 }).lean<Row<TaxConfigDoc>[]>();
    return ok(rows.map(taxRecord));
  });

  app.post<P>(`${base}/tax-configs`, { config: { permission: 'settings.manage' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const body = taxConfigSchema.parse(request.body);
    const doc = await TaxConfig.create({ ...body, code: null, orgId: scope.orgId, propertyId: scope.propertyId });
    await writeAudit({ action: 'tax_config.create', entity: 'tax_config', entityId: String(doc._id), propertyId: String(scope.propertyId) });
    return reply.status(201).send(ok(taxRecord(doc.toObject() as Row<TaxConfigDoc>)));
  });

  app.patch<P & { Params: { configId: string } }>(`${base}/tax-configs/:configId`, { config: { permission: 'settings.manage' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const body = updateTaxConfigSchema.parse(request.body);
    const existing = await TaxConfig.findOne({ _id: oid(request.params.configId, 'Tax'), propertyId: scope.propertyId }).lean<Row<TaxConfigDoc>>();
    if (!existing) throw notFound('Tax');
    const next = { ...existing, ...body };
    if (next.compound && next.inclusive) throw invalid({ compound: 'An inclusive tax cannot be compound' });
    if (next.kind === 'percentage' && next.value > 100_000) throw invalid({ value: 'A percentage cannot be above 1000%' });
    await TaxConfig.updateOne({ _id: existing._id }, { $set: body });
    await writeAudit({
      action: 'tax_config.update',
      entity: 'tax_config',
      entityId: String(existing._id),
      propertyId: String(scope.propertyId),
      changes: diffChanges(existing as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>, Object.keys(body)),
    });
    return ok(taxRecord((await TaxConfig.findOne({ _id: existing._id }).lean<Row<TaxConfigDoc>>())!));
  });

  app.delete<P & { Params: { configId: string } }>(`${base}/tax-configs/:configId`, { config: { permission: 'settings.manage' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const doc = await TaxConfig.findOne({ _id: oid(request.params.configId, 'Tax'), propertyId: scope.propertyId });
    if (!doc) throw notFound('Tax');
    await softDeleteDoc(doc);
    await writeAudit({ action: 'tax_config.delete', entity: 'tax_config', entityId: String(doc._id), propertyId: String(scope.propertyId) });
    return reply.status(204).send();
  });

  // ---- Reservations calendar ----------------------------------------------------------------------------------

  app.get<P>(`${base}/calendar`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const q = z
      .object({ from: dateParam.optional(), days: z.coerce.number().int().min(1).max(MAX_CALENDAR_DAYS).default(14) })
      .safeParse(request.query);
    if (!q.success) throw invalid({ days: `Ask for 1 to ${MAX_CALENDAR_DAYS} days and give the start as YYYY-MM-DD` });
    const today = todayInZone(property.timezone);
    const from = q.data.from ?? today;
    const lastNight = addDays(from, q.data.days - 1);

    const [types, units, bookings, blocks] = await Promise.all([
      UnitType.find({ propertyId: scope.propertyId }).sort({ name: 1 }).select('name category').lean<Row<{ name: string; category: string }>[]>(),
      Unit.find({ propertyId: scope.propertyId }).select('name floor active unitTypeId').lean<Row<{ name: string; floor?: string; active?: boolean; unitTypeId: Types.ObjectId }>[]>(),
      Booking.find({ propertyId: scope.propertyId, status: { $in: ACTIVE_BOOKING_STATUSES }, arrival: { $lte: lastNight }, departure: { $gte: from } }).lean<BookingRow[]>(),
      UnitBlock.find({ propertyId: scope.propertyId, from: { $lte: lastNight }, to: { $gte: from } }).lean<Row<{ unitId: Types.ObjectId; from: string; to: string; reason: string }>[]>(),
    ]);
    const guests = await withDeleted(Guest.find({ _id: { $in: [...new Set(bookings.map((b) => String(b.guestId)))].map((id) => new Types.ObjectId(id)) } }))
      .select('firstName lastName')
      .lean<{ _id: Types.ObjectId; firstName: string; lastName: string }[]>();
    const names = new Map(guests.map((g) => [String(g._id), `${g.firstName} ${g.lastName}`.trim()]));
    const booked = new Set(bookings.flatMap((b) => b.units.flatMap((l) => [String(l.unitId), ...(l.stay?.moves ?? []).map((m) => String(m.fromUnitId))])));
    const collator = new Intl.Collator('en', { numeric: true });
    const data: CalendarData = {
      from,
      days: q.data.days,
      today,
      weekendDays: property.weekendDays,
      types: types
        .map((t) => ({
          id: String(t._id),
          name: t.name,
          category: t.category,
          units: units
            .filter((u) => String(u.unitTypeId) === String(t._id) && (u.active !== false || booked.has(String(u._id))))
            .sort((a, b) => collator.compare(a.name, b.name))
            .map((u) => ({ id: String(u._id), name: u.name, floor: u.floor ?? '', active: u.active !== false })),
        }))
        .filter((t) => t.units.length > 0),
      bars: bookings.flatMap((b) =>
        b.units
          .flatMap((l) => {
            const state = stayStateOf(b, l);
            const rooms = heldNights({ unitId: String(l.unitId), arrival: l.arrival ?? b.arrival, departure: l.departure ?? b.departure }, l.stay);
            return rooms.map((room, i) => ({ l, ...room, past: i < rooms.length - 1 || room.unitId !== String(l.unitId), status: state === 'expected' ? ('confirmed' as const) : state === 'in_house' ? ('checked_in' as const) : state }));
          })
          .filter((x) => x.arrival <= lastNight && x.departure >= from)
          .map(({ l, unitId, arrival, departure, past, status }) => ({
            bookingId: String(b._id),
            lineId: String(l._id),
            past,
            confirmationNo: b.confirmationNo,
            status,
            source: b.source,
            guestName: names.get(String(b.guestId)) ?? '',
            unitId,
            arrival,
            departure,
            nights: Math.round((Date.parse(departure) - Date.parse(arrival)) / 86_400_000),
            groupName: b.groupName ?? '',
            unitCount: b.units.length,
            adults: l.adults,
            children: l.children,
            total: b.total,
            balance: b.balance,
          })),
      ),
      blocks: blocks.map((k) => ({ id: String(k._id), unitId: String(k.unitId), from: k.from, to: k.to, reason: k.reason })),
    };
    return ok(data);
  });

  // ---- Availability and quotes ---------------------------------------------------------------------------------

  app.get<P>(`${base}/availability`, { config: { permission: 'bookings.create' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const q = z
      .object({ arrival: dateParam, departure: dateParam, adults: z.coerce.number().int().min(1).max(20).default(2), children: z.coerce.number().int().min(0).max(20).default(0), excludeBookingId: z.string().optional() })
      .safeParse(request.query);
    if (!q.success) throw invalid({ arrival: 'Give an arrival and departure date (YYYY-MM-DD)' });
    const { excludeBookingId, ...rest } = q.data;
    return ok(await searchAvailability(scope, { ...rest, ...(excludeBookingId ? { excludeBookingId: oid(excludeBookingId) } : {}) }));
  });

  app.post<P>(`${base}/bookings/quote`, { config: { permission: 'bookings.create' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const body = quoteBookingSchema.parse(request.body);
    const resolved = await resolveStay(scope, body);
    const busy = await findBusyLines(scope, body, body.excludeBookingId ? oid(body.excludeBookingId) : undefined);
    const names = new Map(resolved.lines.map((l) => [String(l.unit._id), l.unit.name]));
    return ok({
      breakdown: resolved.price,
      terms: resolved.terms,
      conflicts: [...busy].map(([unitId, b]) => ({ unitId, unitName: names.get(unitId) ?? '', reason: b.kind })),
    });
  });

  // ---- Create ---------------------------------------------------------------------------------------------------

  app.post<P>(`${base}/bookings`, { config: { permission: 'bookings.create' } }, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const body = createBookingSchema.parse(request.body);
    const row = await createBooking(scope, property, body);
    const [record] = await toBookingRecords([row]);
    await writeAudit({
      action: 'booking.create',
      entity: 'booking',
      entityId: String(row._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: 'confirmationNo', from: null, to: row.confirmationNo },
        { field: 'stay', from: null, to: `${row.arrival} to ${row.departure}` },
        { field: 'units', from: null, to: record!.units.map((u) => u.unitName).join(', ') },
        { field: 'total', from: null, to: row.total },
        ...(row.paid > 0 ? [{ field: 'deposit received', from: null, to: row.paid }] : []),
        ...(body.acknowledgeBlacklist ? [{ field: 'blacklist warning acknowledged', from: null, to: true }] : []),
      ],
    });
    return reply.status(201).send(ok(record));
  });

  // ---- List and saved views -----------------------------------------------------------------------------------

  app.get<P>(`${base}/bookings/views`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const today = todayInZone(property.timezone);
    const entries = await Promise.all(
      BOOKING_VIEWS.map(async (v) => [v, await Booking.countDocuments({ propertyId: scope.propertyId, ...(viewFilter(v, today) as object) })] as const),
    );
    const body: BookingViewCounts = { today, counts: Object.fromEntries(entries) as BookingViewCounts['counts'] };
    return ok(body);
  });

  app.get<P>(`${base}/bookings`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const raw = request.query as Record<string, unknown>;
    const parsed = parseListQuery(raw, listConfig);
    const str = (k: string): string => (typeof raw[k] === 'string' ? (raw[k] as string) : '');

    const and: Record<string, unknown>[] = [{ propertyId: scope.propertyId }, parsed.filter as Record<string, unknown>];
    const view = str('view');
    if ((BOOKING_VIEWS as readonly string[]).includes(view)) and.push(viewFilter(view as BookingView, todayInZone(property.timezone)) as Record<string, unknown>);
    const range = (field: 'arrival' | 'departure', from: string, to: string): void => {
      if (dateParam.safeParse(from).success) and.push({ [field]: { $gte: from } });
      if (dateParam.safeParse(to).success) and.push({ [field]: { $lte: to } });
    };
    range('arrival', str('arrivalFrom'), str('arrivalTo'));
    range('departure', str('departureFrom'), str('departureTo'));
    const typeId = str('unitTypeId');
    if (Types.ObjectId.isValid(typeId) && typeId.length === 24) and.push({ 'units.unitTypeId': new Types.ObjectId(typeId) });
    const unpaid = str('unpaid');
    if (unpaid === 'true') and.push({ balance: { $gt: 0 } });

    const q = typeof raw.q === 'string' ? raw.q.trim() : '';
    if (q) {
      const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
      const guestFilter = words.map((w) => {
        const rx = new RegExp(escapeRegex(w), 'i');
        const digits = w.replace(/\D/g, '');
        return { $or: [{ firstName: rx }, { lastName: rx }, { email: rx }, ...(digits.length >= 3 ? [{ phone: new RegExp(escapeRegex(digits)) }] : [])] };
      });
      const guests = await Guest.find({ $and: guestFilter }).select('_id').limit(200).lean<{ _id: Types.ObjectId }[]>();
      and.push({ $or: [{ confirmationNo: new RegExp(escapeRegex(q), 'i') }, { groupName: new RegExp(escapeRegex(q), 'i') }, { guestId: { $in: guests.map((g) => g._id) } }] });
    }

    const where = { $and: and } as QueryFilter<unknown>;
    const [rows, total] = await Promise.all([
      Booking.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<BookingRow[]>(),
      Booking.countDocuments(where),
    ]);
    return { data: await toListItems(rows), meta: { page: parsed.page, pageSize: parsed.pageSize, total } };
  });

  // ---- One booking ---------------------------------------------------------------------------------------------

  app.get<PB>(`${base}/bookings/:bookingId`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const [record] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    return ok(record);
  });

  app.get<PB>(`${base}/bookings/:bookingId/activity`, { config: { permission: 'bookings.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    const rows = await AuditLog.find({ entity: 'booking', entityId: booking._id }).sort({ createdAt: -1 }).limit(200).lean<{ _id: Types.ObjectId; action: string; actorId: Types.ObjectId | null; changes: ActivityRecord['changes']; createdAt: Date }[]>();
    const actorIds = [...new Set(rows.map((r) => (r.actorId ? String(r.actorId) : '')).filter(Boolean))];
    const users = actorIds.length ? await User.find({ _id: { $in: actorIds.map((id) => new Types.ObjectId(id)) } }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>() : [];
    const names = new Map(users.map((u) => [String(u._id), u.name]));
    return ok(
      rows.map<ActivityRecord>((r) => ({
        id: String(r._id),
        action: r.action,
        at: new Date(r.createdAt).toISOString(),
        actor: r.actorId ? names.get(String(r.actorId)) ?? 'Staff' : 'System',
        changes: r.changes ?? [],
      })),
    );
  });

  // ---- Modify --------------------------------------------------------------------------------------------------

  const MODIFIABLE = ['confirmed', 'checked_in'];
  const sameTerms = (a: CancellationTerms, b: CancellationTerms): boolean => a.policy === b.policy && a.freeUntilDays === b.freeUntilDays && a.penaltyNights === b.penaltyNights;

  /** What makes the price: units with their nights, plan and guests, extras and discount. Notes and the like are not in it. */
  const stayKey = (stay: StayInput): string =>
    JSON.stringify({
      u: datedLines(stay)
        .map((l) => [l.unitId, l.arrival, l.departure, l.ratePlanId, l.adults, l.children, l.customRate ?? null])
        .sort(),
      e: (stay.extras ?? []).map((e) => [e.name, e.quantity, e.unitPrice, e.mode]),
      d: stay.discount ? [stay.discount.type, stay.discount.value] : null,
    });

  async function plannedChange(request: FastifyRequest<PB>) {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    if (!MODIFIABLE.includes(booking.status)) throw conflict('A cancelled, no-show or checked-out booking can no longer be changed');
    const patch = modifyBookingSchema.parse(request.body);
    const current = stayOf(booking);
    // Dates given for the whole booking apply to every unit that has none of its own in the request.
    const units: StayInput['units'] = patch.units
      ? patch.units.map((u) => {
          const old = current.units.find((c) => c.unitId === u.unitId);
          return { ...u, arrival: u.arrival ?? patch.arrival ?? old?.arrival ?? booking.arrival, departure: u.departure ?? patch.departure ?? old?.departure ?? booking.departure };
        })
      : current.units.map((u) => ({ ...u, arrival: patch.arrival ?? u.arrival, departure: patch.departure ?? u.departure }));
    const next: StayInput = {
      arrival: patch.arrival ?? booking.arrival,
      departure: patch.departure ?? booking.departure,
      units,
      extras: patch.extras ?? current.extras ?? [],
      discount: patch.discount === undefined ? current.discount ?? null : patch.discount,
    };
    const fields: Record<string, string> = {};
    const today = todayInZone(property.timezone);
    datedLines(next).forEach((l, i) => {
      if (l.arrival >= l.departure) fields[`units.${i}.departure`] = 'The departure must be after the arrival';
      const old = current.units.find((c) => c.unitId === l.unitId);
      if (booking.status === 'checked_in') {
        if (old && l.arrival !== old.arrival) fields[`units.${i}.arrival`] = 'A guest who has checked in keeps the arrival date';
        if (!old && l.arrival < today) fields[`units.${i}.arrival`] = 'A unit added to an in-house booking cannot arrive in the past';
      }
    });
    if (Object.keys(fields).length > 0) throw invalid(fields);
    // Guests who are in house change room with a room move, which keeps the nights they already spent where they were.
    for (const line of booking.units) {
      const state = stayStateOf(booking, line);
      const kept = next.units.find((u) => u.unitId === String(line.unitId));
      if (booking.status !== 'checked_in' || state === 'expected') continue;
      if (!kept) throw new AppError('conflict', 'A guest is in this unit. Use the room move at the front desk instead.', { units: 'Use the room move' });
      const before = line.departure ?? booking.departure;
      if (kept.departure === before) continue;
      if (state === 'checked_out') throw conflict('This unit has checked out, so its dates stay as they are');
      if (kept.departure! < today || kept.departure! < (line.stay?.moves.at(-1)?.date ?? '')) throw invalid({ departure: 'A guest who is in house cannot leave in the past' });
    }
    const stayChanged = stayKey(next) !== stayKey(current);
    return { scope, property, booking, patch, next, stayChanged, wantsCurrentPolicy: patch.applyCurrentPolicy === true };
  }

  app.post<PB>(`${base}/bookings/:bookingId/preview-change`, { config: { permission: 'bookings.update' } }, async (request) => {
    const { scope, booking, next, stayChanged, wantsCurrentPolicy } = await plannedChange(request);
    if (!stayChanged && !wantsCurrentPolicy) {
      const same: ModifyPreview = {
        before: booking.pricing,
        after: booking.pricing,
        difference: 0,
        balanceAfter: booking.balance,
        changedNights: 0,
        termsBefore: booking.terms,
        termsCurrent: booking.terms,
        termsAfter: booking.terms,
        requiresConfirmation: false,
        conflicts: [],
      };
      return ok(same);
    }
    const resolved = await resolveStay(scope, next, { existing: booking });
    const busy = await findBusyLines(scope, heldStay(next, booking), booking._id);
    const names = new Map(resolved.lines.map((l) => [String(l.unit._id), l.unit.name]));
    const termsAfter = wantsCurrentPolicy ? resolved.terms : booking.terms;
    const preview: ModifyPreview = {
      before: booking.pricing,
      after: resolved.price,
      difference: priceDifference(booking.pricing, resolved.price),
      balanceAfter: resolved.price.grandTotal - booking.paid,
      changedNights: resolved.changedNights,
      termsBefore: booking.terms,
      termsCurrent: resolved.terms,
      termsAfter,
      requiresConfirmation: resolved.price.grandTotal !== booking.total || !sameTerms(termsAfter, booking.terms),
      conflicts: [...busy].map(([unitId, b]) => ({ unitId, unitName: names.get(unitId) ?? '', reason: b.kind })),
    };
    return ok(preview);
  });

  app.patch<PB>(`${base}/bookings/:bookingId`, { config: { permission: 'bookings.update' } }, async (request) => {
    const { scope, booking, patch, next, stayChanged, wantsCurrentPolicy } = await plannedChange(request);
    const set: Record<string, unknown> = {
      ...(patch.source ? { source: patch.source } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.specialRequests !== undefined ? { specialRequests: patch.specialRequests } : {}),
      ...(patch.groupName !== undefined ? { groupName: patch.groupName } : {}),
    };
    let nights: Awaited<ReturnType<typeof moveNights>> | null = null;
    if (stayChanged || wantsCurrentPolicy) {
      // Only a change to the stay is priced again, and only its new nights; everything else keeps the agreed price.
      const resolved = await resolveStay(scope, next, { existing: booking });
      const termsAfter = wantsCurrentPolicy ? resolved.terms : booking.terms;
      const requiresConfirmation = resolved.price.grandTotal !== booking.total || !sameTerms(termsAfter, booking.terms);
      if (requiresConfirmation && patch.confirmTotal !== resolved.price.grandTotal) {
        throw new AppError('conflict', 'The price or the cancellation policy changes with this edit. Review the preview and confirm the new total.', { confirmTotal: 'Confirm the new total' });
      }
      const held = heldStay(next, booking);
      await assertFree(scope, held, booking._id);
      if (stayChanged) nights = await moveNights(scope, booking._id, held);
      const keep = new Map<string, PlanSnapshot | null>();
      if (!wantsCurrentPolicy) for (const l of booking.units) if (l.planSnapshot) keep.set(String(l.unitId), l.planSnapshot);
      const stillSamePlan = new Set(booking.units.filter((l) => resolved.lines.some((r) => String(r.unit._id) === String(l.unitId) && String(r.planId ?? '') === String(l.ratePlanId ?? ''))).map((l) => String(l.unitId)));
      for (const k of [...keep.keys()]) if (!stillSamePlan.has(k)) keep.delete(k);
      Object.assign(set, {
        arrival: resolved.price.arrival,
        departure: resolved.price.departure,
        nights: resolved.price.nights,
        units: toLineDocs(resolved, keep, booking.units),
        extras: next.extras ?? [],
        discount: next.discount ? { type: next.discount.type, value: next.discount.value, reason: next.discount.reason ?? '' } : null,
        pricing: resolved.price,
        total: resolved.price.grandTotal,
        balance: resolved.price.grandTotal - booking.paid,
        adults: resolved.lines.reduce((s, l) => s + l.adults, 0),
        children: resolved.lines.reduce((s, l) => s + l.children, 0),
        terms: termsAfter,
        taxRules: booking.taxRules ?? resolved.taxRules,
      });
    }
    const [before] = await toBookingRecords([booking]);
    // Everyone who arrived has left and the units still expected were taken off: the booking is over.
    const left = set.units as BookingRow['units'] | undefined;
    if (booking.status === 'checked_in' && left?.some((l) => l.stay) && left.every((l) => l.stay?.checkedOutAt)) set.status = 'checked_out';
    // The lines are written as a whole, so a check-in or payment saved meanwhile must not be overwritten.
    const saved = await Booking.updateOne({ _id: booking._id, updatedAt: booking.updatedAt }, { $set: set });
    if (saved.matchedCount === 0) {
      await nights?.undo();
      throw conflict(CHANGED_MEANWHILE);
    }
    await nights?.finish();
    const [after] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    await writeAudit({
      action: 'booking.update',
      entity: 'booking',
      entityId: String(booking._id),
      propertyId: String(scope.propertyId),
      changes: diffChanges(summary(before!), summary(after!)),
    });
    return ok(after);
  });

  // ---- Cancel and no-show -------------------------------------------------------------------------------------

  function cancellationFor(booking: BookingRow, today: string, noShow: boolean): CancellationPreview {
    const charge = cancellationCharge(booking.terms, { arrival: booking.arrival, nights: booking.nights, grandTotal: booking.total, pricing: booking.pricing, ...(booking.taxRules ? { taxRules: booking.taxRules } : {}) }, today, { noShow });
    return { ...charge, terms: booking.terms, paid: booking.paid, refundDue: Math.max(0, booking.paid - charge.charge), stillOwed: Math.max(0, charge.charge - booking.paid) };
  }

  app.get<PB>(`${base}/bookings/:bookingId/cancellation-preview`, { config: { permission: 'bookings.cancel' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    const noShow = (request.query as { noShow?: string }).noShow === 'true';
    return ok(cancellationFor(booking, todayInZone(property.timezone), noShow));
  });

  async function closeBooking(request: FastifyRequest<PB>, kind: 'cancelled' | 'no_show', reason: string, waive: boolean, settlement: 'refund' | 'credit') {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    if (booking.status !== 'confirmed') throw conflict(kind === 'no_show' ? 'Only a confirmed booking can be marked as a no-show' : 'Only a confirmed booking can be cancelled. Check the guest out instead.');
    const today = todayInZone(property.timezone);
    if (kind === 'no_show' && booking.arrival > today) throw conflict('A booking can only be marked as a no-show once its arrival day has come');
    const preview = cancellationFor(booking, today, kind === 'no_show');
    const penalty = waive ? 0 : preview.charge;
    const refundDue = Math.max(0, booking.paid - penalty);
    await Booking.updateOne(
      { _id: booking._id },
      {
        $set: {
          status: kind,
          balance: penalty - booking.paid,
          cancellation: { at: new Date(), reason, kind, penalty, waived: waive && preview.charge > 0, refundDue, settlement },
        },
      },
    );
    await releaseBooking(booking._id);
    await writeAudit({
      action: kind === 'no_show' ? 'booking.no_show' : 'booking.cancel',
      entity: 'booking',
      entityId: String(booking._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: 'status', from: booking.status, to: kind },
        { field: 'reason', from: null, to: reason },
        { field: 'penalty', from: null, to: penalty },
        ...(waive && preview.charge > 0 ? [{ field: 'penalty waived', from: preview.charge, to: 0 }] : []),
        { field: 'refund due', from: null, to: refundDue },
      ],
    });
    const [record] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    return record;
  }

  app.post<PB>(`${base}/bookings/:bookingId/cancel`, { config: { permission: 'bookings.cancel' } }, async (request) => {
    const body = cancelBookingSchema.parse(request.body);
    return ok(await closeBooking(request, 'cancelled', body.reason, body.waivePenalty, body.settlement));
  });

  app.post<PB>(`${base}/bookings/:bookingId/no-show`, { config: { permission: 'bookings.cancel' } }, async (request) => {
    const body = noShowSchema.parse(request.body ?? {});
    return ok(await closeBooking(request, 'no_show', body.reason, body.waivePenalty, 'refund'));
  });

  // ---- Duplicate -----------------------------------------------------------------------------------------------

  app.post<PB>(`${base}/bookings/:bookingId/duplicate`, { config: { permission: 'bookings.create' } }, async (request, reply) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const source = await loadBooking(scope, request.params.bookingId);
    const body = duplicateBookingSchema.parse(request.body);
    const stay = stayOf(source);
    // A copy puts every unit on the new dates.
    const lines = stay.units.map(({ unitId, ratePlanId, adults, children, customRate }) => ({ unitId, ratePlanId, adults, children, customRate }));
    const busy = await findBusy(scope, body.arrival, body.departure);
    const used = new Set(lines.map((u) => u.unitId));
    const units: StayInput['units'] = [];
    for (const line of lines) {
      if (!busy.has(line.unitId)) {
        units.push(line);
        continue;
      }
      if (!body.autoAssign) throw conflict('One of the units is not free for these dates');
      const original = await Unit.findOne({ _id: oid(line.unitId, 'Unit') }).select('unitTypeId').lean<{ unitTypeId: Types.ObjectId }>();
      const candidates = await Unit.find({ propertyId: scope.propertyId, unitTypeId: original?.unitTypeId, active: { $ne: false }, maxAdults: { $gte: line.adults }, maxChildren: { $gte: line.children } }).sort({ name: 1 }).lean<Row<{ name: string }>[]>();
      const pick = candidates.find((c) => !busy.has(String(c._id)) && !used.has(String(c._id)));
      if (!pick) throw conflict('No unit of the same type is free for these dates');
      used.add(String(pick._id));
      units.push({ ...line, unitId: String(pick._id) });
    }
    const row = await createBooking(scope, property, {
      arrival: body.arrival,
      departure: body.departure,
      guestId: String(source.guestId),
      source: source.source,
      units,
      extras: stay.extras ?? [],
      discount: stay.discount ? { type: stay.discount.type, value: stay.discount.value, reason: stay.discount.reason ?? '' } : null,
      deposit: { amount: source.depositAmount, received: null },
      notes: source.notes,
      specialRequests: source.specialRequests ?? '',
      groupName: source.groupName,
      acknowledgeBlacklist: false,
    });
    await writeAudit({
      action: 'booking.create',
      entity: 'booking',
      entityId: String(row._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: 'confirmationNo', from: null, to: row.confirmationNo },
        { field: 'duplicated from', from: null, to: source.confirmationNo },
        { field: 'stay', from: null, to: `${row.arrival} to ${row.departure}` },
        { field: 'total', from: null, to: row.total },
      ],
    });
    const [record] = await toBookingRecords([row]);
    return reply.status(201).send(ok(record));
  });

  // ---- Deposits and payments ----------------------------------------------------------------------------------

  app.post<PB>(`${base}/bookings/:bookingId/payments`, { config: { permission: 'payments.record' } }, async (request, reply) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    const body = recordPaymentSchema.parse(request.body);
    // A cancelled booking owes only its fee. Its folio stays open until that is paid or written off.
    const closed = booking.status === 'cancelled' || booking.status === 'no_show';
    if (closed) {
      if (booking.balance <= 0) throw conflict('Nothing is owed on this booking');
      if (body.amount > booking.balance) throw conflict('The amount is more than the balance due');
    }
    const due = closed ? booking.cancellation?.penalty ?? 0 : booking.total;
    const paid = booking.paid + body.amount;
    await Booking.updateOne(
      { _id: booking._id },
      { $push: { payments: { kind: body.kind, amount: body.amount, method: body.method, reference: body.reference, at: new Date() } }, $set: { paid, balance: due - paid } },
    );
    await writeAudit({
      action: 'booking.payment',
      entity: 'booking',
      entityId: String(booking._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: body.kind, from: null, to: body.amount },
        { field: 'method', from: null, to: body.method },
        { field: 'balance', from: booking.balance, to: due - paid },
      ],
    });
    const [record] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    return reply.status(201).send(ok(record));
  });

  // ---- Write-off -----------------------------------------------------------------------------------------------

  app.post<PB>(`${base}/bookings/:bookingId/write-off`, { config: { permission: 'payments.refund' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    const body = writeOffSchema.parse(request.body);
    if (booking.status !== 'cancelled' && booking.status !== 'no_show') throw conflict('Only the fee of a cancelled or no-show booking can be written off');
    if (booking.balance <= 0) throw conflict('Nothing is owed on this booking');
    const ctx = requireOrgContext();
    const actor = ctx.userId ? await User.findOne({ _id: new Types.ObjectId(ctx.userId) }).select('name').lean<{ name: string }>() : null;
    await Booking.updateOne({ _id: booking._id }, { $set: { balance: 0, writeOff: { amount: booking.balance, reason: body.reason, at: new Date(), by: actor?.name ?? 'Staff' } } });
    await writeAudit({
      action: 'booking.write_off',
      entity: 'booking',
      entityId: String(booking._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: 'written off', from: booking.balance, to: 0 },
        { field: 'reason', from: null, to: body.reason },
      ],
    });
    const [record] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    return ok(record);
  });
}
