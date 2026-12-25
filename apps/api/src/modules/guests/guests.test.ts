import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG_BYTES, connectTestDb, createOrg, createUserWithRole, disconnectDb, multipartBody, testApp } from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;
let owner: { headers: { authorization: string } };
let frontOffice: { headers: { authorization: string } };
let viewer: { headers: { authorization: string } };
let ownerB: { headers: { authorization: string } };

type H = { authorization: string };
const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, headers: H, payload?: unknown) =>
  ctx.app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp();
  A = await createOrg('Guesta');
  B = await createOrg('Guestb');
  owner = await createUserWithRole(A.orgId, 'owner');
  frontOffice = await createUserWithRole(A.orgId, 'front-office');
  viewer = await createUserWithRole(A.orgId, 'viewer');
  ownerB = await createUserWithRole(B.orgId, 'owner');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

async function add(fields: Record<string, unknown>, headers = owner.headers) {
  const res = await call('POST', '/api/v1/guests', headers, fields);
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string; [k: string]: unknown };
}

describe('guests', () => {
  it('creates a guest with an E.164 phone and a lowercase email', async () => {
    const g = await add({ firstName: 'Layla', lastName: 'Haddad', nationality: 'LB', phone: '050 111 2222', email: 'Layla@Example.com' });
    expect(g).toMatchObject({ phone: '+971501112222', email: 'layla@example.com', stayCount: 0, blacklisted: false });
    expect((await call('POST', '/api/v1/guests', owner.headers, { firstName: 'X', lastName: 'Y', phone: 'abc' })).statusCode).toBe(422);
    expect((await call('POST', '/api/v1/guests', owner.headers, { firstName: 'X', lastName: 'Y', nationality: 'ZZ' })).statusCode).toBe(422);
  });

  it('searches every word, filters and sorts', async () => {
    await add({ firstName: 'Omar', lastName: 'Siddiqui', nationality: 'PK', vip: true, tags: ['honeymoon'], idType: 'passport', idNumber: 'AB1234567' });
    await add({ firstName: 'Omar', lastName: 'Nasser', nationality: 'AE', tags: ['family'] });
    const q = async (qs: string) => (await call('GET', `/api/v1/guests?${qs}`, owner.headers)).json().data as { lastName: string }[];
    expect((await q('q=omar%20sidd')).map((g) => g.lastName)).toEqual(['Siddiqui']);
    expect((await q('filter[vip]=true')).map((g) => g.lastName)).toContain('Siddiqui');
    expect((await q('filter[nationality]=AE&q=omar')).map((g) => g.lastName)).toEqual(['Nasser']);
    expect((await q('filter[tags]=honeymoon')).map((g) => g.lastName)).toEqual(['Siddiqui']);
    expect((await q('q=ab1234567')).map((g) => g.lastName)).toEqual(['Siddiqui']);
    expect((await q('q=0501112222')).map((g) => g.lastName)).toEqual(['Haddad']);
    expect((await q('filter[repeat]=true')).length).toBe(0);
    expect((await call('GET', '/api/v1/guests?filter[nope]=1', owner.headers)).statusCode).toBe(422);
    const tags = (await call('GET', '/api/v1/guests/tags', owner.headers)).json().data as string[];
    expect(tags).toEqual(expect.arrayContaining(['family', 'honeymoon']));
  });

  it('hides ID numbers from people without the ID permission', async () => {
    const g = await add({ firstName: 'Mask', lastName: 'Test', idType: 'emirates_id', idNumber: '784-1990-1234567-1' });
    const seen = (await call('GET', `/api/v1/guests/${g.id}`, frontOffice.headers)).json().data;
    expect(seen.idNumber).toBe('784-1990-1234567-1');
    const masked = (await call('GET', `/api/v1/guests/${g.id}`, viewer.headers)).json().data;
    expect(masked).toMatchObject({ idNumber: '•••• 67-1', idNumberMasked: true });
    expect((await call('POST', '/api/v1/guests', viewer.headers, { firstName: 'A', lastName: 'B' })).statusCode).toBe(403);
  });

  it('keeps organizations apart', async () => {
    const g = await add({ firstName: 'Private', lastName: 'Person' });
    expect((await call('GET', `/api/v1/guests/${g.id}`, ownerB.headers)).statusCode).toBe(404);
    expect((await call('GET', '/api/v1/guests?q=private', ownerB.headers)).json().meta.total).toBe(0);
  });

  it('blacklists with a reason and lifts it again', async () => {
    const g = await add({ firstName: 'Bad', lastName: 'Guest' });
    expect((await call('POST', `/api/v1/guests/${g.id}/blacklist`, owner.headers, { reason: 'x' })).statusCode).toBe(422);
    const res = await call('POST', `/api/v1/guests/${g.id}/blacklist`, owner.headers, { reason: 'Damaged the villa' });
    expect(res.json().data).toMatchObject({ blacklisted: true, blacklistReason: 'Damaged the villa' });
    expect((await call('GET', '/api/v1/guests?filter[blacklisted]=true', owner.headers)).json().meta.total).toBeGreaterThanOrEqual(1);
    const lifted = await call('DELETE', `/api/v1/guests/${g.id}/blacklist`, owner.headers);
    expect(lifted.json().data).toMatchObject({ blacklisted: false, blacklistReason: '' });
  });
});

describe('ID documents', () => {
  const upload = (guestId: string, side: string, headers: H, type = 'image/png', data = PNG_BYTES) => {
    const body = multipartBody([{ name: 'side', value: side }, { name: 'file', filename: 'id.png', type, data }]);
    return ctx.app.inject({ method: 'POST', url: `/api/v1/guests/${guestId}/documents`, headers: { ...headers, ...body.headers }, payload: body.payload });
  };

  it('stores images encrypted, serves them through a short link and logs every view', async () => {
    const g = await add({ firstName: 'Doc', lastName: 'Holder' });
    const res = await upload(g.id, 'front', frontOffice.headers);
    expect(res.statusCode).toBe(201);
    const [doc] = res.json().data.documents as { id: string; side: string }[];
    expect(doc).toMatchObject({ side: 'front' });

    // The bytes on disk are not the image.
    const entries = await readdir(ctx.uploadDir, { recursive: true, withFileTypes: true });
    const files = entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
    const raw = await Promise.all(files.map((f) => readFile(f)));
    expect(raw.some((b) => b.includes(Buffer.from('fake png body')))).toBe(false);
    expect(raw.length).toBeGreaterThan(0);

    const link = await call('GET', `/api/v1/guests/${g.id}/documents/${doc!.id}/url`, frontOffice.headers);
    expect(link.statusCode).toBe(200);
    const url = new URL(link.json().data.url);
    const dl = await ctx.app.inject({ method: 'GET', url: url.pathname + url.search });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toBe('image/png');
    expect(dl.headers['cache-control']).toContain('no-store');
    expect(Buffer.from(dl.rawPayload).equals(PNG_BYTES)).toBe(true);

    const audit = (await call('GET', `/api/v1/audit-logs?filter[entityId]=${g.id}`, owner.headers)).json().data as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['guest.id_upload', 'guest.id_view']));
  });

  it('refuses viewers, bad types, bad sides and tampered links', async () => {
    const g = await add({ firstName: 'Locked', lastName: 'Down' });
    const doc = (await upload(g.id, 'back', owner.headers)).json().data.documents[0] as { id: string };
    expect((await call('GET', `/api/v1/guests/${g.id}/documents/${doc.id}/url`, viewer.headers)).statusCode).toBe(403);
    expect((await upload(g.id, 'side', owner.headers)).statusCode).toBe(422);
    expect((await upload(g.id, 'front', owner.headers, 'image/gif')).statusCode).toBe(415);
    expect((await upload(g.id, 'front', owner.headers, 'image/png', Buffer.from('not a png at all'))).statusCode).toBe(415);
    const link = (await call('GET', `/api/v1/guests/${g.id}/documents/${doc.id}/url`, owner.headers)).json().data.url as string;
    const bad = new URL(link);
    bad.searchParams.set('signature', 'forged');
    expect((await ctx.app.inject({ method: 'GET', url: bad.pathname + bad.search })).statusCode).toBe(403);
    expect((await call('GET', `/api/v1/guests/${g.id}/documents/${doc.id}/url`, ownerB.headers)).statusCode).toBe(404);
  });

  it('replaces the image of a side when it is uploaded again', async () => {
    const g = await add({ firstName: 'Twice', lastName: 'Scanned' });
    await upload(g.id, 'front', owner.headers);
    const res = await upload(g.id, 'front', owner.headers);
    expect(res.json().data.documents).toHaveLength(1);
  });
});

describe('duplicates and merge', () => {
  it('finds guests sharing an ID number, phone or email', async () => {
    const a = await add({ firstName: 'Dina', lastName: 'Karam', idNumber: 'P 998877', phone: '0509998877', email: 'dina@example.com' });
    const b = await add({ firstName: 'Dina', lastName: 'Karam-Said', idNumber: 'p998877', phone: '0501110000' });
    const c = await add({ firstName: 'D.', lastName: 'Karam', phone: '+971509998877', email: 'DINA@example.com' });
    const forA = (await call('GET', `/api/v1/guests/${a.id}/duplicates`, owner.headers)).json().data as { guest: { id: string }; reasons: string[] }[];
    expect(forA.map((m) => m.guest.id).sort()).toEqual([b.id, c.id].sort());
    expect(forA.find((m) => m.guest.id === b.id)!.reasons).toEqual(['idNumber']);
    expect(forA.find((m) => m.guest.id === c.id)!.reasons.sort()).toEqual(['email', 'phone']);
    const groups = (await call('GET', '/api/v1/guests/duplicates', owner.headers)).json().data as { reason: string }[];
    expect(groups.map((g) => g.reason)).toEqual(expect.arrayContaining(['idNumber', 'phone', 'email']));
    const check = (await call('GET', '/api/v1/guests/duplicate-check?phone=050%20999%208877', owner.headers)).json().data as unknown[];
    expect(check).toHaveLength(2);
  });

  it('merges guests, keeps the chosen values and moves the history', async () => {
    const post = (id: string, side: string) => {
      const body = multipartBody([{ name: 'side', value: side }, { name: 'file', filename: 'x.png', type: 'image/png', data: PNG_BYTES }]);
      return ctx.app.inject({ method: 'POST', url: `/api/v1/guests/${id}/documents`, headers: { ...owner.headers, ...body.headers }, payload: body.payload });
    };
    const keep = await add({ firstName: 'Sam', lastName: 'Merge', phone: '0507770001', tags: ['a'], notes: 'Likes tea' });
    const gone = await add({ firstName: 'Samuel', lastName: 'Merge', phone: '0507770001', email: 'sam@example.com', tags: ['b'], vip: true, notes: 'Allergic to nuts', nationality: 'GB' });
    await post(gone.id, 'front');
    await post(gone.id, 'back');
    await post(keep.id, 'front');
    await call('POST', `/api/v1/guests/${gone.id}/blacklist`, owner.headers, { reason: 'Chargeback' });
    const res = await call('POST', '/api/v1/guests/merge', owner.headers, { primaryId: keep.id, duplicateIds: [gone.id], choices: { firstName: gone.id } });
    expect(res.statusCode).toBe(200);
    const m = res.json().data;
    expect(m).toMatchObject({ id: keep.id, firstName: 'Samuel', email: 'sam@example.com', nationality: 'GB', vip: true, blacklisted: true, blacklistReason: 'Chargeback' });
    expect(m.tags.sort()).toEqual(['a', 'b']);
    expect(m.notes).toContain('Likes tea');
    expect(m.notes).toContain('Allergic to nuts');
    expect(m.documents.map((d: { side: string }) => d.side).sort()).toEqual(['back', 'front']);
    expect((await call('GET', `/api/v1/guests/${gone.id}`, owner.headers)).statusCode).toBe(404);
    const audit = (await call('GET', `/api/v1/audit-logs?filter[entityId]=${keep.id}`, owner.headers)).json().data as { action: string }[];
    expect(audit.map((a) => a.action)).toContain('guest.merge');
    expect((await call('POST', '/api/v1/guests/merge', owner.headers, { primaryId: keep.id, duplicateIds: [keep.id] })).statusCode).toBe(422);
    expect((await call('POST', '/api/v1/guests/merge', ownerB.headers, { primaryId: keep.id, duplicateIds: [gone.id] })).statusCode).toBe(404);
  });
});
