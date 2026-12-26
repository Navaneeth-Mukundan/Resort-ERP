import mongoose, { Schema } from 'mongoose';
import { NOTIFICATION_KINDS } from '@resort/shared';
import type { NotificationData, NotificationKind } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

/** One thing that happened, for one person. */
export interface NotificationDoc {
  orgId?: Id;
  userId: Id;
  /** Its own field, not the plugin's: people read their notifications of every property in one list. */
  propertyId: Id;
  kind: NotificationKind;
  /** What it is about. The same thing is never told twice to the same person. */
  key: string;
  data: NotificationData;
  path: string;
  readAt: Date | null;
  createdAt: Date;
}
const schema = new Schema<NotificationDoc>({
  userId: { type: Schema.Types.ObjectId, required: true },
  propertyId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
  key: { type: String, required: true },
  data: { type: Schema.Types.Mixed, default: {} },
  path: { type: String, default: '' },
  readAt: { type: Date, default: null },
});
schema.plugin(tenancyPlugin);
schema.index({ userId: 1, key: 1 }, { unique: true });
schema.index({ userId: 1, orgId: 1, createdAt: -1 });
// Nobody reads them after three months.
schema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
export const Notification = mongoose.model<NotificationDoc>('Notification', schema);
