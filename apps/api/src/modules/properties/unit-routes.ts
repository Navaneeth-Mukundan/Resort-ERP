import { assertNoUpcomingBookings } from '../bookings/service';
import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import {
  bulkUnitsSchema,
  createBlockSchema,
  createUnitsSchema,
  duplicateUnitSchema,
  unitTypeSchema,
  updateUnitSchema,
  updateUnitTypeSchema,
} from '@resort/shared';
import { conflict, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { softDeleteDoc } from '../../tenancy/plugin';
import { writeAudit } from '../audit/service';
import { FileDoc } from '../files/model';
import { receiveUpload } from '../files/upload';
import { UnitNight } from '../bookings/models';
import { Property } from '../identity/models';
import { Unit, UnitBlock, UnitType } from './models';
import type { UnitDoc } from './models';
import { currentBlocks, hydrateUnits, propertyToday, toBlockRecord, toUnitTypeRecord, unitCountsByType } from './units-service';

const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

const unitListConfig: ListConfig = {
  sortable: ['name', 'createdAt', 'bedrooms', 'category'],
  filterable: { unitTypeId: 'objectId', category: 'string', active: 'boolean', floor: 'string' },
  searchable: ['name', 'floor', 'notes'],
  defaultSort: 'name:asc',
};

const MAX_PHOTOS = 12;

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Unit names are unique per property, ignoring case ("v-3" and "V-3" are the same unit). */
const sameName = (name: string) => new RegExp(`^${escapeRegex(name)}$`, 'i');

/** Unit types and units of one property: list, edit, duplicate, bulk changes, photos and out-of-order blocks. */
export function unitRoutes(app: FastifyInstance): void {
  async function requireProperty(propertyId: string): Promise<Types.ObjectId> {
    const exists = await Property.exists({ _id: oid(propertyId, 'Property') });
    if (!exists) throw notFound('Property');
    return new Types.ObjectId(propertyId);
  }

  async function loadUnit(propertyId: Types.ObjectId, unitId: string) {
    const doc = await Unit.findOne({ _id: oid(unitId, 'Unit'), propertyId });
    if (!doc) throw notFound('Unit');
    return doc;
  }

  async function record(propertyId: Types.ObjectId, id: Types.ObjectId) {
    const doc = await Unit.findOne({ _id: id, propertyId }).lean<UnitDoc & { _id: Types.ObjectId }>();
    if (!doc) throw notFound('Unit');
    return (await hydrateUnits(app, propertyId, [doc]))[0]!;
  }

  type P = { Params: { propertyId: string } };
  type PU = { Params: { propertyId: string; unitId: string } };

  // ------------------------------------------------------------------ unit types
  app.get<P>('/api/v1/properties/:propertyId/unit-types', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const [rows, counts] = await Promise.all([UnitType.find({ propertyId }).sort({ name: 1 }).lean(), unitCountsByType(propertyId)]);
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
      // Units follow their type's category.
      if (body.category) await Unit.updateMany({ propertyId, unitTypeId: doc._id }, { $set: { category: body.category } });
      await writeAudit({ action: 'unit_type.update', entity: 'unit_type', entityId: String(doc._id), propertyId: String(propertyId) });
      return ok(toUnitTypeRecord(doc as never, (await unitCountsByType(propertyId)).get(String(doc._id)) ?? 0));
    },
  );

  app.delete<P & { Params: { typeId: string } }>(
    '/api/v1/properties/:propertyId/unit-types/:typeId',
    { config: { permission: 'units.manage' } },
    async (request, reply) => {
      const propertyId = await requireProperty(request.params.propertyId);
      const doc = await UnitType.findOne({ _id: oid(request.params.typeId, 'Unit type'), propertyId });
      if (!doc) throw notFound('Unit type');
      if ((await Unit.countDocuments({ propertyId, unitTypeId: doc._id })) > 0) throw conflict('Move or remove the units of this type first');
      await softDeleteDoc(doc);
      await writeAudit({ action: 'unit_type.delete', entity: 'unit_type', entityId: String(doc._id), propertyId: String(propertyId) });
      return reply.status(204).send();
    },
  );

  // ------------------------------------------------------------------ units
  app.get<P>('/api/v1/properties/:propertyId/units', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    // `status` means what staff see today: a unit with a block covering today is out of order.
    const query = { ...(request.query as Record<string, unknown>) };
    const statusRaw = query['filter[status]'];
    delete query['filter[status]'];
    const parsed = parseListQuery(query, unitListConfig);

    const and: QueryFilter<UnitDoc>[] = [{ propertyId }, parsed.filter as QueryFilter<UnitDoc>];
    if (typeof statusRaw === 'string' && statusRaw) {
      const wanted = statusRaw.split(',').filter((s) => ['vacant_clean', 'vacant_dirty', 'occupied', 'out_of_order'].includes(s));
      if (wanted.length === 0) throw invalid({ 'filter[status]': 'This filter is not supported' });
      const blocked = [...(await currentBlocks(propertyId, await propertyToday(propertyId))).keys()].map((id) => new Types.ObjectId(id));
      const plain = wanted.filter((s) => s !== 'out_of_order');
      const clauses: QueryFilter<UnitDoc>[] = [];
      if (plain.length) clauses.push({ status: { $in: plain }, _id: { $nin: blocked } } as QueryFilter<UnitDoc>);
      if (wanted.includes('out_of_order')) clauses.push({ $or: [{ status: 'out_of_order' }, { _id: { $in: blocked } }] } as QueryFilter<UnitDoc>);
      and.push({ $or: clauses });
    }
    const where = { $and: and };
    const [rows, total] = await Promise.all([
      Unit.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<(UnitDoc & { _id: Types.ObjectId })[]>(),
      Unit.countDocuments(where),
    ]);
    return ok(await hydrateUnits(app, propertyId, rows), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  app.get<PU>('/api/v1/properties/:propertyId/units/:unitId', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    return ok(await record(propertyId, oid(request.params.unitId, 'Unit')));
  });

  // Adds many units of one type in one step: the wizard's manual list (one name per line).
  app.post<P>('/api/v1/properties/:propertyId/units', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = createUnitsSchema.parse(request.body);
    const type = await UnitType.findOne({ _id: new Types.ObjectId(body.unitTypeId), propertyId }).lean();
    if (!type) throw invalid({ unitTypeId: 'Unit type not found' });

    const names = [...new Set(body.names.map((n) => n.trim()).filter(Boolean))];
    const existing = new Set((await Unit.find({ propertyId, name: { $in: names } }).select('name').lean()).map((u) => u.name.toLowerCase()));
    const clashes = names.filter((n) => existing.has(n.toLowerCase()));
    if (clashes.length > 0) throw invalid({ names: `Already exists: ${clashes.slice(0, 5).join(', ')}` });

    const docs = await Unit.insertMany(
      names.map((name) => ({ name, propertyId, unitTypeId: type._id, category: type.category, maxAdults: type.defaultOccupancy })),
    );
    await writeAudit({
      action: 'unit.create',
      entity: 'unit',
      entityId: String(docs[0]?._id),
      propertyId: String(propertyId),
      changes: [{ field: 'count', from: null, to: docs.length }],
    });
    return reply.status(201).send(ok(await hydrateUnits(app, propertyId, docs.map((d) => d.toObject() as never))));
  });

  app.patch<PU>('/api/v1/properties/:propertyId/units/:unitId', { config: { permission: 'units.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = updateUnitSchema.parse(request.body);
    const unit = await loadUnit(propertyId, request.params.unitId);
    const set: Record<string, unknown> = { ...body };
    if (body.unitTypeId !== undefined) {
      const type = await UnitType.findOne({ _id: new Types.ObjectId(body.unitTypeId), propertyId }).lean();
      if (!type) throw invalid({ unitTypeId: 'Unit type not found' });
      set.unitTypeId = type._id;
      set.category = type.category;
    }
    if (body.name !== undefined && body.name.toLowerCase() !== unit.name.toLowerCase()) {
      if (await Unit.exists({ propertyId, name: sameName(body.name), _id: { $ne: unit._id } })) throw invalid({ name: 'Another unit already has this name' });
    }
    if (body.status !== undefined && unit.status === 'occupied') throw conflict('An occupied unit changes status at check-out');
    if (body.active === false && unit.active !== false) await assertNoUpcomingBookings(propertyId, [unit._id]);
    await Unit.updateOne({ _id: unit._id }, { $set: set });
    await writeAudit({ action: 'unit.update', entity: 'unit', entityId: String(unit._id), propertyId: String(propertyId), changes: Object.keys(body).map((field) => ({ field, from: null, to: null })) });
    return ok(await record(propertyId, unit._id));
  });

  app.delete<PU>('/api/v1/properties/:propertyId/units/:unitId', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const doc = await loadUnit(propertyId, request.params.unitId);
    await assertNoUpcomingBookings(propertyId, [doc._id]);
    await softDeleteDoc(doc);
    await writeAudit({ action: 'unit.delete', entity: 'unit', entityId: String(doc._id), propertyId: String(propertyId) });
    return reply.status(204).send();
  });

  // A copy with a new name: same type, size, features and notes; no photos, no blocks.
  app.post<PU>('/api/v1/properties/:propertyId/units/:unitId/duplicate', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const { name } = duplicateUnitSchema.parse(request.body);
    const source = await Unit.findOne({ _id: oid(request.params.unitId, 'Unit'), propertyId }).lean<UnitDoc & { _id: Types.ObjectId }>();
    if (!source) throw notFound('Unit');
    if (await Unit.exists({ propertyId, name: sameName(name) })) throw invalid({ name: 'Another unit already has this name' });
    const copy = await Unit.create({
      propertyId,
      name,
      unitTypeId: source.unitTypeId,
      category: source.category,
      bedrooms: source.bedrooms,
      bathrooms: source.bathrooms,
      maxAdults: source.maxAdults,
      maxChildren: source.maxChildren,
      beds: source.beds,
      floor: source.floor,
      sizeM2: source.sizeM2,
      features: source.features,
      notes: source.notes,
      active: source.active,
    });
    await writeAudit({ action: 'unit.duplicate', entity: 'unit', entityId: String(copy._id), propertyId: String(propertyId), changes: [{ field: 'copiedFrom', from: null, to: String(source._id) }] });
    return reply.status(201).send(ok(await record(propertyId, copy._id)));
  });

  // Several units at once: status (clean or dirty) and/or active.
  app.post<P>('/api/v1/properties/:propertyId/units/bulk-update', { config: { permission: 'units.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const body = bulkUnitsSchema.parse(request.body);
    const ids = body.ids.map((id) => new Types.ObjectId(id));
    if (body.active === false) await assertNoUpcomingBookings(propertyId, ids);
    const set: Record<string, unknown> = {};
    if (body.status !== undefined) set.status = body.status;
    if (body.active !== undefined) set.active = body.active;
    // Occupied units keep their status until check-out.
    const filter: QueryFilter<UnitDoc> = { propertyId, _id: { $in: ids }, ...(body.status !== undefined ? { status: { $ne: 'occupied' as const } } : {}) };
    const result = await Unit.updateMany(filter, { $set: set });
    await writeAudit({
      action: 'unit.bulk_update',
      entity: 'unit',
      entityId: body.ids[0]!,
      propertyId: String(propertyId),
      changes: [...Object.entries(set).map(([field, to]) => ({ field, from: null, to })), { field: 'count', from: null, to: result.modifiedCount }],
    });
    return ok({ updated: result.modifiedCount, requested: ids.length });
  });

  // ------------------------------------------------------------------ photos
  app.post<PU>('/api/v1/properties/:propertyId/units/:unitId/photos', { config: { permission: 'units.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const unit = await loadUnit(propertyId, request.params.unitId);
    if ((unit.photoIds ?? []).length >= MAX_PHOTOS) throw invalid({ file: `A unit can have at most ${MAX_PHOTOS} photos` });
    const file = await receiveUpload(app, request, {
      mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      propertyId: request.params.propertyId,
      auditAction: 'unit.photo_add',
    });
    await Unit.updateOne({ _id: unit._id }, { $push: { photoIds: file._id } });
    return ok(await record(propertyId, unit._id));
  });

  app.delete<PU & { Params: { fileId: string } }>('/api/v1/properties/:propertyId/units/:unitId/photos/:fileId', { config: { permission: 'units.manage' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const unit = await loadUnit(propertyId, request.params.unitId);
    const { fileId } = request.params;
    if (!(unit.photoIds ?? []).some((id) => String(id) === fileId)) throw notFound('Photo');
    await Unit.updateOne({ _id: unit._id }, { $pull: { photoIds: new Types.ObjectId(fileId) } });
    const file = await FileDoc.findById(fileId);
    if (file) await softDeleteDoc(file);
    await writeAudit({ action: 'unit.photo_remove', entity: 'unit', entityId: String(unit._id), propertyId: String(propertyId) });
    return ok(await record(propertyId, unit._id));
  });

  // ------------------------------------------------------------------ out-of-order blocks
  app.get<PU>('/api/v1/properties/:propertyId/units/:unitId/blocks', { config: { permission: 'units.view' } }, async (request) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const unit = await loadUnit(propertyId, request.params.unitId);
    const rows = await UnitBlock.find({ propertyId, unitId: unit._id }).sort({ from: -1 }).limit(100).lean();
    return ok(rows.map((b) => toBlockRecord(b as never)));
  });

  app.post<PU>('/api/v1/properties/:propertyId/units/:unitId/blocks', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const unit = await loadUnit(propertyId, request.params.unitId);
    const body = createBlockSchema.parse(request.body);
    const doc = await UnitBlock.create({ ...body, propertyId, unitId: unit._id });
    // A booking may be saved at the same moment: look for guests' nights after the block exists, so one of the two always notices the other.
    const clash = await UnitNight.exists({ propertyId, unitId: unit._id, date: { $gte: body.from, $lte: body.to } });
    if (clash) {
      await UnitBlock.deleteOne({ _id: doc._id });
      throw conflict('This unit has bookings in these dates. Move or cancel them first.');
    }
    await writeAudit({
      action: 'unit.block',
      entity: 'unit',
      entityId: String(unit._id),
      propertyId: String(propertyId),
      changes: [{ field: 'outOfOrder', from: null, to: `${body.from} to ${body.to}: ${body.reason}` }],
    });
    return reply.status(201).send(ok(toBlockRecord(doc.toObject() as never)));
  });

  app.delete<PU & { Params: { blockId: string } }>('/api/v1/properties/:propertyId/units/:unitId/blocks/:blockId', { config: { permission: 'units.manage' } }, async (request, reply) => {
    const propertyId = await requireProperty(request.params.propertyId);
    const unit = await loadUnit(propertyId, request.params.unitId);
    const result = await UnitBlock.deleteOne({ _id: oid(request.params.blockId, 'Block'), propertyId, unitId: unit._id });
    if (result.deletedCount === 0) throw notFound('Block');
    await writeAudit({ action: 'unit.unblock', entity: 'unit', entityId: String(unit._id), propertyId: String(propertyId) });
    return reply.status(204).send();
  });
}
