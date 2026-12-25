import { Schema, Types } from 'mongoose';
import type { HydratedDocument, PipelineStage, Query } from 'mongoose';
import { TenantViolationError, requireTenant } from './context';

export interface TenancyOptions {
  /**
   * `none`: the model has no property dimension (or defines its own `propertyId`).
   * `required`: every row belongs to one property.
   * `optional`: a row may be org-wide (propertyId null) or belong to one property.
   */
  property?: 'none' | 'required' | 'optional';
  /** Keep deleted rows (flagged with `deletedAt`) and hide them from every query by default. */
  softDelete?: boolean;
}

const READ_AND_WRITE_QUERIES = [
  'find',
  'findOne',
  'countDocuments',
  'distinct',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
] as const;

/** Aggregation stages that can read or write another collection, escaping the tenant scope. */
const ESCAPING_STAGES = ['$lookup', '$graphLookup', '$unionWith', '$out', '$merge'];

const SHOW_DELETED = Symbol('showDeleted');

/** Include soft-deleted rows in a query (they are hidden by default). */
/** Soft-deletes a document of a model registered with `softDelete: true`. */
export function softDeleteDoc(doc: object): Promise<unknown> {
  return (doc as unknown as { softDelete(): Promise<unknown> }).softDelete();
}

export function withDeleted<Q extends object>(query: Q): Q {
  (query as unknown as Record<symbol, boolean>)[SHOW_DELETED] = true;
  return query;
}

const oid = (id: string): Types.ObjectId => new Types.ObjectId(id);

/**
 * Tenant isolation for a Mongoose model. Adds `orgId` (and optionally `propertyId`), audit stamps and
 * soft delete, and makes every query, aggregate and write respect the current TenantContext:
 *  - no context at all: throws, so a forgotten scope fails closed instead of leaking;
 *  - signed-in context: filters by `orgId` (and allowed properties) on every read and write;
 *  - system context: unscoped, only for the few places that look up identity or serve signed links.
 */
export function tenancyPlugin(schema: Schema, options: TenancyOptions = {}): void {
  const property = options.property ?? 'none';
  const softDelete = options.softDelete ?? false;

  schema.add({
    orgId: { type: Schema.Types.ObjectId, required: true, immutable: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, default: null },
    updatedBy: { type: Schema.Types.ObjectId, default: null },
  });
  if (property !== 'none') {
    schema.add({
      propertyId: {
        type: Schema.Types.ObjectId,
        required: property === 'required',
        immutable: true,
        default: null,
        index: true,
      },
    });
  }
  if (softDelete) {
    schema.add({
      deletedAt: { type: Date, default: null },
      deletedBy: { type: Schema.Types.ObjectId, default: null },
    });
    schema.method('softDelete', function softDeleteDoc(this: HydratedDocument<{ deletedAt: Date | null; deletedBy: Types.ObjectId | null }>) {
      const ctx = requireTenant();
      this.deletedAt = new Date();
      this.deletedBy = ctx.userId ? oid(ctx.userId) : null;
      return this.save();
    });
  }
  schema.set('timestamps', true);

  /** Filter that confines a query to the caller's organization and properties. */
  function scopeFilter(): Record<string, unknown>[] {
    const ctx = requireTenant();
    const parts: Record<string, unknown>[] = [];
    if (!ctx.system) {
      if (ctx.orgId === null) throw new TenantViolationError('Tenant context has no organization');
      parts.push({ orgId: oid(ctx.orgId) });
      if (property !== 'none' && ctx.allowedPropertyIds) {
        parts.push({ propertyId: { $in: ctx.allowedPropertyIds.map(oid) } });
      }
    }
    return parts;
  }

  function guardUpdate(query: Query<unknown, unknown>): void {
    const ctx = requireTenant();
    if (ctx.system) return;
    if (query.getOptions().upsert) {
      throw new TenantViolationError('Upserts are not allowed on tenant data: create the row explicitly');
    }
    const update = query.getUpdate() as Record<string, unknown> | null;
    if (!update) return;
    const touched = (u: Record<string, unknown>): boolean =>
      'orgId' in u || (property !== 'none' && 'propertyId' in u);
    if (touched(update)) throw new TenantViolationError('orgId and propertyId cannot be changed');
    for (const op of ['$set', '$setOnInsert', '$unset', '$rename'] as const) {
      const inner = update[op];
      if (inner && typeof inner === 'object' && touched(inner as Record<string, unknown>)) {
        throw new TenantViolationError('orgId and propertyId cannot be changed');
      }
    }
  }

  schema.pre([...READ_AND_WRITE_QUERIES], { query: true, document: false }, function scopeQuery(this: Query<unknown, unknown>) {
    const parts = scopeFilter();
    if (softDelete && !(this as unknown as Record<symbol, boolean>)[SHOW_DELETED]) {
      parts.push({ deletedAt: null });
    }
    if (parts.length > 0) this.and(parts);
    guardUpdate(this);
  });

  // estimatedDocumentCount reads collection metadata and cannot be filtered: never allow it on tenant data.
  schema.pre('estimatedDocumentCount', function blockEstimated() {
    if (!requireTenant().system) {
      throw new TenantViolationError('estimatedDocumentCount cannot be scoped: use countDocuments');
    }
  });

  schema.pre('aggregate', function scopeAggregate() {
    const parts = scopeFilter();
    const pipeline = this.pipeline();
    const ctx = requireTenant();
    if (!ctx.system) {
      const stage = pipeline.find((s) => ESCAPING_STAGES.some((k) => k in s));
      if (stage) throw new TenantViolationError(`Aggregation stage ${Object.keys(stage)[0]} could leave the tenant scope`);
    }
    if (softDelete) parts.push({ deletedAt: null });
    if (parts.length === 0) return;
    const match: PipelineStage = { $match: { $and: parts } };
    // $geoNear must stay first; it takes the scope through its own `query` field.
    const first = pipeline[0];
    if (first && '$geoNear' in first) {
      first.$geoNear.query = { $and: [first.$geoNear.query ?? {}, ...parts] };
    } else {
      pipeline.unshift(match);
    }
  });

  // bulkWrite sends raw operations that no filter hook sees.
  schema.pre('bulkWrite', function blockBulk() {
    if (!requireTenant().system) {
      throw new TenantViolationError('bulkWrite bypasses tenant scoping: use scoped updates or system mode');
    }
  });

  // Runs for save(), create() and insertMany() alike (all validate first).
  schema.pre('validate', function scopeDocument(this: HydratedDocument<Record<string, unknown>>) {
    const ctx = requireTenant();
    const doc = this as unknown as Record<string, unknown> & {
      isNew: boolean;
      isModified(path: string): boolean;
      get(path: string): unknown;
      set(path: string, value: unknown): void;
    };

    if (doc.isNew) {
      const current = doc.get('orgId');
      if (ctx.system) {
        if (current == null) throw new TenantViolationError('System writes must set orgId explicitly');
      } else if (current == null) {
        doc.set('orgId', oid(ctx.orgId as string));
      } else if (String(current) !== ctx.orgId) {
        throw new TenantViolationError('Cannot write a row that belongs to another organization');
      }
      if (property !== 'none' && ctx.allowedPropertyIds) {
        const prop = doc.get('propertyId');
        if (prop == null ? property === 'required' || ctx.allowedPropertyIds.length === 0 : !ctx.allowedPropertyIds.includes(String(prop))) {
          throw new TenantViolationError('Cannot write to a property outside the caller\'s access');
        }
      }
      if (ctx.userId && doc.get('createdBy') == null) doc.set('createdBy', oid(ctx.userId));
    } else if (doc.isModified('orgId') || (property !== 'none' && doc.isModified('propertyId'))) {
      throw new TenantViolationError('orgId and propertyId cannot be changed');
    }
    if (ctx.userId) doc.set('updatedBy', oid(ctx.userId));
  });
}
