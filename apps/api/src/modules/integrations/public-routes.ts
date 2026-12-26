import { Types } from 'mongoose';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { API_RATE_LIMIT, COUNTRY_CODES, POLICY_TOPICS, computeTaxes, normalizePhone, publicAvailabilitySchema, publicBookingSchema, publicCancelSchema } from '@resort/shared';
import type { ApiScope, PublicAvailability, PublicBooking } from '@resort/shared';
import type { z } from 'zod';
import { ok } from '../../core/envelope';
import { AppError, conflict, forbidden, invalid, notFound, unauthenticated } from '../../core/errors';
import { enterTenant, runAsSystem } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { sha256 } from '../auth/sessions';
import { Booking } from '../bookings/models';
import { closeBooking, loadBooking, scopeOf } from '../bookings/routes';
import { createBooking, isDuplicateKey, loadTaxRules, releaseBooking, resolveStay, searchAvailability } from '../bookings/service';
import type { BookingRow, PropertyInfo, Scope } from '../bookings/service';
import { Guest } from '../guests/models';
import { Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { UnitType } from '../properties/models';
import { bookingCancelled, bookingCreated } from './events';
import { ApiCall, ApiKey, IdempotencyKey } from './models';
import type { ApiKeyDoc, IdempotencyDoc } from './models';

type KeyRow = ApiKeyDoc & { _id: Types.ObjectId; orgId: Types.ObjectId; propertyId: Types.ObjectId };
type Order = z.output<typeof publicBookingSchema>;

declare module 'fastify' {
  interface FastifyRequest {
    apiKey?: KeyRow;
  }
}

/** A request that stopped half way (for example a restart) can be taken over after this long. */
const STALE_MS = 60_000;
const NOT_ONLINE = 'This booking cannot be made online. Ask the guest to contact the property.';
const SOLD_OUT = 'Not enough units of this type are free for these dates';

/** What the client's website calls with an API key. See docs/WEBSITE_API.md. */
export function publicRoutes(app: FastifyInstance): void {
  async function checkKey(request: FastifyRequest, scope: ApiScope): Promise<void> {
    const header = request.headers.authorization;
    const key = header?.startsWith('Bearer ') ? await runAsSystem(() => ApiKey.findOne({ keyHash: sha256(header.slice(7).trim()) }).lean<KeyRow>()) : null;
    if (!key) throw unauthenticated('This API key is not valid');
    request.apiKey = key;
    if (key.revokedAt) throw unauthenticated('This API key was revoked');
    if (!key.scopes.includes(scope)) throw forbidden(`This API key does not have the scope ${scope}`);
    const property = await runAsSystem(() => Property.exists({ _id: key.propertyId, status: 'active' }));
    if (!property) throw forbidden('The property of this API key is not open');
    // To the minute is enough, and saves a write on every call.
    await runAsSystem(() => ApiKey.updateOne({ _id: key._id, $or: [{ lastUsedAt: null }, { lastUsedAt: { $lt: new Date(Date.now() - 60_000) } }] }, { $set: { lastUsedAt: new Date() } }, { timestamps: false }));
  }

  /** Checks the key, counts the call against its limit, scopes the data to its property and writes the call down. */
  const guarded = (scope: ApiScope) => ({
    config: {
      public: true,
      rateLimit: app.env.RATE_LIMIT_ENABLED ? { max: API_RATE_LIMIT, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: (r: FastifyRequest) => String(r.apiKey?._id ?? r.ip) } : (false as const),
    },
    onRequest: (request: FastifyRequest) => checkKey(request, scope),
    preHandler: (request: FastifyRequest, _reply: FastifyReply, done: () => void) => {
      const { orgId, propertyId } = request.apiKey!;
      enterTenant({ orgId: String(orgId), userId: null, allowedPropertyIds: [String(propertyId)] }, done);
    },
    onResponse: async (request: FastifyRequest, reply: FastifyReply) => {
      const key = request.apiKey;
      if (!key) return;
      await runAsSystem(() => ApiCall.create({ orgId: key.orgId, propertyId: key.propertyId, keyId: key._id, method: request.method, path: request.url.slice(0, 300), status: reply.statusCode, ms: Math.round(reply.elapsedTime) })).catch((err: unknown) => app.log.error(err, 'API call could not be logged'));
    },
  });
  const notPast = (property: PropertyInfo, day: string, field: string) => {
    if (day < property.day.calendarDay) throw invalid({ [field]: 'This day has passed' });
  };

  // ---- Availability ------------------------------------------------------------------------------------------------

  app.get('/api/v1/public/availability', guarded('availability.read'), async (request) => {
    const query = publicAvailabilitySchema.parse(request.query);
    const { scope, property } = await scopeOf(String(request.apiKey!.propertyId));
    notPast(property, query.from, 'from');
    const [found, taxes, types, p] = await Promise.all([
      searchAvailability(scope, { arrival: query.from, departure: query.to, adults: query.adults, children: query.children }),
      loadTaxRules(scope),
      UnitType.find({ propertyId: scope.propertyId }).select('description').lean<{ _id: Types.ObjectId; description?: string }[]>(),
      Property.findOne({ _id: scope.propertyId }).lean<PropertyDoc>(),
    ]);
    const about = new Map(types.map((t) => [String(t._id), t.description ?? '']));
    const result: PublicAvailability = {
      property: {
        name: p!.name,
        currency: p!.currency ?? 'AED',
        checkInTime: p!.checkInTime ?? '14:00',
        checkOutTime: p!.checkOutTime ?? '11:00',
        policies: Object.fromEntries(POLICY_TOPICS.flatMap((k) => (p!.policies?.[k] ? [[k, p!.policies[k]]] : []))),
      },
      from: found.arrival,
      to: found.departure,
      nights: found.nights,
      unitTypes: found.types.map((t) => ({
        id: t.unitTypeId,
        name: t.name,
        description: about.get(t.unitTypeId) ?? '',
        category: t.category,
        available: t.freeUnits.filter((u) => u.status !== 'out_of_order').length,
        plans: t.plans
          .filter((plan) => plan.stayOk)
          .map((plan) => {
            const lines = computeTaxes(taxes, { accommodation: plan.total, extras: 0 }, found.nights, 1);
            const total = plan.total + lines.reduce((s, l) => s + (l.inclusive ? 0 : l.amount), 0);
            const taxTotal = lines.reduce((s, l) => s + l.amount, 0);
            return { ratePlanId: plan.ratePlanId, name: plan.name, mealPlan: plan.mealPlan, minStay: plan.minStay, cancellation: plan.cancellation, net: total - taxTotal, taxes: taxTotal, total };
          }),
      })),
    };
    return ok(result);
  });

  // ---- Bookings ----------------------------------------------------------------------------------------------------

  async function publicRecord(b: BookingRow): Promise<PublicBooking> {
    const types = await UnitType.find({ _id: { $in: b.units.map((u) => u.unitTypeId) } }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>();
    const names = new Map(types.map((t) => [String(t._id), t.name]));
    return {
      reference: b.confirmationNo,
      status: b.status,
      arrival: b.arrival,
      departure: b.departure,
      nights: b.nights,
      units: b.units.map((u) => ({ unitType: names.get(String(u.unitTypeId)) ?? '', ratePlan: u.planSnapshot?.name ?? 'Base rate', adults: u.adults, children: u.children })),
      currency: 'AED',
      total: b.total,
      cancellation: b.cancellation ? { fee: b.cancellation.penalty, refundDue: b.cancellation.refundDue } : null,
    };
  }

  app.post('/api/v1/public/bookings', guarded('bookings.create'), async (request, reply) => {
    const key = String(request.headers['idempotency-key'] ?? '');
    if (!/^[\x21-\x7e]{8,100}$/.test(key)) throw invalid({ 'Idempotency-Key': 'Send this header with 8 to 100 characters, a new one for each booking' });
    const order = publicBookingSchema.parse(request.body);
    const { scope, property } = await scopeOf(String(request.apiKey!.propertyId));

    const claim = await claimKey(scope, key, sha256(JSON.stringify(order)));
    if (claim.booking) return reply.header('idempotent-replayed', 'true').send(ok(await publicRecord(claim.booking)));
    let row: BookingRow;
    try {
      notPast(property, order.arrival, 'arrival');
      row = await placeOrder(scope, property, order, claim.row.bookingId);
    } catch (e) {
      // Nothing was booked, so the same key may be used for the corrected request.
      await IdempotencyKey.deleteOne({ _id: claim.row._id });
      throw e;
    }
    await writeAudit({ action: 'booking.create', entity: 'booking', entityId: String(row._id), propertyId: String(scope.propertyId), changes: [{ field: 'confirmationNo', from: null, to: row.confirmationNo }, { field: 'website API key', from: null, to: request.apiKey!.name }] });
    await bookingCreated(app, row, true);
    return reply.status(201).send(ok(await publicRecord(row)));
  });

  app.post<{ Params: { ref: string } }>('/api/v1/public/bookings/:ref/cancel', guarded('bookings.cancel'), async (request) => {
    const { reason } = publicCancelSchema.parse(request.body ?? {});
    const { scope, property } = await scopeOf(String(request.apiKey!.propertyId));
    // Only what the website booked: a reference of another channel looks like one that does not exist.
    const booking = await Booking.findOne({ propertyId: scope.propertyId, confirmationNo: request.params.ref, source: 'website' }).lean<BookingRow>();
    if (!booking) throw notFound('Booking');
    if (booking.status !== 'cancelled') {
      await closeBooking(scope, property, String(booking._id), 'cancelled', reason || 'Cancelled on the website', false, 'refund');
      await bookingCancelled(app, await loadBooking(scope, String(booking._id)));
    }
    return ok(await publicRecord(await loadBooking(scope, String(booking._id))));
  });
}

type IdempotencyRow = IdempotencyDoc & { _id: Types.ObjectId };
/** Either the booking an earlier request with this key made, or the right to make it. */
async function claimKey(scope: Scope, key: string, requestHash: string): Promise<{ booking: BookingRow | null; row: IdempotencyRow }> {
  try {
    const doc = await IdempotencyKey.create({ ...scope, key, requestHash, bookingId: new Types.ObjectId() });
    return { booking: null, row: doc.toObject() as unknown as IdempotencyRow };
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
  }
  const running = () => new AppError('conflict', 'A request with this Idempotency-Key is still running. Try again in a moment.', undefined, 5);
  const row = await IdempotencyKey.findOne({ propertyId: scope.propertyId, key }).lean<IdempotencyRow>();
  if (!row) throw running();
  if (row.requestHash !== requestHash) throw conflict('This Idempotency-Key was already used for a different booking');
  const booking = await Booking.findOne({ _id: row.bookingId, propertyId: scope.propertyId }).lean<BookingRow>();
  if (booking) return { booking, row };
  if (Date.now() - +row.updatedAt < STALE_MS) throw running();
  const mine = await IdempotencyKey.updateOne({ _id: row._id, updatedAt: row.updatedAt }, { $set: { updatedAt: new Date() } });
  if (mine.modifiedCount === 0) throw running();
  // The nights the stopped request may have taken.
  await releaseBooking(row.bookingId);
  return { booking: null, row };
}

/** Picks a unit for each line and books them. When somebody else takes one in the same moment, the next one is tried. */
async function placeOrder(scope: Scope, property: PropertyInfo, order: Order, bookingId: Types.ObjectId): Promise<BookingRow> {
  const { guest: g } = order;
  if (g.nationality && !COUNTRY_CODES.includes(g.nationality)) throw invalid({ 'guest.nationality': 'Use a two-letter ISO country code' });
  const phone = /^(\+|00)/.test(g.phone) ? normalizePhone(g.phone) : null;
  if (!phone) throw invalid({ 'guest.phone': 'Send the number with its country code, like +971501234567' });
  const known = await Guest.find({ $or: [{ email: g.email }, { phone }] }).select('firstName lastName email blacklisted').lean<{ _id: Types.ObjectId; firstName: string; lastName: string; email: string; blacklisted: boolean }[]>();
  // Without saying why: the reason is for staff only.
  if (known.some((k) => k.blacklisted)) throw conflict(NOT_ONLINE);
  const nameOf = (x: { firstName: string; lastName: string }) => `${x.firstName} ${x.lastName}`.toLowerCase();
  const same = known.find((k) => k.email === g.email && nameOf(k) === nameOf(g));

  for (let tries = 1; ; tries++) {
    const used = new Set<string>();
    const units = [];
    for (const [i, line] of order.units.entries()) {
      const { types } = await searchAvailability(scope, { arrival: order.arrival, departure: order.departure, adults: line.adults, children: line.children });
      const type = types.find((t) => t.unitTypeId === line.unitTypeId);
      if (!type) throw invalid({ [`units.${i}.unitTypeId`]: 'This unit type does not exist' });
      if (!type.plans.some((p) => p.ratePlanId === line.ratePlanId)) throw invalid({ [`units.${i}.ratePlanId`]: 'This rate plan does not belong to the unit type' });
      // The smallest that fits, so that the big ones stay free for big parties.
      const unit = type.freeUnits.filter((u) => u.status !== 'out_of_order' && !used.has(u.id)).sort((a, b) => a.maxAdults + a.maxChildren - (b.maxAdults + b.maxChildren))[0];
      if (!unit) throw conflict(SOLD_OUT);
      used.add(unit.id);
      units.push({ unitId: unit.id, ratePlanId: line.ratePlanId, adults: line.adults, children: line.children });
    }
    const stay = { arrival: order.arrival, departure: order.departure, units, extras: [], discount: null };
    if (order.expectedTotal !== undefined) {
      const { price } = await resolveStay(scope, stay);
      // Taxes are rounded once per booking, so the sum of several units may be off by a few fils.
      if (Math.abs(price.grandTotal - order.expectedTotal) > (units.length > 1 ? 100 : 0)) throw new AppError('conflict', `The price has changed to ${price.grandTotal}. Show it to the guest and send it as expectedTotal.`, { expectedTotal: String(price.grandTotal) });
    }
    const created = same ? null : await Guest.create({ firstName: g.firstName, lastName: g.lastName, email: g.email, phone, nationality: g.nationality ?? '' });
    try {
      return await createBooking(scope, property, { ...stay, guestId: String(same?._id ?? created!._id), source: 'website', specialRequests: order.specialRequests }, { bookingId });
    } catch (e) {
      if (created) await Guest.deleteOne({ _id: created._id });
      if (!(e instanceof AppError && e.code === 'conflict') || tries >= 3) throw e;
    }
  }
}
