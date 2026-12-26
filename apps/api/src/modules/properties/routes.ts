import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TIMEZONE, createPropertySchema, daysBetween, updatePropertySchema } from '@resort/shared';
import type { Permission, PropertyRecord } from '@resort/shared';
import { z } from 'zod';
import { hasPermission } from '../../auth/access';
import { conflict, forbidden, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { requireOrgContext } from '../../tenancy/context';
import { softDeleteDoc } from '../../tenancy/plugin';
import { diffChanges, writeAudit } from '../audit/service';
import { FileDoc } from '../files/model';
import { receiveUpload } from '../files/upload';
import { todayInZone } from '../bookings/service';
import { scopeOf } from '../bookings/routes';
import { Property } from '../identity/models';
import type { PropertyDoc } from '../identity/models';
import { dashboardOf } from './dashboard';
import { countsByProperty, propertyOverview, propertyStats, toPropertyRecord, uniqueIdentity } from './service';

type Row = PropertyDoc & { _id: Types.ObjectId };

const idParam = (id: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound('Property');
  return new Types.ObjectId(id);
};

/** Fields the audit trail records for a property edit (nested objects are compared as a whole). */
const AUDITED = [
  'name',
  'slug',
  'code',
  'type',
  'status',
  'address',
  'location',
  'geo',
  'contact',
  'checkInTime',
  'checkOutTime',
  'weekendDays',
  'earlyCheckInFee',
  'lateCheckOutFee',
  'taxProfile',
  'invoiceSettings',
  'policies',
  'options',
] as const;

const isDuplicate = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: number }).code === 11000;

/** Flattens a partial update into dotted `$set` paths so editing one address line keeps the others. */
function flatten(input: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && key !== 'geo') Object.assign(out, flatten(value as Record<string, unknown>, path));
    else out[path] = value;
  }
  return out;
}

export function propertyRoutes(app: FastifyInstance): void {
  async function load(propertyId: string): Promise<Row> {
    const doc = await Property.findOne({ _id: idParam(propertyId) }).lean<Row>();
    if (!doc) throw notFound('Property');
    return doc;
  }

  async function record(doc: Row): Promise<PropertyRecord> {
    const counts = (await countsByProperty([doc._id])).get(String(doc._id));
    return toPropertyRecord(app, doc, counts);
  }

  const canManage = (request: { auth?: Parameters<typeof hasPermission>[0] }): boolean =>
    request.auth ? hasPermission(request.auth, 'properties.manage') : false;

  // The properties the caller can see, with unit counts. Drafts show only to people who may finish them.
  app.get('/api/v1/properties', { config: { permission: 'properties.view' } }, async (request) => {
    const ctx = requireOrgContext();
    const where: Record<string, unknown> = {};
    if (ctx.allowedPropertyIds) where._id = { $in: ctx.allowedPropertyIds.map((id) => new Types.ObjectId(id)) };
    if (!canManage(request)) where.status = { $ne: 'draft' };
    const rows = await Property.find(where).sort({ name: 1 }).lean<Row[]>();
    const counts = await countsByProperty(rows.map((r) => r._id));
    const data = await Promise.all(rows.map((r) => toPropertyRecord(app, r, counts.get(String(r._id)))));
    return ok(data, { page: 1, pageSize: data.length, total: data.length });
  });

  // Today's numbers for each property the caller can see. Keyed by property id on the web.
  app.get('/api/v1/properties/stats', { config: { permission: 'properties.view' } }, async (request) => {
    const ctx = requireOrgContext();
    const where: Record<string, unknown> = { status: { $ne: 'draft' } };
    if (ctx.allowedPropertyIds) where._id = { $in: ctx.allowedPropertyIds.map((id) => new Types.ObjectId(id)) };
    const rows = await Property.find(where).select('_id').lean<{ _id: Types.ObjectId }[]>();
    const money = request.auth ? hasPermission(request.auth, 'reports.financial.view') : false;
    return ok(await propertyStats(rows.map((r) => r._id), money));
  });

  // One property's dashboard for its open business day. Money is left out for people who may not see it.
  app.get<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/dashboard', { config: { permission: 'properties.view' } }, async (request) => {
    const { propertyId } = request.params;
    const { scope, property } = await scopeOf(propertyId);
    const can = (p: Permission) => Boolean(request.auth && hasPermission(request.auth, p, propertyId));
    return ok(await dashboardOf(scope, property, { financial: can('reports.financial.view'), payments: can('payments.view'), expenses: can('expenses.view'), approve: can('expenses.approve'), approvesOwn: can('expenses.override'), documents: can('employees.documents.view'), userId: new Types.ObjectId(request.auth!.userId) }));
  });

  // Combined and per-property figures for a period (default: the month so far), worked out from the bookings.
  app.get('/api/v1/properties/overview', { config: { permission: 'reports.financial.view' } }, async (request) => {
    const ctx = requireOrgContext();
    const raw = request.query as { from?: string; to?: string };
    const date = z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.coerce.date()]);
    const query = z.object({ from: date.optional(), to: date.optional() }).safeParse(raw);
    if (!query.success) throw invalid({ from: 'Use ISO dates for from and to' });
    const day = (v: string | Date | undefined) => (v instanceof Date ? todayInZone(DEFAULT_TIMEZONE, v) : v);
    const from = day(query.data.from);
    const to = day(query.data.to);
    if (from && from > (to ?? todayInZone(DEFAULT_TIMEZONE))) throw invalid({ from: 'The start must be before the end' });
    if (from && daysBetween(from, to ?? todayInZone(DEFAULT_TIMEZONE)) > 731) throw invalid({ from: 'Ask for two years at most' });

    const where: Record<string, unknown> = { status: 'active' };
    if (ctx.allowedPropertyIds) where._id = { $in: ctx.allowedPropertyIds.map((id) => new Types.ObjectId(id)) };
    const rows = await Property.find(where).sort({ name: 1 }).select('name timezone').lean<{ _id: Types.ObjectId; name: string; timezone?: string }[]>();
    return ok(await propertyOverview(rows, { from, to }));
  });

  // Starts the wizard: a draft with a generated slug and code, finished (or abandoned) later.
  app.post('/api/v1/properties', { config: { permission: 'properties.manage' } }, async (request, reply) => {
    const ctx = requireOrgContext();
    if (ctx.allowedPropertyIds) throw forbidden('Only organization-wide owners and managers can add properties');
    const body = createPropertySchema.parse(request.body);
    let doc;
    for (let attempt = 0; ; attempt++) {
      const identity = await uniqueIdentity(body.name);
      try {
        doc = await Property.create({ name: body.name, type: body.type, status: 'draft', setupStep: 'details', ...identity });
        break;
      } catch (e) {
        // Two people adding at once can pick the same code; try again with fresh data.
        if (!isDuplicate(e) || attempt >= 2) throw isDuplicate(e) ? conflict('Could not generate a unique code, try again') : e;
      }
    }
    await writeAudit({ action: 'property.create', entity: 'property', entityId: String(doc._id), propertyId: String(doc._id) });
    return reply.status(201).send(ok(await record(doc.toObject() as Row)));
  });

  app.get<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId', { config: { permission: 'properties.view' } }, async (request) => {
    const doc = await load(request.params.propertyId);
    if (doc.status === 'draft' && !canManage(request)) throw notFound('Property');
    return ok(await record(doc));
  });

  app.patch<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId', { config: { permission: 'properties.manage' } }, async (request) => {
    const body = updatePropertySchema.parse(request.body);
    const before = await load(request.params.propertyId);
    if (body.status === 'active' && before.status === 'draft') throw invalid({ status: 'Finish setup to open a draft property' });
    const set = flatten(body as Record<string, unknown>);
    if (Object.keys(set).length > 0) {
      try {
        await Property.updateOne({ _id: before._id }, { $set: set });
      } catch (e) {
        if (isDuplicate(e)) throw conflict('That web address or code is already used by another property');
        throw e;
      }
    }
    const after = await load(request.params.propertyId);
    await writeAudit({
      action: 'property.update',
      entity: 'property',
      entityId: String(before._id),
      propertyId: String(before._id),
      changes: diffChanges(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, AUDITED),
    });
    return ok(await record(after));
  });

  // Finishing the wizard: checks what a working property needs, then opens it.
  app.post<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/activate', { config: { permission: 'properties.manage' } }, async (request) => {
    const doc = await load(request.params.propertyId);
    if (doc.status === 'active') return ok(await record(doc));
    const counts = (await countsByProperty([doc._id])).get(String(doc._id)) ?? { unitTypes: 0, units: 0 };
    const missing: Record<string, string> = {};
    if (!doc.location && !doc.address?.city) missing.location = 'Add a location or city';
    if (!doc.checkInTime || !doc.checkOutTime) missing.checkInTime = 'Set check-in and check-out times';
    if (counts.unitTypes === 0) missing.unitTypes = 'Add at least one unit type';
    if (counts.units === 0) missing.units = 'Add at least one unit';
    if (Object.keys(missing).length > 0) throw invalid(missing, 'The property is not ready to open yet');
    await Property.updateOne({ _id: doc._id }, { $set: { status: 'active', setupStep: 'staff' } });
    await writeAudit({
      action: 'property.activate',
      entity: 'property',
      entityId: String(doc._id),
      propertyId: String(doc._id),
      changes: [{ field: 'status', from: doc.status, to: 'active' }],
    });
    return ok(await record(await load(request.params.propertyId)));
  });

  // Only an unfinished draft can be thrown away; a live property is archived by editing its status.
  app.delete<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId', { config: { permission: 'properties.manage' } }, async (request, reply) => {
    const doc = await Property.findOne({ _id: idParam(request.params.propertyId) });
    if (!doc) throw notFound('Property');
    if (doc.status !== 'draft') throw conflict('Only a draft can be deleted. Archive a live property instead.');
    await softDeleteDoc(doc);
    await writeAudit({ action: 'property.delete', entity: 'property', entityId: String(doc._id), propertyId: String(doc._id) });
    return reply.status(204).send();
  });

  // Photos: upload adds to the end (the first photo is the cover); PUT reorders; DELETE removes.
  app.post<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/photos', { config: { permission: 'properties.manage' } }, async (request) => {
    const before = await load(request.params.propertyId);
    if ((before.photoIds ?? []).length >= 20) throw invalid({ file: 'A property can have at most 20 photos' });
    const file = await receiveUpload(app, request, {
      mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      propertyId: request.params.propertyId,
      auditAction: 'property.photo_add',
    });
    await Property.updateOne({ _id: before._id }, { $push: { photoIds: file._id } });
    return ok(await record(await load(request.params.propertyId)));
  });

  app.put<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/photos', { config: { permission: 'properties.manage' } }, async (request) => {
    const { photoIds } = z.object({ photoIds: z.array(z.string().regex(/^[0-9a-f]{24}$/)).max(20) }).parse(request.body);
    const before = await load(request.params.propertyId);
    const current = (before.photoIds ?? []).map(String).sort();
    if (JSON.stringify([...photoIds].sort()) !== JSON.stringify(current)) throw invalid({ photoIds: 'The list must contain exactly the current photos' });
    await Property.updateOne({ _id: before._id }, { $set: { photoIds: photoIds.map((id) => new Types.ObjectId(id)) } });
    await writeAudit({ action: 'property.photo_order', entity: 'property', entityId: String(before._id), propertyId: String(before._id) });
    return ok(await record(await load(request.params.propertyId)));
  });

  app.delete<{ Params: { propertyId: string; fileId: string } }>('/api/v1/properties/:propertyId/photos/:fileId', { config: { permission: 'properties.manage' } }, async (request) => {
    const before = await load(request.params.propertyId);
    const { fileId } = request.params;
    if (!(before.photoIds ?? []).some((id) => String(id) === fileId)) throw notFound('Photo');
    await Property.updateOne({ _id: before._id }, { $pull: { photoIds: new Types.ObjectId(fileId) } });
    const file = await FileDoc.findById(fileId);
    if (file) await softDeleteDoc(file);
    await writeAudit({ action: 'property.photo_remove', entity: 'property', entityId: String(before._id), propertyId: String(before._id) });
    return ok(await record(await load(request.params.propertyId)));
  });

  // The logo on invoices. The old file is kept: documents already issued show the logo they were issued with.
  app.post<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/logo', { config: { permission: 'properties.manage' } }, async (request) => {
    const before = await load(request.params.propertyId);
    const file = await receiveUpload(app, request, { mimeTypes: ['image/jpeg', 'image/png'], propertyId: request.params.propertyId, auditAction: 'property.logo' });
    await Property.updateOne({ _id: before._id }, { $set: { logoFileId: file._id } });
    return ok(await record(await load(request.params.propertyId)));
  });

  app.delete<{ Params: { propertyId: string } }>('/api/v1/properties/:propertyId/logo', { config: { permission: 'properties.manage' } }, async (request) => {
    const before = await load(request.params.propertyId);
    await Property.updateOne({ _id: before._id }, { $set: { logoFileId: null } });
    await writeAudit({ action: 'property.logo_remove', entity: 'property', entityId: String(before._id), propertyId: String(before._id) });
    return ok(await record(await load(request.params.propertyId)));
  });
}
