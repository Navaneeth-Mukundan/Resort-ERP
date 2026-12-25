import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { createUnitsSchema, unitTypeSchema, updateUnitSchema, updateUnitTypeSchema } from '@resort/shared';
import { conflict, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { softDeleteDoc } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import { Property } from '../identity/models';
import { Unit, UnitType } from './models';
import { toUnitRecord, toUnitTypeRecord } from './service';

const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

/** Unit types and units of one property. The manual list lives here; the Excel import builds on it later. */
export function unitRoutes(app: FastifyInstance): void {
  async function requireProperty(propertyId: string): Promise<Types.ObjectId> {
    const exists = await Property.exists({ _id: oid(propertyId, 'Property') });
    if (!exists) throw notFound('Property');
    return new Types.ObjectId(propertyId);
  }

  async function unitCounts(propertyId: Types.ObjectId): Promise<Map<string, number>> {
    const rows = await Unit.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { propertyId } },
      { $group: { _id: '$unitTypeId', n: { $sum: 1 } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), r.n]));
  }

  type P = { Params: { propertyId: string } };

  app.get<P>('/api/v1/properties/:propertyId/unit-types', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const [rows, counts] = await Promise.all([UnitType.find({ propertyId }).sort({ name: 1 }).lean(), unitCounts(propertyId)]);
    return ok(rows.map((r) => toUnitTypeRecord(r as never, counts.get(String(r._id)) ?? 0)));
  });

  app.post<P>('/api/v1/properties/:propertyId/unit-types', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = unitTypeSchema.parse(request.body);
    const doc = await UnitType.create({ ...body, propertyId });
    await writeAudit({ action: 'unit_type.create', entity: 'unit_type', entityId: String(doc._id), propertyId: String(propertyId) });
    return reply.status(201).send(ok(toUnitTypeRecord(doc.toObject() as never, 0)));
  });

  app.patch<P & { Params: { typeId: string } }>(
    '/api/v1/properties/:propertyId/unit-types/:typeId',
    { config: { permission: 'units.manage' } },
    async (request) => {
      const propertyId = await requireProperty(request.params.propertyId);
      const body = updateUnitTypeSchema.parse(request.body);
      const doc = await UnitType.findOneAndUpdate({ _id: oid(request.params.typeId, 'Unit type'), propertyId }, { $set: body }, { returnDocument: 'after' }).lean();
      if (!doc) throw notFound('Unit type');
      await writeAudit({ action: 'unit_type.update', entity: 'unit_type', entityId: String(doc._id), propertyId: String(propertyId) });
      return ok(toUnitTypeRecord(doc as never, (await unitCounts(propertyId)).get(String(doc._id)) ?? 0));
    },
  );

  app.delete<P & { Params: { typeId: string } }>(
    '/api/v1/properties/:propertyId/unit-types/:typeId',
    { config: { permission: 'units.manage' } },
    async (request, reply) => {
      const propertyId = await requireProperty(request.params.propertyId);
      const doc = await UnitType.findOne({ _id: oid(request.params.typeId, 'Unit type'), propertyId });
      if (!doc) throw notFound('Unit type');
      if ((await Unit.countDocuments({ propertyId, unitTypeId: doc._id })) > 0) {
        throw conflict('Move or remove the units of this type first');
      }
      await softDeleteDoc(doc);
      await writeAudit({ action: 'unit_type.delete', entity: 'unit_type', entityId: String(doc._id), propertyId: String(propertyId) });
      return reply.status(204).send();
    },
  );

  app.get<P>('/api/v1/properties/:propertyId/units', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const rows = await Unit.find({ propertyId }).sort({ name: 1 }).limit(2000).lean();
    return ok(rows.map((r) => toUnitRecord(r as never)));
  });

  // Adds many units of one type in a single step: the wizard's manual list (one name per line).
  app.post<P>('/api/v1/properties/:propertyId/units', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = createUnitsSchema.parse(request.body);
    const type = await UnitType.exists({ _id: new Types.ObjectId(body.unitTypeId), propertyId });
    if (!type) throw invalid({ unitTypeId: 'Unit type not found' });

    const names = [...new Set(body.names.map((n) => n.trim()).filter(Boolean))];
    const existing = new Set((await Unit.find({ propertyId, name: { $in: names } }).select('name').lean()).map((u) => u.name.toLowerCase()));
    const clashes = names.filter((n) => existing.has(n.toLowerCase()));
    if (clashes.length > 0) throw invalid({ names: `Already exists: ${clashes.slice(0, 5).join(', ')}` });

    const docs = await Unit.insertMany(names.map((name) => ({ name, propertyId, unitTypeId: type._id })));
    await writeAudit({
      action: 'unit.create',
      entity: 'unit',
      entityId: String(docs[0]?._id),
      propertyId: String(propertyId),
      changes: [{ field: 'count', from: null, to: docs.length }],
    });
    return reply.status(201).send(ok(docs.map((d) => toUnitRecord(d.toObject() as never))));
  });

  app.patch<P & { Params: { unitId: string } }>('/api/v1/properties/:propertyId/units/:unitId', { config: { permission: 'units.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = updateUnitSchema.parse(request.body);
    const set: Record<string, unknown> = {};
    if (body.name !== undefined) set.name = body.name;
    if (body.unitTypeId !== undefined) {
      if (!(await UnitType.exists({ _id: new Types.ObjectId(body.unitTypeId), propertyId }))) throw invalid({ unitTypeId: 'Unit type not found' });
      set.unitTypeId = new Types.ObjectId(body.unitTypeId);
    }
    const doc = await Unit.findOneAndUpdate({ _id: oid(request.params.unitId, 'Unit'), propertyId }, { $set: set }, { returnDocument: 'after' }).lean();
    if (!doc) throw notFound('Unit');
    await writeAudit({ action: 'unit.update', entity: 'unit', entityId: String(doc._id), propertyId: String(propertyId) });
    return ok(toUnitRecord(doc as never));
  });

  app.delete<P & { Params: { unitId: string } }>('/api/v1/properties/:propertyId/units/:unitId', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const doc = await Unit.findOne({ _id: oid(request.params.unitId, 'Unit'), propertyId });
    if (!doc) throw notFound('Unit');
    await softDeleteDoc(doc);
    await writeAudit({ action: 'unit.delete', entity: 'unit', entityId: String(doc._id), propertyId: String(propertyId) });
    return reply.status(204).send();
  });
}
