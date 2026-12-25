import mongoose, { Schema, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectTestDb, disconnectDb, newId } from '../test/helpers';
import { TenantContextError, TenantViolationError, runAsSystem, runWithTenant } from './context';
import { tenancyPlugin, withDeleted } from './plugin';

// A test-only model with a required property dimension and soft delete.
interface WidgetDoc {
  name: string;
  orgId?: Types.ObjectId;
  propertyId?: Types.ObjectId | null;
}
const widgetSchema = new Schema<WidgetDoc>({ name: { type: String, required: true } });
widgetSchema.plugin(tenancyPlugin, { property: 'required', softDelete: true });
const Widget = mongoose.model<WidgetDoc>('Widget', widgetSchema);

const orgA = newId();
const orgB = newId();
const propA1 = newId();
const propA2 = newId();
const propB1 = newId();
const userA = newId();

const asA = <T>(fn: () => T, allowedPropertyIds: string[] | null = null) =>
  runWithTenant({ orgId: orgA, userId: userA, allowedPropertyIds }, fn);
const asB = <T>(fn: () => T) => runWithTenant({ orgId: orgB, userId: newId(), allowedPropertyIds: null }, fn);

let a1Id: string;

beforeAll(async () => {
  await connectTestDb();
  await asA(async () => {
    const a1 = await Widget.create({ name: 'a1', propertyId: new Types.ObjectId(propA1) });
    a1Id = String(a1._id);
    await Widget.create({ name: 'a2', propertyId: new Types.ObjectId(propA2) });
  });
  await asB(() => Widget.create({ name: 'b1', propertyId: new Types.ObjectId(propB1) }));
});
afterAll(disconnectDb);

describe('fails closed without a context', () => {
  it.each<[string, () => PromiseLike<unknown>]>([
    ['find', () => Widget.find()],
    ['findOne', () => Widget.findOne()],
    ['findById', () => Widget.findById(a1Id)],
    ['countDocuments', () => Widget.countDocuments()],
    ['updateOne', () => Widget.updateOne({}, { name: 'x' })],
    ['deleteMany', () => Widget.deleteMany({})],
    ['aggregate', () => Widget.aggregate([{ $match: {} }])],
  ])('%s throws', async (_name, run) => {
    await expect(Promise.resolve().then(run)).rejects.toBeInstanceOf(TenantContextError);
  });

  it('save throws', async () => {
    await expect(new Widget({ name: 'x', propertyId: new Types.ObjectId(propA1) }).save()).rejects.toBeInstanceOf(
      TenantContextError,
    );
  });
});

describe('organization A can never see organization B', () => {
  it('find returns only the caller org', async () => {
    const mine = await asA(() => Widget.find().lean());
    expect(mine.map((w) => w.name).sort()).toEqual(['a1', 'a2']);
    const theirs = await asB(() => Widget.find().lean());
    expect(theirs.map((w) => w.name)).toEqual(['b1']);
  });

  it('looking up another organization\'s id by id finds nothing', async () => {
    expect(await asB(() => Widget.findById(a1Id).lean())).toBeNull();
    expect(await asB(() => Widget.findOne({ _id: a1Id }).lean())).toBeNull();
  });

  it('a caller-supplied orgId filter cannot widen the scope', async () => {
    const rows = await asB(() => Widget.find({ orgId: new Types.ObjectId(orgA) }).lean());
    expect(rows).toEqual([]);
    const either = await asB(() => Widget.find({ $or: [{ orgId: new Types.ObjectId(orgA) }, { name: 'a1' }] }).lean());
    expect(either).toEqual([]);
  });

  it('counts, distinct and aggregates are scoped', async () => {
    expect(await asB(() => Widget.countDocuments())).toBe(1);
    expect(await asB(() => Widget.distinct('name'))).toEqual(['b1']);
    const grouped = await asB(() => Widget.aggregate([{ $group: { _id: null, n: { $sum: 1 } } }]));
    expect(grouped).toEqual([{ _id: null, n: 1 }]);
  });

  it('writes cannot touch another organization\'s rows', async () => {
    const update = await asB(() => Widget.updateOne({ _id: a1Id }, { name: 'hacked' }));
    expect(update.matchedCount).toBe(0);
    const del = await asB(() => Widget.deleteMany({}));
    expect(del.deletedCount).toBe(1); // only B's own row
    expect(await asA(() => Widget.countDocuments())).toBe(2);
    await asB(() => Widget.create({ name: 'b1', propertyId: new Types.ObjectId(propB1) })); // restore
  });

  it('refuses to save a row stamped with a foreign orgId', async () => {
    await expect(
      asB(() => new Widget({ name: 'x', orgId: new Types.ObjectId(orgA), propertyId: new Types.ObjectId(propB1) }).save()),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(
      asB(() => Widget.insertMany([{ name: 'x', orgId: new Types.ObjectId(orgA), propertyId: new Types.ObjectId(propB1) }])),
    ).rejects.toBeInstanceOf(TenantViolationError);
  });

  it('stamps orgId and the actor on insertMany and create', async () => {
    const [row] = await asA(() => Widget.insertMany([{ name: 'many', propertyId: new Types.ObjectId(propA1) }]));
    expect(String(row?.get('orgId'))).toBe(orgA);
    expect(String(row?.get('createdBy'))).toBe(userA);
    await asA(() => Widget.deleteOne({ name: 'many' }));
  });

  it('blocks changing orgId or propertyId, upserts, bulkWrite and estimatedDocumentCount', async () => {
    await expect(asA(() => Widget.updateOne({ _id: a1Id }, { orgId: new Types.ObjectId(orgB) }))).rejects.toBeInstanceOf(
      TenantViolationError,
    );
    await expect(
      asA(() => Widget.updateOne({ _id: a1Id }, { $set: { propertyId: new Types.ObjectId(propA2) } })),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(asA(() => Widget.updateOne({ name: 'zzz' }, { name: 'n' }, { upsert: true }))).rejects.toBeInstanceOf(
      TenantViolationError,
    );
    await expect(asA(() => Widget.bulkWrite([{ deleteMany: { filter: {} } }]))).rejects.toBeInstanceOf(TenantViolationError);
    await expect(asA(() => Widget.estimatedDocumentCount())).rejects.toBeInstanceOf(TenantViolationError);
    const doc = await asA(() => Widget.findById(a1Id));
    doc?.set('orgId', new Types.ObjectId(orgB));
    // orgId is immutable in the schema: the assignment is ignored and the row stays in organization A.
    await asA(() => doc?.save());
    expect(String((await asA(() => Widget.findById(a1Id).lean()))?.orgId)).toBe(orgA);
  });

  it('blocks aggregation stages that could read other collections', async () => {
    for (const stage of [
      { $lookup: { from: 'widgets', localField: 'a', foreignField: 'b', as: 'x' } },
      { $unionWith: 'widgets' },
      { $out: 'stolen' },
    ]) {
      await expect(asA(() => Widget.aggregate([stage]))).rejects.toBeInstanceOf(TenantViolationError);
    }
  });
});

describe('property scoping inside one organization', () => {
  it('limits reads to the allowed properties', async () => {
    const rows = await asA(() => Widget.find().lean(), [propA1]);
    expect(rows.map((w) => w.name)).toEqual(['a1']);
    expect(await asA(() => Widget.countDocuments(), [propA2])).toBe(1);
    expect(await asA(() => Widget.countDocuments(), [])).toBe(0);
  });

  it('refuses writes to a property outside the allowed list', async () => {
    await expect(
      asA(() => Widget.create({ name: 'nope', propertyId: new Types.ObjectId(propA2) }), [propA1]),
    ).rejects.toBeInstanceOf(TenantViolationError);
    await expect(asA(() => Widget.create({ name: 'nope', propertyId: new Types.ObjectId(propB1) }))).resolves.toBeDefined();
    await asA(() => Widget.deleteOne({ name: 'nope' }));
  });
});

describe('soft delete', () => {
  it('hides deleted rows unless asked', async () => {
    const doc = await asA(() => Widget.create({ name: 'temp', propertyId: new Types.ObjectId(propA1) }));
    await asA(() => (doc as unknown as { softDelete(): Promise<unknown> }).softDelete());
    expect(await asA(() => Widget.findById(doc._id).lean())).toBeNull();
    expect(await asA(() => withDeleted(Widget.findById(doc._id)).lean())).toBeTruthy();
  });
});

describe('lazy queries', () => {
  it('run inside the context they were created in, even when awaited later', async () => {
    const pending = asB(() => Widget.find().lean());
    expect((await pending).map((w) => w.name)).toEqual(['b1']);
  });
});

describe('system mode', () => {
  it('reads across organizations when explicitly requested', async () => {
    expect(await runAsSystem(() => Widget.countDocuments())).toBeGreaterThanOrEqual(3);
  });

  it('still requires an explicit orgId to write', async () => {
    await expect(
      runAsSystem(() => Widget.create({ name: 'x', propertyId: new Types.ObjectId(propA1) })),
    ).rejects.toBeInstanceOf(TenantViolationError);
  });
});
