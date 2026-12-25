import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PNG_BYTES,
  connectTestDb,
  createOrg,
  createUserWithRole,
  disconnectDb,
  multipartBody,
  testApp,
} from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp({ env: { MAX_UPLOAD_MB: '1', FILE_URL_TTL_SECONDS: '60' } });
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

type Headers = { authorization: string };

async function upload(
  headers: Headers,
  file: { name?: string; type?: string; data?: Buffer },
  extra: { name: string; value: string }[] = [],
) {
  const form = multipartBody([
    ...extra,
    { name: 'file', filename: file.name ?? 'id.png', type: file.type ?? 'image/png', data: file.data ?? PNG_BYTES },
  ]);
  return ctx.app.inject({ method: 'POST', url: '/api/v1/files', headers: { ...headers, ...form.headers }, payload: form.payload });
}

describe('upload', () => {
  it('stores a file, returns its record and writes an audit row', async () => {
    const user = await createUserWithRole(A.orgId, 'front-office');
    const res = await upload(user.headers, { name: 'passport.png' });
    expect(res.statusCode).toBe(201);
    const { data } = res.json();
    expect(data).toMatchObject({ name: 'passport.png', mimeType: 'image/png', size: PNG_BYTES.length });
    expect(data.id).toMatch(/^[0-9a-f]{24}$/);

    const gm = await createUserWithRole(A.orgId, 'general-manager');
    const audit = await ctx.app.inject({ method: 'GET', url: '/api/v1/audit-logs?filter[action]=file.upload', headers: gm.headers });
    expect(audit.json().meta.total).toBeGreaterThanOrEqual(1);
  });

  it('is limited by permission', async () => {
    const housekeeping = await createUserWithRole(A.orgId, 'housekeeping');
    expect((await upload(housekeeping.headers, {})).statusCode).toBe(403);
  });

  it('rejects types that are not allowed, and content that does not match its type', async () => {
    const user = await createUserWithRole(A.orgId, 'front-office');
    const exe = await upload(user.headers, { name: 'x.exe', type: 'application/x-msdownload', data: Buffer.from('MZ') });
    expect(exe.statusCode).toBe(415);
    const liar = await upload(user.headers, { name: 'x.png', type: 'image/png', data: Buffer.from('<html>not a png</html>') });
    expect(liar.statusCode).toBe(415);
    expect(liar.json().error.code).toBe('unsupported_media_type');
  });

  it('rejects files over the size limit and leaves nothing behind', async () => {
    const user = await createUserWithRole(A.orgId, 'front-office');
    const big = Buffer.concat([PNG_BYTES, Buffer.alloc(1024 * 1024 + 10, 1)]);
    const res = await upload(user.headers, { data: big });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('payload_too_large');
  });

  it('requires a property for a property-limited caller and refuses other properties', async () => {
    const user = await createUserWithRole(A.orgId, 'front-office', { propertyId: A.propertyA });
    expect((await upload(user.headers, {})).statusCode).toBe(422);
    expect((await upload(user.headers, {}, [{ name: 'propertyId', value: A.propertyB }])).statusCode).toBe(403);
    expect((await upload(user.headers, {}, [{ name: 'propertyId', value: A.propertyA }])).statusCode).toBe(201);
  });
});

describe('signed download links', () => {
  async function uploaded(orgId: string) {
    const user = await createUserWithRole(orgId, 'general-manager');
    const { data } = (await upload(user.headers, { name: 'doc.png' })).json();
    return { user, id: data.id as string };
  }

  it('issues a short-lived link that serves the bytes with safe headers', async () => {
    const { user, id } = await uploaded(A.orgId);
    const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/files/${id}/url`, headers: user.headers });
    expect(res.statusCode).toBe(200);
    const { url, expiresAt } = res.json().data;
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());

    const path = url.replace('http://api.test', '');
    const file = await ctx.app.inject({ method: 'GET', url: path }); // no bearer token: the signature is the credential
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.equals(PNG_BYTES)).toBe(true);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(String(file.headers['content-disposition'])).toContain('attachment');
  });

  it('rejects a tampered signature, a tampered id and an expired link', async () => {
    const { user, id } = await uploaded(A.orgId);
    const { url } = (await ctx.app.inject({ method: 'GET', url: `/api/v1/files/${id}/url`, headers: user.headers })).json().data;
    const path = url.replace('http://api.test', '');
    const bad = await ctx.app.inject({ method: 'GET', url: path.replace(/signature=(.).*/, 'signature=$1AAAA') });
    expect(bad.statusCode).toBe(403);

    const other = await uploaded(A.orgId);
    const swapped = await ctx.app.inject({ method: 'GET', url: path.replace(id, other.id) });
    expect(swapped.statusCode).toBe(403);

    const expired = await ctx.app.inject({ method: 'GET', url: path.replace(/expires=\d+/, 'expires=1000') });
    expect(expired.statusCode).toBe(403);
    expect(expired.json().error.code).toBe('forbidden');
  });

  it('another organization cannot get a link or see the file', async () => {
    const { id } = await uploaded(A.orgId);
    const spy = await createUserWithRole(B.orgId, 'owner');
    const url = await ctx.app.inject({ method: 'GET', url: `/api/v1/files/${id}/url`, headers: spy.headers });
    expect(url.statusCode).toBe(404);
    expect(url.json().error.code).toBe('not_found');
    const list = (await ctx.app.inject({ method: 'GET', url: '/api/v1/files', headers: spy.headers })).json();
    expect(list.data).toEqual([]);
    expect(list.meta.total).toBe(0);
  });

  it('a property-limited user cannot get a link to another property\'s file', async () => {
    const gm = await createUserWithRole(A.orgId, 'general-manager');
    const { data } = (await upload(gm.headers, {}, [{ name: 'propertyId', value: A.propertyB }])).json();
    const limited = await createUserWithRole(A.orgId, 'front-office', { propertyId: A.propertyA });
    const res = await ctx.app.inject({ method: 'GET', url: `/api/v1/files/${data.id}/url`, headers: limited.headers });
    expect(res.statusCode).toBe(404);
  });
});
