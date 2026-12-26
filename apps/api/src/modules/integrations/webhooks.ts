import { createHmac, randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { WEBHOOK_RETRY_MINUTES } from '@resort/shared';
import type { WebhookEvent } from '@resort/shared';
import { runAsSystem } from '../../tenancy/context';
import type { BookingRow } from '../bookings/service';
import { createIdCrypto } from '../guests/crypto';
import { UnitType } from '../properties/models';
import { Webhook, WebhookDelivery } from './models';
import type { WebhookDeliveryDoc } from './models';
import { safePost } from './safe-post';

type Row = WebhookDeliveryDoc & { _id: Types.ObjectId };
const MINUTE = 60_000;
/** While one server sends a message, the others leave it alone. */
const CLAIM_MS = 2 * MINUTE;

export const newSecret = (): string => `whsec_${randomBytes(32).toString('base64url')}`;
/** `t=<unix seconds>,v1=<hex>` over `<t>.<body>`. The time is signed too, so an old message cannot be sent again. */
export const signature = (secret: string, body: string, at: Date): string => {
  const t = Math.floor(at.getTime() / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
};

/**
 * Tells the property's webhooks about a booking. The messages are stored first and sent from there, so a restart loses
 * none. Never throws. They hold no guest details: the website knows its own guests, and gets the reference.
 */
export async function bookingEvent(app: FastifyInstance, event: WebhookEvent, booking: BookingRow): Promise<void> {
  try {
    const { orgId, propertyId } = booking;
    const rows = await runAsSystem(async () => {
      const hooks = await Webhook.find({ orgId, propertyId, active: true, events: event }).select('url').lean<{ _id: Types.ObjectId; url: string }[]>();
      if (hooks.length === 0) return [];
      const types = await UnitType.find({ _id: { $in: booking.units.map((u) => u.unitTypeId) } }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>();
      const names = new Map(types.map((t) => [String(t._id), t.name]));
      const at = new Date();
      return Promise.all(
        hooks.map((hook) => {
          const _id = new Types.ObjectId();
          const data = {
            reference: booking.confirmationNo,
            status: event === 'booking.cancelled' ? 'cancelled' : booking.status,
            source: booking.source,
            arrival: booking.arrival,
            departure: booking.departure,
            units: booking.units.map((u) => ({ unitTypeId: String(u.unitTypeId), unitType: names.get(String(u.unitTypeId)) ?? '', arrival: u.arrival ?? booking.arrival, departure: u.departure ?? booking.departure })),
            currency: 'AED',
            total: booking.total,
          };
          return WebhookDelivery.create({ _id, orgId, propertyId, webhookId: hook._id, url: hook.url, event, reference: booking.confirmationNo, body: JSON.stringify({ id: String(_id), event, createdAt: at.toISOString(), data }), nextAttemptAt: at });
        }),
      );
    });
    // Not waited for: a slow website must not keep the front desk waiting. What fails stays in the queue.
    if (rows.length > 0) void sendDueWebhooks(app, new Date(), rows.map((r) => r._id)).catch((err: unknown) => app.log.error(err, 'webhook failed'));
  } catch (err) {
    app.log.error(err, 'webhook could not be queued');
  }
}

/** Sends what is due. Runs every minute; claiming a row in the database keeps two servers from sending it twice. */
export async function sendDueWebhooks(app: FastifyInstance, now = new Date(), only?: Types.ObjectId[]): Promise<number> {
  return runAsSystem(async () => {
    const due = { status: 'pending', nextAttemptAt: { $lte: now }, ...(only ? { _id: { $in: only } } : {}) } as const;
    let sent = 0;
    for (let i = 0; i < 100; i++) {
      const row = await WebhookDelivery.findOneAndUpdate(due, { $set: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) }, $inc: { attempts: 1 } }, { sort: { nextAttemptAt: 1 }, returnDocument: 'after' }).lean<Row>();
      if (!row) break;
      if (await attempt(app, row, now)) sent += 1;
    }
    return sent;
  });
}

async function attempt(app: FastifyInstance, row: Row, now: Date): Promise<boolean> {
  const hook = await Webhook.findOne({ _id: row.webhookId, active: true }).select('secret').lean<{ secret: Buffer | { buffer: Buffer } }>();
  const settle = (set: Partial<WebhookDeliveryDoc>) => WebhookDelivery.updateOne({ _id: row._id }, { $set: set });
  if (!hook) {
    await settle({ status: 'failed', error: 'The webhook was removed or switched off', nextAttemptAt: null });
    return false;
  }
  let responseStatus: number | null = null;
  let error = '';
  try {
    const secret = createIdCrypto(app.env).decrypt(Buffer.isBuffer(hook.secret) ? hook.secret : Buffer.from(hook.secret.buffer)).toString();
    responseStatus = await safePost(row.url, row.body, { 'user-agent': 'ResortOS-Webhooks/1', 'x-resort-event': row.event, 'x-resort-delivery': String(row._id), 'x-resort-signature': signature(secret, row.body, now) }, { allowPrivate: app.env.WEBHOOK_ALLOW_PRIVATE });
    if (responseStatus >= 200 && responseStatus < 300) {
      await settle({ status: 'delivered', responseStatus, error: '', nextAttemptAt: null });
      return true;
    }
  } catch (e) {
    error = (e instanceof Error ? e.message : 'No answer').slice(0, 200);
  }
  const wait = WEBHOOK_RETRY_MINUTES[row.attempts - 1];
  await settle(wait === undefined ? { status: 'failed', responseStatus, error, nextAttemptAt: null } : { responseStatus, error, nextAttemptAt: new Date(now.getTime() + wait * MINUTE) });
  return false;
}
