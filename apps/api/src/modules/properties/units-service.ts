import type { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import type { UnitBlockRecord, UnitRecord, UnitStatus, UnitTypeRecord } from '@resort/shared';
import { signFileUrl } from '../files/signing';
import { Property } from '../identity/models';
import { Unit, UnitBlock, UnitType } from './models';
import type { UnitBlockDoc, UnitDoc, UnitTypeDoc } from './models';

type Row<T> = T & { _id: Types.ObjectId };

/** Today's date at the property (`YYYY-MM-DD`), in its own time zone. */
export async function propertyToday(propertyId: Types.ObjectId): Promise<string> {
  const property = await Property.findOne({ _id: propertyId }).select('timezone').lean<{ timezone?: string }>();
  return todayIn(property?.timezone ?? 'Asia/Dubai');
}

export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const toBlockRecord = (b: Row<UnitBlockDoc>): UnitBlockRecord => ({
  id: String(b._id),
  unitId: String(b.unitId),
  from: b.from,
  to: b.to,
  reason: b.reason,
});

export const toUnitTypeRecord = (doc: Row<UnitTypeDoc>, unitCount: number): UnitTypeRecord => ({
  id: String(doc._id),
  propertyId: String(doc.propertyId),
  name: doc.name,
  category: doc.category,
  defaultOccupancy: doc.defaultOccupancy,
  baseRate: doc.baseRate,
  description: doc.description ?? '',
  unitCount,
});

/** Blocks covering `today`, keyed by unit id. */
export async function currentBlocks(propertyId: Types.ObjectId, today: string, unitIds?: Types.ObjectId[]): Promise<Map<string, Row<UnitBlockDoc>>> {
  const rows = await UnitBlock.find({
    propertyId,
    from: { $lte: today },
    to: { $gte: today },
    ...(unitIds ? { unitId: { $in: unitIds } } : {}),
  }).lean<Row<UnitBlockDoc>[]>();
  return new Map(rows.map((b) => [String(b.unitId), b]));
}

export function toUnitRecord(
  app: FastifyInstance,
  doc: Row<UnitDoc>,
  typeName: string,
  block: Row<UnitBlockDoc> | undefined,
): UnitRecord {
  const photos = (doc.photoIds ?? []).map((id) => ({ id: String(id), url: signFileUrl(app, String(id)).url }));
  const status = (doc.status ?? 'vacant_clean') as UnitStatus;
  return {
    id: String(doc._id),
    propertyId: String(doc.propertyId),
    unitTypeId: String(doc.unitTypeId),
    unitTypeName: typeName,
    name: doc.name,
    category: doc.category ?? 'room',
    bedrooms: doc.bedrooms ?? 1,
    bathrooms: doc.bathrooms ?? 1,
    maxAdults: doc.maxAdults ?? 2,
    maxChildren: doc.maxChildren ?? 0,
    beds: doc.beds ?? '',
    floor: doc.floor ?? '',
    sizeM2: doc.sizeM2 ?? null,
    features: doc.features ?? [],
    notes: doc.notes ?? '',
    active: doc.active ?? true,
    status,
    effectiveStatus: block ? 'out_of_order' : status,
    currentBlock: block ? toBlockRecord(block) : null,
    photos,
    coverUrl: photos[0]?.url ?? null,
  };
}

/** Loads the given units with their type names and today's blocks, in the order given. */
export async function hydrateUnits(app: FastifyInstance, propertyId: Types.ObjectId, docs: Row<UnitDoc>[]): Promise<UnitRecord[]> {
  if (docs.length === 0) return [];
  const [types, blocks] = await Promise.all([
    UnitType.find({ propertyId }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>(),
    currentBlocks(propertyId, await propertyToday(propertyId), docs.map((d) => d._id)),
  ]);
  const names = new Map(types.map((t) => [String(t._id), t.name]));
  return docs.map((d) => toUnitRecord(app, d, names.get(String(d.unitTypeId)) ?? '', blocks.get(String(d._id))));
}

export async function unitCountsByType(propertyId: Types.ObjectId): Promise<Map<string, number>> {
  const rows = await Unit.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { propertyId } },
    { $group: { _id: '$unitTypeId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}
