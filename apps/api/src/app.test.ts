import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createTokens } from './auth/tokens';
import { registerSecurity } from './plugins/security';
import { Membership } from './modules/identity/models';
import { AuditLog } from './modules/audit/model';
import { writeAudit } from './modules/audit/service';
import { runAsSystem, runWithTenant } from './tenancy/context';
import {
  TEST_SECRET,
  connectTestDb,
  createOrg,
  createUserWithRole,
  disconnectDb,
  newId,
  testApp,
  testEnv,
  tokenFor,
} from './test/helpers';
import type { TestOrg } from './test/helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

const get = (url: string, headers?: Record<string, string>) => ctx.app.inject({ method: 'GET', url, headers });

describe('health', () => {
  it('reports ok with a database ping, in the envelope', async () => {
    const res = await get('/api/v1/health');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toMatchObject({ status: 'ok', product: 'Resort OS', db: { ok: true } });
    expect(body.meta).toEqual({});
  });

  it('answers 503 in the error envelope when the database is down', async () => {
    const down = await testApp({ ping: async () => ({ ok: false }) });
    const res = await down.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: { code: 'service_unavailable', message: 'The database is not reachable' } });
    await down.close();
  });
});

describe('authentication', () => {
  it('rejects a missing, malformed or forged token with 401', async () => {
    for (const headers of [{}, { authorization: 'Bearer nope' }, { authorization: 'Basic abc' }] as Record<string, string>[]) {
      const res = await get('/api/v1/audit-logs', headers);
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('unauthenticated');
    }
    const forged = await createTokens('another-secret-another-secret-123456789').signAccessToken({ userId: newId(), orgId: A.orgId });
    expect((await get('/api/v1/audit-logs', { authorization: `Bearer ${forged}` })).statusCode).toBe(401);
  });

  it('rejects a disabled user and a user with no membership in the token org', async () => {
    const disabled = await createUserWithRole(A.orgId, 'owner', { status: 'disabled' });
    expect((await get('/api/v1/audit-logs', disabled.headers)).statusCode).toBe(401);

    const owner = await createUserWithRole(A.orgId, 'owner');
    const crossOrg = await tokenFor(owner.userId, B.orgId); // valid signature, wrong organization
    const res = await get('/api/v1/audit-logs', crossOrg);
    expect(res.statusCode).toBe(403);
  });

  it('applies a revoked role on the very next request', async () => {
    const gm = await createUserWithRole(A.orgId, 'general-manager');
    expect((await get('/api/v1/audit-logs', gm.headers)).statusCode).toBe(200);
    await runAsSystem(() => Membership.deleteMany({ userId: gm.userId }));
    expect((await get('/api/v1/audit-logs', gm.headers)).statusCode).toBe(403);
  });

  it('keeps unknown routes behind sign-in and answers 404 in the envelope once signed in', async () => {
    expect((await get('/api/v1/nothing')).statusCode).toBe(401);
    const owner = await createUserWithRole(A.orgId, 'owner');
    const res = await get('/api/v1/nothing', owner.headers);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });
});

describe('permissions are enforced', () => {
  it('403s a role without the key and allows one that has it', async () => {
    const viewer = await createUserWithRole(A.orgId, 'viewer');
    const denied = await get('/api/v1/audit-logs', viewer.headers);
    expect(denied.statusCode).toBe(403);
    expect(denied.json()).toEqual({ error: { code: 'forbidden', message: 'You do not have permission to do this' } });

    const hr = await createUserWithRole(A.orgId, 'hr');
    expect((await get('/api/v1/audit-logs', hr.headers)).statusCode).toBe(403);

    const gm = await createUserWithRole(A.orgId, 'general-manager');
    expect((await get('/api/v1/audit-logs', gm.headers)).statusCode).toBe(200);
  });

  it('checks the upload key on POST /files', async () => {
    const viewer = await createUserWithRole(A.orgId, 'viewer');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/files', headers: viewer.headers });
    expect(res.statusCode).toBe(403);
  });

  it('refuses to boot when a route declares no permission', () => {
    const app = Fastify();
    registerSecurity(app, createTokens(TEST_SECRET));
    expect(() => app.get('/open-by-accident', async () => 'oops')).toThrow(/must declare config.permission, config.public or config.self/);
  });

  it('builds the real app only with a strong secret', () => {
    expect(() => buildApp(testEnv({ JWT_SECRET: 'short' }))).toThrow(/JWT_SECRET/);
  });
});

describe('property-limited roles', () => {
  it('see only their property\'s audit rows, and org-wide roles see everything', async () => {
    const owner = await createUserWithRole(A.orgId, 'owner');
    await runWithTenant({ orgId: A.orgId, userId: owner.userId, allowedPropertyIds: null }, async () => {
      await writeAudit({ action: 'booking.cancel', entity: 'booking', entityId: newId(), propertyId: A.propertyA });
      await writeAudit({ action: 'booking.cancel', entity: 'booking', entityId: newId(), propertyId: A.propertyB });
      await writeAudit({ action: 'org.rename', entity: 'organization', entityId: newId() });
    });
    const all = (await get('/api/v1/audit-logs?filter[action]=booking.cancel', owner.headers)).json();
    expect(all.meta.total).toBe(2);

    const manager = await createUserWithRole(A.orgId, 'general-manager', { propertyId: A.propertyA });
    const scoped = (await get('/api/v1/audit-logs', manager.headers)).json();
    expect(scoped.data.map((r: { propertyId: string | null }) => r.propertyId)).toEqual([A.propertyA]);
  });
});

describe('organization isolation over HTTP', () => {
  it('never returns another organization\'s audit rows', async () => {
    const ownerB = await createUserWithRole(B.orgId, 'owner');
    await runWithTenant({ orgId: B.orgId, userId: ownerB.userId, allowedPropertyIds: null }, async () => {
      await writeAudit({ action: 'secret.b', entity: 'thing', entityId: newId() });
    });
    const ownerA = await createUserWithRole(A.orgId, 'owner');
    const seenByA = (await get('/api/v1/audit-logs?pageSize=100', ownerA.headers)).json();
    expect(seenByA.data.some((r: { action: string }) => r.action === 'secret.b')).toBe(false);
    const asked = (await get('/api/v1/audit-logs?filter[action]=secret.b', ownerA.headers)).json();
    expect(asked.data).toEqual([]);
    const seenByB = (await get('/api/v1/audit-logs?filter[action]=secret.b', ownerB.headers)).json();
    expect(seenByB.meta.total).toBe(1);
  });
});

describe('list contract over HTTP', () => {
  it('rejects unknown filters, sorts and bad paging with a 422 naming the field', async () => {
    const owner = await createUserWithRole(A.orgId, 'owner');
    const res = await get('/api/v1/audit-logs?filter[password]=x&sort=secret&pageSize=1000', owner.headers);
    expect(res.statusCode).toBe(422);
    const { error } = res.json();
    expect(error.code).toBe('validation_failed');
    expect(Object.keys(error.fields)).toContain('pageSize');
  });

  it('pages with page, pageSize and total', async () => {
    const owner = await createUserWithRole(A.orgId, 'owner');
    await runWithTenant({ orgId: A.orgId, userId: owner.userId, allowedPropertyIds: null }, async () => {
      for (let i = 0; i < 5; i++) await writeAudit({ action: 'page.test', entity: 'thing', entityId: newId() });
    });
    const res = (await get('/api/v1/audit-logs?filter[action]=page.test&pageSize=2&page=3', owner.headers)).json();
    expect(res.meta).toEqual({ page: 3, pageSize: 2, total: 5 });
    expect(res.data).toHaveLength(1);
    // The wire shape is the shared AuditLogEntry: no Mongo internals such as _id, orgId or __v.
    expect(Object.keys(res.data[0]).sort()).toEqual(['action', 'actorId', 'changes', 'createdAt', 'entity', 'entityId', 'id', 'propertyId']);
  });
});

describe('audit log', () => {
  it('records the actor and cannot be changed', async () => {
    const owner = await createUserWithRole(A.orgId, 'owner');
    await runWithTenant({ orgId: A.orgId, userId: owner.userId, allowedPropertyIds: null }, async () => {
      await writeAudit({ action: 'rate.update', entity: 'rate', entityId: newId(), changes: [{ field: 'price', from: 100, to: 120 }] });
      const row = await AuditLog.findOne({ action: 'rate.update' });
      expect(String(row?.actorId)).toBe(owner.userId);
      await expect(AuditLog.updateOne({ action: 'rate.update' }, { action: 'x' })).rejects.toThrow(/cannot be changed/);
      await expect(AuditLog.deleteMany({})).rejects.toThrow(/cannot be changed/);
    });
  });
});

describe('mail', () => {
  it('records console mail in the outbox', async () => {
    await ctx.app.mailer.send({ to: 'guest@example.test', subject: 'Welcome', text: 'Hello' });
    expect(ctx.mailer.outbox).toEqual([{ to: 'guest@example.test', subject: 'Welcome', text: 'Hello' }]);
  });
});

describe('CORS', () => {
  it('allows only the configured web origin', async () => {
    const ok = await ctx.app.inject({ method: 'OPTIONS', url: '/api/v1/health', headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'GET' } });
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await ctx.app.inject({ method: 'OPTIONS', url: '/api/v1/health', headers: { origin: 'https://evil.test', 'access-control-request-method': 'GET' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });
});
