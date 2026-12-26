import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_RATE_LIMIT, WEBHOOK_RETRY_MINUTES, addDays } from '@resort/shared';
import type { ApiCallRecord, ApiKeyRecord, BookingRecord, NotificationList, PublicAvailability, PublicBooking, WebhookDeliveryRecord, WebhookRecord } from '@resort/shared';
import { connectTestDb, createOrg, createUserWithRole, disconnectDb, testApp } from '../../test/helpers';
import { runAsSystem } from '../../tenancy/context';
import { Booking, UnitNight } from '../bookings/models';
import { todayInZone } from '../bookings/service';
import { Guest } from '../guests/models';
import { Property } from '../identity/models';
import { ApiKey, IdempotencyKey, Webhook, WebhookDelivery } from './models';
import { isPublicAddress, safePost, urlProblem } from './safe-post';
import { sendDueWebhooks } from './webhooks';

type User = Awaited<ReturnType<typeof createUserWithRole>>;
let ctx: Awaited<ReturnType<typeof testApp>>;
let owner: User;
let manager: User;
let viewer: User;
let id: string;
let base: string;
let typeId: string;
let planId: string;
let key: string;
const today = todayInZone('Asia/Dubai');
const day = (n: number) => addDays(today, n);
const call = (user: { headers: Record<string, string> }, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: object = {}) =>
  ctx.app.inject({ method, url: `/api/v1${url}`, headers: { ...user.headers, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
type Res = Awaited<ReturnType<typeof call>>;
const data = <T>(res: Res, status = 200): T => {
  expect(res.statusCode, res.body).toBe(status);
  return res.json().data;
};
const site = (k = key) => ({ headers: { authorization: `Bearer ${k}` } });
const makeKey = async (scopes: string[], property = id) => data<ApiKeyRecord & { key: string }>(await call(owner, 'POST', `/properties/${property}/api-keys`, { name: scopes.join(), scopes }), 201);
let used = 0;
const order = (from: number, over: object = {}) => ({ arrival: day(from), departure: day(from + 2), units: [{ unitTypeId: typeId, ratePlanId: planId, adults: 2, children: 0 }], guest: { firstName: 'Web', lastName: 'Guest', email: 'web@example.com', phone: '+971501112233' }, specialRequests: 'Late', ...over });
const place = (body: object, idem = `order-${(used += 1)}-abc`, k = key) => call(site(k), 'POST', '/public/bookings', body, { 'idempotency-key': idem });
const search = async (from: number, to: number, extra = '') => data<PublicAvailability>(await call(site(), 'GET', `/public/availability?from=${day(from)}&to=${day(to)}&adults=2&children=0${extra}`));

async function property(name: string) {
  const pid = data<{ id: string }>(await call(owner, 'POST', '/properties', { name }), 201).id;
  await runAsSystem(() => Property.updateOne({ _id: pid }, { $set: { status: 'active' } }));
  return pid;
}

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp({ env: { WEBHOOK_ALLOW_PRIVATE: 'true' } });
  const { orgId } = await createOrg('Website');
  owner = await createUserWithRole(orgId, 'owner');
  manager = await createUserWithRole(orgId, 'general-manager');
  viewer = await createUserWithRole(orgId, 'viewer');
  id = await property('Website Villas');
  base = `/properties/${id}`;
  typeId = data<{ id: string }>(await call(owner, 'POST', `${base}/unit-types`, { name: 'Villa', category: 'villa', defaultOccupancy: 2, baseRate: 100_000 }), 201).id;
  data(await call(owner, 'POST', `${base}/units`, { names: ['V1', 'V2'], unitTypeId: typeId }), 201);
  planId = data<{ id: string }>(await call(owner, 'POST', `${base}/rate-plans`, { name: 'Flexible', unitTypeId: typeId, baseRate: 99_999, weekendRate: 123_457, weekendDays: [5, 6], seasonalOverrides: [], extraAdult: 0, extraChild: 0, mealPlan: 'breakfast', active: true, minStay: 2, maxStay: null, cancellation: { policy: 'flexible', freeUntilDays: 2, penaltyNights: 1 } }), 201).id;
  key = (await makeKey(['availability.read', 'bookings.create', 'bookings.cancel'])).key;
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

describe('api keys', () => {
  it('are shown once, kept as a hash, and only for people who manage settings', async () => {
    const made = await makeKey(['availability.read']);
    expect(made.key).toMatch(/^rsk_.{30,}/);
    const row = await runAsSystem(() => ApiKey.findOne({ _id: made.id }).lean());
    expect(JSON.stringify(row)).not.toContain(made.key);
    expect((await call(owner, 'GET', `${base}/api-keys`)).body).not.toContain(made.key);
    expect((await call(viewer, 'POST', `${base}/api-keys`, { name: 'Mine', scopes: ['availability.read'] })).statusCode).toBe(403);
    expect((await call(owner, 'POST', `${base}/api-keys`, { name: 'Empty', scopes: [] })).statusCode).toBe(422);
  });

  it('open only their scope, until they are revoked', async () => {
    const readOnly = await makeKey(['availability.read']);
    expect((await place(order(30), undefined, readOnly.key)).statusCode).toBe(403);
    const url = `/public/availability?from=${day(1)}&to=${day(3)}&adults=2`;
    data(await call(site(readOnly.key), 'GET', url));
    const listed = data<ApiKeyRecord[]>(await call(owner, 'GET', `${base}/api-keys`)).find((k) => k.id === readOnly.id)!;
    expect(listed.lastUsedAt).not.toBeNull();
    data(await call(owner, 'POST', `${base}/api-keys/${readOnly.id}/revoke`));
    expect((await call(site(readOnly.key), 'GET', url)).statusCode).toBe(401);
    expect((await call(site('rsk_made_up'), 'GET', url)).statusCode).toBe(401);
    expect((await call({ headers: {} }, 'GET', url)).statusCode).toBe(401);
    // A key is not a sign-in, and a sign-in is not a key.
    expect((await call(site(), 'GET', `${base}/bookings`)).statusCode).toBe(401);
    expect((await call(owner, 'GET', url)).statusCode).toBe(401);
    const calls = data<ApiCallRecord[]>(await call(owner, 'GET', `${base}/api-calls`));
    expect(calls.some((c) => c.path.startsWith('/api/v1/public/availability') && c.status === 200)).toBe(true);
  });

  it('are counted one by one against the limit', async () => {
    const limited = await testApp({ env: { RATE_LIMIT_ENABLED: 'true' } });
    try {
      const [a, b] = [await makeKey(['availability.read']), await makeKey(['availability.read'])];
      const get = (k: string) => limited.app.inject({ method: 'GET', url: '/api/v1/public/availability', headers: { authorization: `Bearer ${k}` } });
      const statuses = [];
      for (let i = 0; i <= API_RATE_LIMIT; i++) statuses.push((await get(a.key)).statusCode);
      expect(statuses.slice(0, -1).every((s) => s === 422)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
      expect((await get(b.key)).statusCode).toBe(422);
    } finally {
      await limited.close();
    }
  });
});

describe('availability', () => {
  it('shows free units and the price that is then booked, taxes and all', async () => {
    const found = await search(40, 42);
    expect(found).toMatchObject({ nights: 2, property: { name: 'Website Villas', currency: 'AED' }, unitTypes: [{ id: typeId, available: 2 }] });
    const plan = found.unitTypes[0]!.plans.find((p) => p.ratePlanId === planId)!;
    expect(plan.net + plan.taxes).toBe(plan.total);
    const booked = data<PublicBooking>(await place(order(40, { expectedTotal: plan.total })), 201);
    expect(booked).toMatchObject({ status: 'confirmed', total: plan.total, units: [{ unitType: 'Villa', ratePlan: 'Flexible' }] });
    expect((await search(40, 42)).unitTypes[0]!.available).toBe(1);
    // One night is less than the plan allows.
    expect((await search(40, 41)).unitTypes[0]!.plans).toEqual([]);
  });

  it('refuses days in the past and nonsense', async () => {
    for (const q of [`from=${day(-2)}&to=${day(1)}`, `from=${day(3)}&to=${day(3)}`, 'from=x&to=y', '']) expect((await call(site(), 'GET', `/public/availability?${q}`)).statusCode).toBe(422);
  });
});

describe('booking', () => {
  it('is made once for one idempotency key, also when two requests come together', async () => {
    const body = order(50);
    const both = await Promise.all([place(body, 'same-key-1'), place(body, 'same-key-1')]);
    expect(both.map((r) => r.statusCode).filter((s) => s === 201)).toHaveLength(1);
    const again = await place(body, 'same-key-1');
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await runAsSystem(() => Booking.countDocuments({ propertyId: id, arrival: day(50) }))).toBe(1);
    expect((await place(order(52), 'same-key-1')).statusCode).toBe(409);
    expect((await call(site(), 'POST', '/public/bookings', body)).json().error.fields).toHaveProperty('Idempotency-Key');
    // A key whose request failed is free for the corrected one.
    expect((await place(order(54, { units: [{ unitTypeId: typeId, ratePlanId: null, adults: 1, children: 0 }] }), 'fixed-key')).statusCode).toBe(422);
    expect((await place(order(54), 'fixed-key')).statusCode).toBe(201);
  });

  it('takes over a request that died half way, with the nights it held', async () => {
    const body = order(58);
    const first = data<PublicBooking>(await place(body, 'died-key-1'), 201);
    const row = (await runAsSystem(() => Booking.findOne({ confirmationNo: first.reference }).lean()))!;
    await runAsSystem(async () => {
      await Booking.deleteOne({ _id: row._id });
      await IdempotencyKey.updateOne({ key: 'died-key-1' }, { $set: { updatedAt: new Date(Date.now() - 120_000) } }, { timestamps: false });
    });
    expect((await place(body, 'died-key-1')).statusCode).toBe(201);
    expect(await runAsSystem(() => UnitNight.countDocuments({ propertyId: id, date: day(58) }))).toBe(1);
  });

  it('two for the last unit: one gets it, the other hears that it is gone', async () => {
    data(await place(order(60)), 201);
    const both = await Promise.all([place(order(60)), place(order(60))]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect((await place(order(60))).json().error.message).toContain('Not enough units');
  });

  it('refuses a price that has changed, more units than there are, and keeps the guest list clean', async () => {
    const count = () => runAsSystem(() => Guest.countDocuments({}));
    const before = await count();
    expect((await place(order(64, { expectedTotal: 100 }))).json().error).toMatchObject({ code: 'conflict', fields: { expectedTotal: expect.any(String) } });
    const line = order(64).units[0]!;
    expect((await place(order(64, { units: [line, line, line] }))).statusCode).toBe(409);
    expect((await place(order(64, { guest: { firstName: 'A', lastName: 'B', email: 'a@example.com', phone: '0501234567' } }))).statusCode).toBe(422);
    expect((await place(order(64, { note: 'x' }))).statusCode).toBe(422);
    expect(await count()).toBe(before);
    data(await place(order(64)), 201);
    // The same person by name and email is one guest.
    expect(await runAsSystem(() => Guest.countDocuments({ email: 'web@example.com' }))).toBe(1);
  });

  it('turns a blacklisted guest away without the reason', async () => {
    const g = data<{ id: string }>(await call(owner, 'POST', '/guests', { firstName: 'Bad', lastName: 'Guest', email: 'bad@example.com' }), 201);
    data(await call(owner, 'POST', `/guests/${g.id}/blacklist`, { reason: 'Broke the door' }));
    const res = await place(order(70, { guest: { firstName: 'Bad', lastName: 'Guest', email: 'bad@example.com', phone: '+971509999999' } }));
    expect(res.statusCode).toBe(409);
    expect(res.body).not.toContain('door');
    expect(res.body.toLowerCase()).not.toContain('blacklist');
  });

  it('tells the staff, and can be cancelled only by its own property and channel', async () => {
    const b = data<PublicBooking>(await place(order(74)), 201);
    const bell = data<NotificationList>(await call(manager, 'GET', '/me/notifications'));
    expect(bell.items[0]).toMatchObject({ kind: 'website_booking', data: { number: b.reference, guest: 'Web Guest' } });
    const cancel = (ref: string, k = key) => call(site(k), 'POST', `/public/bookings/${ref}/cancel`, {});
    const otherKey = (await makeKey(['bookings.cancel'], await property('Second'))).key;
    expect((await cancel(b.reference, otherKey)).statusCode).toBe(404);
    expect(data<PublicBooking>(await cancel(b.reference))).toMatchObject({ status: 'cancelled', cancellation: { fee: 0, refundDue: 0 } });
    expect(data<PublicBooking>(await cancel(b.reference)).status).toBe('cancelled');
    expect(data<NotificationList>(await call(manager, 'GET', '/me/notifications')).items.filter((n) => n.kind === 'booking_cancelled')).toHaveLength(1);
    const guestId = data<{ id: string }>(await call(owner, 'POST', '/guests', { firstName: 'Desk', lastName: 'Guest' }), 201).id;
    const unitId = data<{ id: string }[]>(await call(owner, 'GET', `${base}/units`))[0]!.id;
    const desk = data<BookingRecord>(await call(owner, 'POST', `${base}/bookings`, { guestId, arrival: day(80), departure: day(82), units: [{ unitId, ratePlanId: null, adults: 1, children: 0 }], source: 'phone' }), 201);
    expect((await cancel(desk.confirmationNo)).statusCode).toBe(404);
  });
});

describe('webhooks', () => {
  let server: Server;
  let url: string;
  let answer = 200;
  const got: { headers: IncomingHttpHeaders; body: string }[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        got.push({ headers: req.headers, body });
        res.writeHead(answer).end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  const log = async () => data<WebhookDeliveryRecord[]>(await call(owner, 'GET', `${base}/webhook-deliveries`));
  const settled = async (reference: string) => {
    for (let i = 0; i < 50; i++) {
      const row = (await log()).find((d) => d.reference === reference);
      if (row && (row.status !== 'pending' || row.responseStatus)) return row;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('never sent');
  };

  it('are signed, retried with longer waits, given up in the end, and can be sent again', async () => {
    const hook = data<WebhookRecord & { secret: string }>(await call(owner, 'POST', `${base}/webhooks`, { url, events: ['booking.created', 'booking.cancelled'], active: true }), 201);
    expect(hook.secret).toMatch(/^whsec_/);
    expect((await call(owner, 'GET', `${base}/webhooks`)).body).not.toContain(hook.secret);
    expect((await runAsSystem(() => Webhook.findOne({ _id: hook.id }).lean()))!.secret.toString()).not.toContain(hook.secret);

    const b = data<PublicBooking>(await place(order(90)), 201);
    expect(await settled(b.reference)).toMatchObject({ status: 'delivered', attempts: 1, responseStatus: 200, event: 'booking.created' });
    const { headers, body } = got[0]!;
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(headers['x-resort-signature']))!;
    expect(createHmac('sha256', hook.secret).update(`${t}.${body}`).digest('hex')).toBe(v1);
    expect(JSON.parse(body)).toMatchObject({ id: headers['x-resort-delivery'], event: 'booking.created', data: { reference: b.reference, total: b.total } });
    expect(body).not.toContain('web@example.com');

    answer = 500;
    data(await call(site(), 'POST', `/public/bookings/${b.reference}/cancel`, {}));
    await settled(b.reference);
    const failing = () => runAsSystem(() => WebhookDelivery.findOne({ reference: b.reference, event: 'booking.cancelled' }).lean());
    let row = (await failing())!;
    // It waits for its next try; someone who repaired the website can send it at once.
    expect(data<WebhookDeliveryRecord>(await call(owner, 'POST', `${base}/webhook-deliveries/${String(row._id)}/resend`))).toMatchObject({ status: 'pending', attempts: 1, responseStatus: 500 });
    row = (await failing())!;
    for (const [i, minutes] of WEBHOOK_RETRY_MINUTES.entries()) {
      expect(row).toMatchObject({ status: 'pending', attempts: i + 1, responseStatus: 500 });
      const due = row.nextAttemptAt!;
      if (i > 0) expect(due.getTime() - (row as unknown as { sentAt: number }).sentAt).toBe(minutes * 60_000);
      await sendDueWebhooks(ctx.app, new Date(due.getTime() - 1));
      expect((await failing())!.attempts).toBe(i + 1);
      // Two servers wake up at the same time: one sends.
      await Promise.all([sendDueWebhooks(ctx.app, due), sendDueWebhooks(ctx.app, due)]);
      row = Object.assign((await failing())!, { sentAt: due.getTime() });
    }
    expect(row).toMatchObject({ status: 'failed', attempts: WEBHOOK_RETRY_MINUTES.length + 1, nextAttemptAt: null });

    answer = 204;
    expect(data<WebhookDeliveryRecord>(await call(owner, 'POST', `${base}/webhook-deliveries/${String(row._id)}/resend`))).toMatchObject({ status: 'delivered', attempts: 1, responseStatus: 204 });
    expect(got.at(-1)!.headers['x-resort-delivery']).toBe(String(row._id));
    data(await call(owner, 'DELETE', `${base}/webhooks/${hook.id}`));
  });

  it('a desk booking is told too; a switched-off hook is left alone; settings permission is needed', async () => {
    const hook = data<WebhookRecord>(await call(owner, 'POST', `${base}/webhooks`, { url, events: ['booking.cancelled'], active: true }), 201);
    const b = data<PublicBooking>(await place(order(94)), 201);
    data(await call(owner, 'PUT', `${base}/webhooks/${hook.id}`, { url, events: ['booking.cancelled'], active: false }));
    data(await call(site(), 'POST', `/public/bookings/${b.reference}/cancel`, {}));
    expect((await log()).some((d) => d.reference === b.reference)).toBe(false);
    expect((await call(viewer, 'POST', `${base}/webhooks`, { url, events: ['booking.created'], active: true })).statusCode).toBe(403);
  });

  it('do not reach machines behind the firewall', async () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'text']) expect(isPublicAddress(a), a).toBe(false);
    for (const a of ['93.184.216.34', '2606:2800:220:1::1', '::ffff:8.8.8.8']) expect(isPublicAddress(a), a).toBe(true);
    for (const u of ['http://example.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://[::1]/x', 'https://intranet/x', 'https://user:pass@example.com/']) expect(urlProblem(u, false), u).not.toBeNull();
    expect(urlProblem('https://example.com/hook', false)).toBeNull();
    // A public-looking name that points inside.
    await expect(safePost('https://localhost.localdomain.example.invalid/', '{}', {}, { allowPrivate: false, timeoutMs: 2000 })).rejects.toThrow();
  });
});
