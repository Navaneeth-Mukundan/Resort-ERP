import { Types } from 'mongoose';
import { requireOrgContext } from '../../tenancy/context';
import { AuditLog } from './model';
import type { AuditChange } from './model';

export interface AuditInput {
  /** e.g. `booking.cancel`, `payment.refund`. */
  action: string;
  entity: string;
  entityId: string;
  propertyId?: string | null;
  changes?: AuditChange[];
}

/** Field-by-field differences between two plain objects (only the listed fields, if given). */
export function diffChanges(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields?: readonly string[],
): AuditChange[] {
  const keys = fields ?? [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return keys
    .filter((k) => !same(before[k], after[k]))
    .map((field) => ({ field, from: before[field] ?? null, to: after[field] ?? null }));
}

/** Writes one audit row for the current caller and organization. */
export async function writeAudit(input: AuditInput): Promise<void> {
  const ctx = requireOrgContext();
  await AuditLog.create({
    action: input.action,
    entity: input.entity,
    entityId: new Types.ObjectId(input.entityId),
    actorId: ctx.userId ? new Types.ObjectId(ctx.userId) : null,
    propertyId: input.propertyId ? new Types.ObjectId(input.propertyId) : null,
    changes: input.changes ?? [],
  });
}
