import mongoose, { Schema } from 'mongoose';
import { API_SCOPES, DELIVERY_STATUSES, WEBHOOK_EVENTS } from '@resort/shared';
import type { ApiScope, WebhookDeliveryRecord, WebhookEvent } from '@resort/shared';
import { tenancyPlugin } from '../../tenancy/plugin';

type Id = mongoose.Types.ObjectId;

export interface ApiKeyDoc {
  orgId?: Id;
  propertyId?: Id;
  name: string;
  prefix: string;
  /** Only the hash is kept: a copy of the database opens nothing. */
  keyHash: string;
  scopes: ApiScope[];
  by: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}
const apiKeySchema = new Schema<ApiKeyDoc>({
  name: { type: String, required: true },
  prefix: { type: String, required: true },
  keyHash: { type: String, required: true, unique: true },
  scopes: { type: [String], enum: API_SCOPES, default: [] },
  by: { type: String, default: '' },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
});
apiKeySchema.plugin(tenancyPlugin, { property: 'required' });
export const ApiKey = mongoose.model<ApiKeyDoc>('ApiKey', apiKeySchema);

export interface ApiCallDoc {
  orgId?: Id;
  propertyId?: Id;
  keyId: Id;
  method: string;
  path: string;
  status: number;
  ms: number;
  createdAt: Date;
}
/** Every call made with a key, for a month. No bodies: they hold the details of guests. */
const apiCallSchema = new Schema<ApiCallDoc>({
  keyId: { type: Schema.Types.ObjectId, required: true },
  method: { type: String, required: true },
  path: { type: String, required: true },
  status: { type: Number, required: true },
  ms: { type: Number, required: true },
});
apiCallSchema.plugin(tenancyPlugin, { property: 'required' });
apiCallSchema.index({ propertyId: 1, createdAt: -1 });
apiCallSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
export const ApiCall = mongoose.model<ApiCallDoc>('ApiCall', apiCallSchema);

export interface IdempotencyDoc {
  orgId?: Id;
  propertyId?: Id;
  key: string;
  /** Of the request, so that one key cannot be used for two different bookings. */
  requestHash: string;
  /** The booking this request makes, chosen before it is made. */
  bookingId: Id;
  createdAt: Date;
  updatedAt: Date;
}
/** One row per booking request of the website. The unique index lets only one of two equal requests through. */
const idempotencySchema = new Schema<IdempotencyDoc>({
  key: { type: String, required: true },
  requestHash: { type: String, required: true },
  bookingId: { type: Schema.Types.ObjectId, required: true },
});
idempotencySchema.plugin(tenancyPlugin, { property: 'required' });
idempotencySchema.index({ propertyId: 1, key: 1 }, { unique: true });
idempotencySchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
export const IdempotencyKey = mongoose.model<IdempotencyDoc>('IdempotencyKey', idempotencySchema);

export interface WebhookDoc {
  orgId?: Id;
  propertyId?: Id;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  /** Encrypted, not hashed: every message is signed with it. */
  secret: Buffer;
  createdAt: Date;
}
const webhookSchema = new Schema<WebhookDoc>({
  url: { type: String, required: true },
  events: { type: [String], enum: WEBHOOK_EVENTS, default: [] },
  active: { type: Boolean, default: true },
  secret: { type: Buffer, required: true },
});
webhookSchema.plugin(tenancyPlugin, { property: 'required' });
export const Webhook = mongoose.model<WebhookDoc>('Webhook', webhookSchema);

export interface WebhookDeliveryDoc {
  orgId?: Id;
  propertyId?: Id;
  webhookId: Id;
  url: string;
  event: WebhookEvent;
  reference: string;
  /** The exact text that is sent and signed, the same on every attempt. */
  body: string;
  status: WebhookDeliveryRecord['status'];
  attempts: number;
  responseStatus: number | null;
  error: string;
  /** When it is due. Null once it is settled. */
  nextAttemptAt: Date | null;
  createdAt: Date;
}
const deliverySchema = new Schema<WebhookDeliveryDoc>({
  webhookId: { type: Schema.Types.ObjectId, required: true },
  url: { type: String, required: true },
  event: { type: String, enum: WEBHOOK_EVENTS, required: true },
  reference: { type: String, required: true },
  body: { type: String, required: true },
  status: { type: String, enum: DELIVERY_STATUSES, default: 'pending' },
  attempts: { type: Number, default: 0 },
  responseStatus: { type: Number, default: null },
  error: { type: String, default: '' },
  nextAttemptAt: { type: Date, default: null },
});
deliverySchema.plugin(tenancyPlugin, { property: 'required' });
deliverySchema.index({ propertyId: 1, createdAt: -1 });
deliverySchema.index({ status: 1, nextAttemptAt: 1 });
deliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });
export const WebhookDelivery = mongoose.model<WebhookDeliveryDoc>('WebhookDelivery', deliverySchema);
