import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { createApiKeySchema, webhookSchema } from '@resort/shared';
import type { ApiCallRecord, ApiKeyRecord, WebhookDeliveryRecord, WebhookRecord } from '@resort/shared';
import { ok } from '../../core/envelope';
import { conflict, invalid, notFound } from '../../core/errors';
import { parseListQuery, runList } from '../../core/list';
import { diffChanges, writeAudit } from '../audit/service';
import { newToken, sha256 } from '../auth/sessions';
import { scopeOf } from '../bookings/routes';
import { actorName } from '../bookings/service';
import { createIdCrypto } from '../guests/crypto';
import { ApiCall, ApiKey, Webhook, WebhookDelivery } from './models';
import type { ApiCallDoc, ApiKeyDoc, WebhookDeliveryDoc, WebhookDoc } from './models';
import { urlProblem } from './safe-post';
import { newSecret, sendDueWebhooks } from './webhooks';

type Row<T> = T & { _id: Types.ObjectId };
type P = { Params: { propertyId: string } };
type PI = { Params: { propertyId: string; id: string } };
const oid = (id: string, what: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound(what);
  return new Types.ObjectId(id);
};

const keyRecord = (k: Row<ApiKeyDoc>): ApiKeyRecord => ({ id: String(k._id), name: k.name, prefix: k.prefix, scopes: k.scopes, createdAt: k.createdAt.toISOString(), createdBy: k.by, lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revokedAt: k.revokedAt?.toISOString() ?? null });
const hookRecord = (w: Row<WebhookDoc>): WebhookRecord => ({ id: String(w._id), url: w.url, events: w.events, active: w.active, createdAt: w.createdAt.toISOString() });
const deliveryRecord = (d: Row<WebhookDeliveryDoc>): WebhookDeliveryRecord => ({ id: String(d._id), webhookId: String(d.webhookId), url: d.url, event: d.event, reference: d.reference, status: d.status, attempts: d.attempts, responseStatus: d.responseStatus, error: d.error, nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString() });

const MAX_KEYS = 20;
const MAX_HOOKS = 5;

/** Settings, Integrations: API keys for the website, webhooks, and the logs of both. */
export function integrationRoutes(app: FastifyInstance): void {
  const base = '/api/v1/properties/:propertyId';
  const see = { config: { permission: 'settings.view' } } as const;
  const change = { config: { permission: 'settings.manage' } } as const;
  const enter = async (propertyId: string) => (await scopeOf(propertyId)).scope;

  // ---- Keys --------------------------------------------------------------------------------------------------------

  app.get<P>(`${base}/api-keys`, see, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    return ok((await ApiKey.find({ propertyId }).sort({ revokedAt: 1, createdAt: -1 }).lean<Row<ApiKeyDoc>[]>()).map(keyRecord));
  });

  app.post<P>(`${base}/api-keys`, change, async (request, reply) => {
    const scope = await enter(request.params.propertyId);
    const body = createApiKeySchema.parse(request.body);
    if ((await ApiKey.countDocuments({ propertyId: scope.propertyId, revokedAt: null })) >= MAX_KEYS) throw conflict(`A property can have up to ${MAX_KEYS} keys. Revoke one that is not used.`);
    const key = `rsk_${newToken()}`;
    const doc = await ApiKey.create({ ...scope, name: body.name, scopes: [...new Set(body.scopes)], prefix: key.slice(0, 12), keyHash: sha256(key), by: await actorName() });
    await writeAudit({ action: 'api_key.create', entity: 'api_key', entityId: String(doc._id), propertyId: String(scope.propertyId), changes: [{ field: 'name', from: null, to: doc.name }, { field: 'scopes', from: null, to: doc.scopes }] });
    // The only time the whole key leaves the server.
    return reply.status(201).send(ok({ ...keyRecord(doc.toObject() as unknown as Row<ApiKeyDoc>), key }));
  });

  app.post<PI>(`${base}/api-keys/:id/revoke`, change, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const row = await ApiKey.findOneAndUpdate({ _id: oid(request.params.id, 'API key'), propertyId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { returnDocument: 'after' }).lean<Row<ApiKeyDoc>>();
    if (!row) throw notFound('API key');
    await writeAudit({ action: 'api_key.revoke', entity: 'api_key', entityId: String(row._id), propertyId: String(propertyId), changes: [{ field: 'name', from: row.name, to: null }] });
    return ok(keyRecord(row));
  });

  app.get<P>(`${base}/api-calls`, see, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const parsed = parseListQuery(request.query as Record<string, unknown>, { sortable: ['createdAt'], filterable: {}, defaultSort: 'createdAt:desc' });
    const names = new Map((await ApiKey.find({ propertyId }).select('name').lean<{ _id: Types.ObjectId; name: string }[]>()).map((k) => [String(k._id), k.name]));
    return runList<ApiCallDoc, ApiCallRecord>(ApiCall, parsed, {
      baseFilter: { propertyId },
      map: (r) => {
        const c = r as unknown as Row<ApiCallDoc>;
        return { id: String(c._id), keyName: names.get(String(c.keyId)) ?? '', method: c.method, path: c.path, status: c.status, ms: c.ms, at: c.createdAt.toISOString() };
      },
    });
  });

  // ---- Webhooks ----------------------------------------------------------------------------------------------------

  const checkUrl = (url: string) => {
    const problem = urlProblem(url, app.env.WEBHOOK_ALLOW_PRIVATE);
    if (problem) throw invalid({ url: problem });
  };
  const loadHook = async (propertyId: Types.ObjectId, id: string): Promise<Row<WebhookDoc>> => {
    const row = await Webhook.findOne({ _id: oid(id, 'Webhook'), propertyId }).lean<Row<WebhookDoc>>();
    if (!row) throw notFound('Webhook');
    return row;
  };

  app.get<P>(`${base}/webhooks`, see, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    return ok((await Webhook.find({ propertyId }).sort({ createdAt: 1 }).lean<Row<WebhookDoc>[]>()).map(hookRecord));
  });

  app.post<P>(`${base}/webhooks`, change, async (request, reply) => {
    const scope = await enter(request.params.propertyId);
    const body = webhookSchema.parse(request.body);
    checkUrl(body.url);
    if ((await Webhook.countDocuments({ propertyId: scope.propertyId })) >= MAX_HOOKS) throw conflict(`A property can have up to ${MAX_HOOKS} webhooks`);
    const secret = newSecret();
    const doc = await Webhook.create({ ...scope, ...body, secret: createIdCrypto(app.env).encrypt(Buffer.from(secret)) });
    await writeAudit({ action: 'webhook.create', entity: 'webhook', entityId: String(doc._id), propertyId: String(scope.propertyId), changes: [{ field: 'url', from: null, to: doc.url }] });
    return reply.status(201).send(ok({ ...hookRecord(doc.toObject() as unknown as Row<WebhookDoc>), secret }));
  });

  app.put<PI>(`${base}/webhooks/:id`, change, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const before = await loadHook(propertyId, request.params.id);
    const body = webhookSchema.parse(request.body);
    checkUrl(body.url);
    await Webhook.updateOne({ _id: before._id }, { $set: body });
    await writeAudit({ action: 'webhook.update', entity: 'webhook', entityId: String(before._id), propertyId: String(propertyId), changes: diffChanges({ ...before }, body, ['url', 'events', 'active']) });
    return ok(hookRecord({ ...before, ...body }));
  });

  app.delete<PI>(`${base}/webhooks/:id`, change, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const row = await loadHook(propertyId, request.params.id);
    await Webhook.deleteOne({ _id: row._id });
    await writeAudit({ action: 'webhook.delete', entity: 'webhook', entityId: String(row._id), propertyId: String(propertyId), changes: [{ field: 'url', from: row.url, to: null }] });
    return ok({ deleted: true });
  });

  app.get<P>(`${base}/webhook-deliveries`, see, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const parsed = parseListQuery(request.query as Record<string, unknown>, { sortable: ['createdAt'], filterable: { status: 'string' }, defaultSort: 'createdAt:desc' });
    return runList<WebhookDeliveryDoc, WebhookDeliveryRecord>(WebhookDelivery, parsed, { baseFilter: { propertyId }, map: (r) => deliveryRecord(r as unknown as Row<WebhookDeliveryDoc>) });
  });

  // Sends the same message again, with the same id, and starts the waiting times over. One that failed and waits for
  // its next try can go now; only a first try that is still under way is left alone.
  app.post<PI>(`${base}/webhook-deliveries/:id/resend`, change, async (request) => {
    const { propertyId } = await enter(request.params.propertyId);
    const at = new Date();
    const row = await WebhookDelivery.findOneAndUpdate({ _id: oid(request.params.id, 'Delivery'), propertyId, $or: [{ status: { $ne: 'pending' } }, { responseStatus: { $ne: null } }, { error: { $ne: '' } }] }, { $set: { status: 'pending', attempts: 0, error: '', responseStatus: null, nextAttemptAt: at } }).lean<Row<WebhookDeliveryDoc>>();
    if (!row) throw conflict('This message is already waiting to be sent');
    await sendDueWebhooks(app, at, [row._id]);
    return ok(deliveryRecord((await WebhookDelivery.findOne({ _id: row._id }).lean<Row<WebhookDeliveryDoc>>())!));
  });
}
