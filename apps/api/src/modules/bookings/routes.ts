import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  BOOKING_VIEWS,
  cancelBookingSchema,
  cancellationCharge,
  createBookingSchema,
  duplicateBookingSchema,
  modifyBookingSchema,
  noShowSchema,
  priceDifference,
  quoteBookingSchema,
  recordPaymentSchema,
  taxConfigSchema,
  updateTaxConfigSchema,
} from '@resort/shared';
import type {
  ActivityRecord,
  BookingView,
  BookingViewCounts,
  CancellationPreview,
  ModifyPreview,
  TaxConfigRecord,
} from '@resort/shared';
import { conflict, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { requireOrgContext } from '../../tenancy/context';
import { softDeleteDoc } from '../../tenancy/plugin';
import { AuditLog } from '../audit/model';
import { diffChanges, writeAudit } from '../audit/service';
import { Guest } from '../guests/models';
import { Property, User } from '../identity/models';
import { Unit } from '../properties/models';
import { Booking, TaxConfig } from './models';
import type { TaxConfigDoc } from './models';
import {
  assertFree,
  createBooking,
  ensureTaxConfigs,
  findBusy,
  loadProperty,
  moveNights,
  releaseBooking,
  resolveStay,
  searchAvailability,
  stayOf,
  toBookingRecords,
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
      return { status: { $in: ['confirmed', 'checked_in', 'checked_out'] }, balance: { $gt: 0 } };
    case 'cancelled':
      return { status: { $in: ['cancelled', 'no_show'] } };
  }
}

/** Bookings: availability, pricing quotes, create, list, change, cancel, no-show, duplicate and deposits. */
export function bookingRoutes(app: FastifyInstance): void {
  type P = { Params: { propertyId: string } };
  type PB = { Params: { propertyId: string; bookingId: string } };
  const base = '/api/v1/properties/:propertyId';

  async function scopeOf(propertyId: string): Promise<{ scope: Scope; property: Awaited<ReturnType<typeof loadProperty>> }> {
    const id = oid(propertyId, 'Property');
    if (!(await Property.exists({ _id: id }))) throw notFound('Property');
    return { scope: { orgId: new Types.ObjectId(requireOrgContext().orgId), propertyId: id }, property: await loadProperty(id) };
  }

  async function loadBooking(scope: Scope, bookingId: string): Promise<BookingRow> {
    const row = await Booking.findOne({ _id: oid(bookingId), propertyId: scope.propertyId }).lean<BookingRow>();
    if (!row) throw notFound('Booking');
    return row;
  }

  const summary = (r: Awaited<ReturnType<typeof toBookingRecords>>[number]): Record<string, unknown> => ({
    arrival: r.arrival,
    departure: r.departure,
    units: r.units.map((u) => u.unitName).join(', '),
    guests: r.units.map((u) => `${u.adults}+${u.children}`).join(', '),
    extras: r.extras.map((e) => `${e.name} x${e.quantity}`).join(', '),
    discount: r.discount ? `${r.discount.type} ${r.discount.value}` : '',
    source: r.source,
    groupName: r.groupName,
    notes: r.notes,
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
    const busy = await findBusy(scope, body.arrival, body.departure, { unitIds: body.units.map((u) => oid(u.unitId, 'Unit')), ...(body.excludeBookingId ? { excludeBookingId: oid(body.excludeBookingId) } : {}) });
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

  async function plannedChange(request: FastifyRequest<PB>) {
    const { scope, property } = await scopeOf(request.params.propertyId);
    const booking = await loadBooking(scope, request.params.bookingId);
    if (!MODIFIABLE.includes(booking.status)) throw conflict('A cancelled, no-show or checked-out booking can no longer be changed');
    const patch = modifyBookingSchema.parse(request.body);
    const current = stayOf(booking);
    const next: StayInput = {
      arrival: patch.arrival ?? booking.arrival,
      departure: patch.departure ?? booking.departure,
      units: patch.units ?? current.units,
      extras: patch.extras ?? current.extras ?? [],
      discount: patch.discount === undefined ? current.discount ?? null : patch.discount,
    };
    if (next.arrival >= next.departure) throw invalid({ departure: 'The departure must be after the arrival' });
    if (booking.status === 'checked_in' && next.arrival !== booking.arrival) throw invalid({ arrival: 'A guest who has checked in keeps the arrival date' });
    const resolved = await resolveStay(scope, next);
    return { scope, property, booking, patch, next, resolved };
  }

  app.post<PB>(`${base}/bookings/:bookingId/preview-change`, { config: { permission: 'bookings.update' } }, async (request) => {
    const { scope, booking, next, resolved } = await plannedChange(request);
    const busy = await findBusy(scope, next.arrival, next.departure, { unitIds: next.units.map((u) => oid(u.unitId, 'Unit')), excludeBookingId: booking._id });
    const names = new Map(resolved.lines.map((l) => [String(l.unit._id), l.unit.name]));
    const preview: ModifyPreview = {
      before: booking.pricing,
      after: resolved.price,
      difference: priceDifference(booking.pricing, resolved.price),
      balanceAfter: resolved.price.grandTotal - booking.paid,
      conflicts: [...busy].map(([unitId, b]) => ({ unitId, unitName: names.get(unitId) ?? '', reason: b.kind })),
    };
    return ok(preview);
  });

  app.patch<PB>(`${base}/bookings/:bookingId`, { config: { permission: 'bookings.update' } }, async (request) => {
    const { scope, booking, patch, next, resolved } = await plannedChange(request);
    await assertFree(scope, next, booking._id);
    const finishRelease = await moveNights(scope, booking._id, next);
    const [before] = await toBookingRecords([booking]);
    await Booking.updateOne(
      { _id: booking._id },
      {
        $set: {
          arrival: next.arrival,
          departure: next.departure,
          nights: resolved.price.nights,
          units: resolved.lines.map((l) => ({ unitId: l.unit._id, unitTypeId: l.type._id, ratePlanId: l.plan?._id ?? null, adults: l.adults, children: l.children, customRate: l.customRate })),
          extras: next.extras ?? [],
          discount: next.discount ? { type: next.discount.type, value: next.discount.value, reason: next.discount.reason ?? '' } : null,
          pricing: resolved.price,
          total: resolved.price.grandTotal,
          balance: resolved.price.grandTotal - booking.paid,
          adults: resolved.lines.reduce((s, l) => s + l.adults, 0),
          children: resolved.lines.reduce((s, l) => s + l.children, 0),
          terms: resolved.terms,
          ...(patch.source ? { source: patch.source } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
          ...(patch.groupName !== undefined ? { groupName: patch.groupName } : {}),
        },
      },
    );
    await finishRelease();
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
    const charge = cancellationCharge(booking.terms, { arrival: booking.arrival, nights: booking.nights, grandTotal: booking.total }, today, { noShow });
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
    const busy = await findBusy(scope, body.arrival, body.departure);
    const used = new Set(stay.units.map((u) => u.unitId));
    const units: StayInput['units'] = [];
    for (const line of stay.units) {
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
    if (booking.status === 'cancelled' || booking.status === 'no_show') throw conflict('This booking is closed');
    const body = recordPaymentSchema.parse(request.body);
    const paid = booking.paid + body.amount;
    await Booking.updateOne(
      { _id: booking._id },
      { $push: { payments: { kind: body.kind, amount: body.amount, method: body.method, reference: body.reference, at: new Date() } }, $set: { paid, balance: booking.total - paid } },
    );
    await writeAudit({
      action: 'booking.payment',
      entity: 'booking',
      entityId: String(booking._id),
      propertyId: String(scope.propertyId),
      changes: [
        { field: body.kind, from: null, to: body.amount },
        { field: 'method', from: null, to: body.method },
        { field: 'balance', from: booking.balance, to: booking.total - paid },
      ],
    });
    const [record] = await toBookingRecords([await loadBooking(scope, request.params.bookingId)]);
    return reply.status(201).send(ok(record));
  });
}
