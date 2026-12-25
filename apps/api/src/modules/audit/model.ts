import mongoose, { Schema } from 'mongoose';
import { TenantViolationError } from '../../tenancy/context';
import { tenancyPlugin } from '../../tenancy/plugin';

export interface AuditChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface AuditLogDoc {
  action: string;
  entity: string;
  entityId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId | null;
  propertyId?: mongoose.Types.ObjectId | null;
  changes: AuditChange[];
  createdAt: Date;
}

const auditSchema = new Schema<AuditLogDoc>(
  {
    action: { type: String, required: true, index: true },
    entity: { type: String, required: true },
    entityId: { type: Schema.Types.ObjectId, required: true },
    actorId: { type: Schema.Types.ObjectId, default: null },
    changes: { type: [{ _id: false, field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed }], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditSchema.plugin(tenancyPlugin, { property: 'optional' });
auditSchema.index({ orgId: 1, entity: 1, entityId: 1, createdAt: -1 });
auditSchema.index({ orgId: 1, createdAt: -1 });

// Append-only: the log is evidence, so nothing may rewrite or remove it through the app.
const immutable = (): never => {
  throw new TenantViolationError('Audit log entries cannot be changed or deleted');
};
auditSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete'],
  { query: true, document: false },
  immutable,
);
auditSchema.pre('save', function blockResave() {
  if (!this.isNew) immutable();
});

export const AuditLog = mongoose.model<AuditLogDoc>('AuditLog', auditSchema);
