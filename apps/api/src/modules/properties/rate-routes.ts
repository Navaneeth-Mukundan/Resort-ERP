import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { createRatePlanSchema, daysBetween, eachDay, nightlyRate, setRatesSchema, updateRatePlanSchema } from '@resort/shared';
import type { RateCalendarResult, RatePlanRecord } from '@resort/shared';
import { z } from 'zod';
import { invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { softDeleteDoc } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import { assertOffered, loadProperty } from '../bookings/service';
import { Property } from '../identity/models';
import { RateOverride, RatePlan, UnitType } from './models';
import type { RatePlanDoc } from './models';

type Row = RatePlanDoc & { _id: Types.ObjectId; propertyId: Types.ObjectId };

const MAX_CALENDAR_DAYS = 120;
const MAX_SET_DAYS = 366;

const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

function toRecord(doc: Row, typeName: string): RatePlanRecord {
  return {
    id: String(doc._id),
    propertyId: String(doc.propertyId),
    unitTypeId: String(doc.unitTypeId),
    unitTypeName: typeName,
    name: doc.name,
    baseRate: doc.baseRate,
    weekendRate: doc.weekendRate ?? null,
    weekendDays: doc.weekendDays ?? [5, 6],
    seasonalOverrides: (doc.seasonalOverrides ?? []).map((s) => ({ name: s.name, from: s.from, to: s.to, rate: s.rate, weekendRate: s.weekendRate ?? null })),
    minStay: doc.minStay ?? 1,
    maxStay: doc.maxStay ?? null,
    extraAdult: doc.extraAdult ?? 0,
    extraChild: doc.extraChild ?? 0,
    mealPlan: doc.mealPlan ?? 'room_only',
    cancellation: {
      policy: doc.cancellation?.policy ?? 'flexible',
      freeUntilDays: doc.cancellation?.freeUntilDays ?? 2,
      penaltyNights: doc.cancellation?.penaltyNights ?? 1,
    },
    active: doc.active ?? true,
  };
}

/** Rate plans and the rate calendar (per unit type and day). Money is integer fils everywhere. */
export function rateRoutes(app: FastifyInstance): void {
  type P = { Params: { propertyId: string } };

  async function requireProperty(propertyId: string): Promise<Types.ObjectId> {
    if (!(await Property.exists({ _id: oid(propertyId, 'Property') }))) throw notFound('Property');
    return new Types.ObjectId(propertyId);
  }

  async function typeNames(propertyId: Types.ObjectId): Promise<Map<string, string>> {
    const types = await UnitType.find({ propertyId }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>();
    return new Map(types.map((t) => [String(t._id), t.name]));
  }

  app.get<P>('/api/v1/properties/:propertyId/rate-plans', { config: { permission: 'rates.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const [rows, names] = await Promise.all([RatePlan.find({ propertyId }).sort({ name: 1 }).lean<Row[]>(), typeNames(propertyId)]);
    return ok(rows.map((r) => toRecord(r, names.get(String(r.unitTypeId)) ?? '')));
  });

  app.post<P>('/api/v1/properties/:propertyId/rate-plans', { config: { permission: 'rates.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = createRatePlanSchema.parse(request.body);
    assertOffered(await loadProperty(propertyId), 'mealPlans', body.mealPlan, 'mealPlan');
    const names = await typeNames(propertyId);
    if (!names.has(body.unitTypeId)) throw invalid({ unitTypeId: 'Unit type not found' });
    const doc = await RatePlan.create({ ...body, unitTypeId: new Types.ObjectId(body.unitTypeId), propertyId });
    await writeAudit({ action: 'rate_plan.create', entity: 'rate_plan', entityId: String(doc._id), propertyId: String(propertyId) });
    return reply.status(201).send(ok(toRecord(doc.toObject() as Row, names.get(body.unitTypeId) ?? '')));
  });

  app.patch<P & { Params: { planId: string } }>('/api/v1/properties/:propertyId/rate-plans/:planId', { config: { permission: 'rates.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = updateRatePlanSchema.parse(request.body);
    const names = await typeNames(propertyId);
    const set: Record<string, unknown> = { ...body };
    if (body.unitTypeId) {
      if (!names.has(body.unitTypeId)) throw invalid({ unitTypeId: 'Unit type not found' });
      set.unitTypeId = new Types.ObjectId(body.unitTypeId);
    }
    const existing = await RatePlan.findOne({ _id: oid(request.params.planId, 'Rate plan'), propertyId }).lean<Row>();
    if (!existing) throw notFound('Rate plan');
    if (body.mealPlan && body.mealPlan !== existing.mealPlan) assertOffered(await loadProperty(propertyId), 'mealPlans', body.mealPlan, 'mealPlan');
    const minStay = body.minStay ?? existing.minStay;
    const maxStay = body.maxStay === undefined ? existing.maxStay : body.maxStay;
    if (maxStay != null && maxStay < minStay) throw invalid({ maxStay: 'The maximum stay must not be below the minimum' });
    await RatePlan.updateOne({ _id: existing._id }, { $set: set });
    await writeAudit({
      action: 'rate_plan.update',
      entity: 'rate_plan',
      entityId: String(existing._id),
      propertyId: String(propertyId),
      changes: Object.keys(body).map((field) => ({ field, from: (existing as unknown as Record<string, unknown>)[field] ?? null, to: (body as Record<string, unknown>)[field] ?? null })),
    });
    const after = await RatePlan.findOne({ _id: existing._id }).lean<Row>();
    return ok(toRecord(after!, names.get(String(after!.unitTypeId)) ?? ''));
  });

  app.delete<P & { Params: { planId: string } }>('/api/v1/properties/:propertyId/rate-plans/:planId', { config: { permission: 'rates.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const doc = await RatePlan.findOne({ _id: oid(request.params.planId, 'Rate plan'), propertyId });
    if (!doc) throw notFound('Rate plan');
    await softDeleteDoc(doc);
    await writeAudit({ action: 'rate_plan.delete', entity: 'rate_plan', entityId: String(doc._id), propertyId: String(propertyId) });
    return reply.status(204).send();
  });

  // Price per unit type per day: a manual price if one was set, otherwise the type's first active rate plan.
  app.get<P>('/api/v1/properties/:propertyId/rate-calendar', { config: { permission: 'rates.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const query = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.coerce.number().int().min(1).max(MAX_CALENDAR_DAYS) }).safeParse(request.query);
    if (!query.success) throw invalid({ from: 'Give a start date (YYYY-MM-DD) and a number of days' });
    const { from, days } = query.data;
    const dates = eachDay(from, new Date(Date.parse(`${from}T00:00:00Z`) + (days - 1) * 86_400_000).toISOString().slice(0, 10));
    const to = dates[dates.length - 1]!;

    const [types, plans, overrides] = await Promise.all([
      UnitType.find({ propertyId }).sort({ name: 1 }).lean<{ _id: Types.ObjectId; name: string; baseRate: number }[]>(),
      RatePlan.find({ propertyId, active: true }).sort({ createdAt: 1 }).lean<Row[]>(),
      RateOverride.find({ propertyId, date: { $gte: from, $lte: to } }).lean<{ unitTypeId: Types.ObjectId; date: string; rate: number }[]>(),
    ]);
    const manual = new Map(overrides.map((o) => [`${o.unitTypeId}|${o.date}`, o.rate]));
    const result: RateCalendarResult = {
      from,
      to,
      rows: types.map((t) => {
        const plan = plans.find((p) => String(p.unitTypeId) === String(t._id));
        return {
          unitTypeId: String(t._id),
          unitTypeName: t.name,
          hasPlan: Boolean(plan),
          days: dates.map((date) => {
            const m = manual.get(`${t._id}|${date}`);
            if (plan) return { date, ...nightlyRate(plan, date, m) };
            return m != null ? { date, rate: m, source: 'manual' as const } : { date, rate: t.baseRate, source: 'type' as const };
          }),
        };
      }),
    };
    return ok(result);
  });

  // Select a range, set one price (or clear it). Replaces any manual prices already in the range.
  app.put<P>('/api/v1/properties/:propertyId/rate-calendar', { config: { permission: 'rates.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = setRatesSchema.parse(request.body);
    if (daysBetween(body.from, body.to) + 1 > MAX_SET_DAYS) throw invalid({ to: `Choose at most ${MAX_SET_DAYS} days at once` });
    const typeId = new Types.ObjectId(body.unitTypeId);
    if (!(await UnitType.exists({ _id: typeId, propertyId }))) throw invalid({ unitTypeId: 'Unit type not found' });

    await RateOverride.deleteMany({ propertyId, unitTypeId: typeId, date: { $gte: body.from, $lte: body.to } });
    const dates = eachDay(body.from, body.to);
    if (body.rate !== null) {
      await RateOverride.insertMany(dates.map((date) => ({ propertyId, unitTypeId: typeId, date, rate: body.rate })));
    }
    await writeAudit({
      action: body.rate === null ? 'rate_calendar.clear' : 'rate_calendar.set',
      entity: 'unit_type',
      entityId: body.unitTypeId,
      propertyId: String(propertyId),
      changes: [{ field: 'rate', from: null, to: body.rate }, { field: 'range', from: null, to: `${body.from} to ${body.to}` }],
    });
    return ok({ days: dates.length, rate: body.rate });
  });
}
