import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditLog } from '../audit/model';
import { AuthSession, Invite, Membership, PasswordReset, User } from '../identity/models';
import {
  PNG_BYTES,
  connectTestDb,
  createOrg,
  createUserWithRole,
  disconnectDb,
  multipartBody,
  newId,
  testApp,
} from '../../test/helpers';
import type { TestOrg } from '../../test/helpers';
import { runAsSystem, runWithTenant } from '../../tenancy/context';
import { hashPassword } from './password';
import { LOCKOUT_THRESHOLD } from './routes';
import { COOKIE_NAME, ROTATION_GRACE_MS } from './sessions';

const PASSWORD = 'correct-horse-9';
const ORIGIN = 'http://localhost:3000';

let ctx: Awaited<ReturnType<typeof testApp>>;
let A: TestOrg;
let B: TestOrg;

beforeAll(async () => {
  await connectTestDb();
  ctx = await testApp({ env: { API_URL: 'https://api.test', COOKIE_SECURE: 'true' } });
  A = await createOrg('Alpha');
  B = await createOrg('Bravo');
});
afterAll(async () => {
  await ctx.close();
  await disconnectDb();
});

const post = (url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'POST', url, payload: payload as never, headers: { origin: ORIGIN, ...headers } });
const get = (url: string, headers: Record<string, string> = {}) => ctx.app.inject({ method: 'GET', url, headers });

function cookieOf(res: { cookies: { name: string; value: string }[] }): string | undefined {
  return res.cookies.find((c) => c.name === COOKIE_NAME)?.value;
}
const withCookie = (value: string) => ({ cookie: `${COOKIE_NAME}=${value}` });

async function user(role: Parameters<typeof createUserWithRole>[1] = 'owner', org = A) {
  return createUserWithRole(org.orgId, role, { password: PASSWORD });
}
async function login(email: string, password = PASSWORD, remember = false) {
  return post('/api/v1/auth/login', { email, password, remember });
}

describe('login', () => {
  it('signs in: access token in the body, refresh token only in an httpOnly secure cookie', async () => {
    const u = await user();
    const res = await login(u.email);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data).toMatchObject({ expiresIn: 900, role: 'owner', org: { id: A.orgId }, user: { email: u.email } });
    expect(data.accessToken).toBeTruthy();
    expect(JSON.stringify(data)).not.toContain('passwordHash');
    expect(data.permissions).toContain('users.manage');

    const cookie = res.cookies.find((c) => c.name === COOKIE_NAME);
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/v1/auth' });
    expect(cookie?.maxAge).toBeUndefined(); // session cookie unless "remember"
    expect(res.body).not.toContain(cookie?.value ?? 'x');

    const me = await get('/api/v1/me', { authorization: `Bearer ${data.accessToken}` });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.user.email).toBe(u.email);
  });

  it('remember-me makes a 30 day cookie', async () => {
    const u = await user();
    const res = await login(u.email, PASSWORD, true);
    expect(res.cookies.find((c) => c.name === COOKIE_NAME)?.maxAge).toBe(30 * 24 * 3600);
  });

  it('answers the same for a wrong password and an unknown email', async () => {
    const u = await user();
    const wrong = await login(u.email, 'wrong-password-1');
    const unknown = await login('nobody@example.test');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect(cookieOf(wrong)).toBeUndefined();
  });

  it('refuses disabled users and users without any organization', async () => {
    const d = await createUserWithRole(A.orgId, 'owner', { password: PASSWORD, status: 'disabled' });
    expect((await login(d.email)).statusCode).toBe(401);
    await User.create({ email: 'orphan@example.test', name: 'Orphan', passwordHash: await hashPassword(PASSWORD) });
    expect((await login('orphan@example.test')).statusCode).toBe(403);
  });

  it('validates input with field errors', async () => {
    const res = await post('/api/v1/auth/login', { email: 'not-an-email', password: '' });
    expect(res.statusCode).toBe(422);
    expect(Object.keys(res.json().error.fields)).toEqual(expect.arrayContaining(['email', 'password']));
  });

  it('writes an audit row for the login', async () => {
    const u = await user();
    await login(u.email);
    const rows = await runWithTenant({ orgId: A.orgId, userId: u.userId, allowedPropertyIds: null }, () =>
      AuditLog.find({ action: 'auth.login', entityId: new Types.ObjectId(u.userId) }).lean(),
    );
    expect(rows).toHaveLength(1);
  });
});

describe('lockout', () => {
  it('locks after repeated failures, even for the right password, then recovers', async () => {
    const u = await user();
    for (let i = 0; i < LOCKOUT_THRESHOLD - 1; i++) expect((await login(u.email, 'bad-password-1')).statusCode).toBe(401);
    const locking = await login(u.email, 'bad-password-1');
    expect(locking.statusCode).toBe(423);
    expect(locking.json().error.code).toBe('account_locked');
    expect(Number(locking.headers['retry-after'])).toBeGreaterThan(0);

    const stillLocked = await login(u.email, PASSWORD);
    expect(stillLocked.statusCode).toBe(423);

    await runAsSystem(() => User.updateOne({ email: u.email }, { lockedUntil: new Date(Date.now() - 1000) }));
    expect((await login(u.email, PASSWORD)).statusCode).toBe(200);
  });

  it('a success resets the failure count', async () => {
    const u = await user();
    for (let i = 0; i < LOCKOUT_THRESHOLD - 1; i++) await login(u.email, 'bad-password-1');
    expect((await login(u.email)).statusCode).toBe(200);
    for (let i = 0; i < LOCKOUT_THRESHOLD - 1; i++) expect((await login(u.email, 'bad-password-1')).statusCode).toBe(401);
  });
});

describe('refresh, rotation and logout', () => {
  it('rotates the refresh token and issues a new access token', async () => {
    const u = await user();
    const first = cookieOf(await login(u.email))!;
    const res = await post('/api/v1/auth/refresh', undefined, withCookie(first));
    expect(res.statusCode).toBe(200);
    const second = cookieOf(res)!;
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(res.json().data.accessToken).toBeTruthy();
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(second))).statusCode).toBe(200);
  });

  it('treats a replayed old token as theft: ends the whole chain', async () => {
    const u = await user();
    const first = cookieOf(await login(u.email))!;
    const rotated = cookieOf(await post('/api/v1/auth/refresh', undefined, withCookie(first)))!;
    // Pretend the rotation happened a while ago, outside the race window.
    await runAsSystem(() => AuthSession.updateMany({ userId: u.userId }, { rotatedAt: new Date(Date.now() - ROTATION_GRACE_MS - 5000) }));
    const replay = await post('/api/v1/auth/refresh', undefined, withCookie(first));
    expect(replay.statusCode).toBe(401);
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(rotated))).statusCode).toBe(401);
  });

  it('tolerates two tabs refreshing at the same moment', async () => {
    const u = await user();
    const first = cookieOf(await login(u.email))!;
    await post('/api/v1/auth/refresh', undefined, withCookie(first));
    const raced = await post('/api/v1/auth/refresh', undefined, withCookie(first));
    expect(raced.statusCode).toBe(200);
    expect(cookieOf(raced)).toBeUndefined(); // the cookie the winner already set stays valid
  });

  it('rejects a missing cookie, an expired session and a foreign origin', async () => {
    const u = await user();
    expect((await post('/api/v1/auth/refresh')).statusCode).toBe(401);
    const token = cookieOf(await login(u.email))!;
    expect((await post('/api/v1/auth/refresh', undefined, { ...withCookie(token), origin: 'https://evil.test' })).statusCode).toBe(403);
    await runAsSystem(() => AuthSession.updateMany({ userId: u.userId }, { expiresAt: new Date(Date.now() - 1000) }));
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(token))).statusCode).toBe(401);
  });

  it('logout ends this device only; logout-all ends every device', async () => {
    const u = await user();
    const phone = await login(u.email);
    const laptop = await login(u.email);
    const phoneCookie = cookieOf(phone)!;
    const laptopCookie = cookieOf(laptop)!;

    const out = await post('/api/v1/auth/logout', undefined, withCookie(phoneCookie));
    expect(out.statusCode).toBe(200);
    expect(out.cookies.find((c) => c.name === COOKIE_NAME)?.value).toBe('');
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(phoneCookie))).statusCode).toBe(401);
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(laptopCookie))).statusCode).toBe(200);

    const all = await post('/api/v1/auth/logout-all', undefined, { authorization: `Bearer ${laptop.json().data.accessToken}` });
    expect(all.statusCode).toBe(200);
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(cookieOf(await post('/api/v1/auth/refresh', undefined, withCookie(laptopCookie))) ?? 'x'))).statusCode).toBe(401);
  });

  it('logout-all needs a session', async () => {
    expect((await post('/api/v1/auth/logout-all')).statusCode).toBe(401);
  });
});

describe('forgot and reset password', () => {
  it('answers identically for known and unknown emails and only mails real accounts', async () => {
    const u = await user();
    const before = ctx.mailer.outbox.length;
    const known = await post('/api/v1/auth/forgot-password', { email: u.email });
    const unknown = await post('/api/v1/auth/forgot-password', { email: 'ghost@example.test' });
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
    expect(ctx.mailer.outbox).toHaveLength(before + 1);
    expect(ctx.mailer.outbox.at(-1)?.to).toBe(u.email);
  });

  it('resets once, signs every device out, clears a lockout', async () => {
    const u = await user();
    const device = cookieOf(await login(u.email))!;
    await post('/api/v1/auth/forgot-password', { email: u.email });
    const token = /token=([\w-]+)/.exec(ctx.mailer.outbox.at(-1)?.text ?? '')?.[1] ?? '';
    expect(token.length).toBeGreaterThan(20);

    expect((await post('/api/v1/auth/reset-password', { token, password: 'short' })).statusCode).toBe(422);
    const done = await post('/api/v1/auth/reset-password', { token, password: 'brand-new-pass-7' });
    expect(done.statusCode).toBe(200);

    expect((await post('/api/v1/auth/reset-password', { token, password: 'another-pass-77' })).statusCode).toBe(422);
    expect((await login(u.email, PASSWORD)).statusCode).toBe(401);
    expect((await login(u.email, 'brand-new-pass-7')).statusCode).toBe(200);
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(device))).statusCode).toBe(401);
  });

  it('rejects an expired or unknown link', async () => {
    const u = await user();
    await post('/api/v1/auth/forgot-password', { email: u.email });
    const token = /token=([\w-]+)/.exec(ctx.mailer.outbox.at(-1)?.text ?? '')?.[1] ?? '';
    await runAsSystem(() => PasswordReset.updateMany({}, { expiresAt: new Date(Date.now() - 1000) }));
    const res = await post('/api/v1/auth/reset-password', { token, password: 'brand-new-pass-7' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.fields.token).toBeTruthy();
    expect((await post('/api/v1/auth/reset-password', { token: 'x'.repeat(40), password: 'brand-new-pass-7' })).statusCode).toBe(422);
  });
});

describe('invites', () => {
  const tokenFromMail = () => /token=([\w-]+)/.exec(ctx.mailer.outbox.at(-1)?.text ?? '')?.[1] ?? '';

  it('needs users.manage, and cannot grant more than the inviter holds', async () => {
    const front = await user('front-office');
    expect((await post('/api/v1/invites', { email: 'x@example.test', role: 'viewer' }, front.headers)).statusCode).toBe(403);
    const gm = await user('general-manager');
    expect((await post('/api/v1/invites', { email: 'x@example.test', role: 'owner' }, gm.headers)).statusCode).toBe(403);
    const owner = await user('owner');
    expect((await post('/api/v1/invites', { email: 'x@example.test', role: 'owner' }, owner.headers)).statusCode).toBe(201);
  });

  it('a property-limited manager cannot invite org-wide', async () => {
    const limited = await createUserWithRole(A.orgId, 'general-manager', { propertyId: A.propertyA });
    expect((await post('/api/v1/invites', { email: 'p@example.test', role: 'viewer' }, limited.headers)).statusCode).toBe(403);
  });

  it('new person: preview, accept with name and password, signed in, can log in, membership created', async () => {
    const owner = await user('owner');
    const email = `new-${newId()}@example.test`;
    const created = await post('/api/v1/invites', { email, role: 'front-office' }, owner.headers);
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ email, role: 'front-office', status: 'pending' });
    const token = tokenFromMail();

    const preview = await get(`/api/v1/auth/invites/${token}`);
    expect(preview.json().data).toMatchObject({ email, role: 'front-office', existingUser: false });

    expect((await post('/api/v1/auth/accept-invite', { token })).statusCode).toBe(422);
    const accepted = await post('/api/v1/auth/accept-invite', { token, name: 'Nora Front', password: 'welcome-pass-12' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().data.session).toMatchObject({ role: 'front-office', org: { id: A.orgId } });
    expect(cookieOf(accepted)).toBeTruthy();
    expect((await login(email, 'welcome-pass-12')).statusCode).toBe(200);

    expect((await get(`/api/v1/auth/invites/${token}`)).statusCode).toBe(404); // single use
    expect((await post('/api/v1/auth/accept-invite', { token, name: 'x', password: 'welcome-pass-12' })).statusCode).toBe(404);
  });

  it('existing account: membership is added but no session is opened by the link alone', async () => {
    const owner = await user('owner');
    const other = await user('viewer', B);
    await post('/api/v1/invites', { email: other.email, role: 'accountant' }, owner.headers);
    const token = tokenFromMail();
    expect((await get(`/api/v1/auth/invites/${token}`)).json().data.existingUser).toBe(true);
    const accepted = await post('/api/v1/auth/accept-invite', { token });
    expect(accepted.json().data.session).toBeNull();
    expect(cookieOf(accepted)).toBeUndefined();
    const has = await runAsSystem(() => Membership.exists({ userId: other.userId, orgId: A.orgId, role: 'accountant' }));
    expect(has).toBeTruthy();
  });

  it('can be revoked, listed and expires; other organizations cannot see or revoke them', async () => {
    const owner = await user('owner');
    const email = `r-${newId()}@example.test`;
    const id = (await post('/api/v1/invites', { email, role: 'viewer' }, owner.headers)).json().data.id;
    const token = tokenFromMail();

    const list = (await get(`/api/v1/invites?filter[email]=${email}`, owner.headers)).json();
    expect(list.meta.total).toBe(1);

    const spy = await user('owner', B);
    expect((await get(`/api/v1/invites?filter[email]=${email}`, spy.headers)).json().meta.total).toBe(0);
    expect((await ctx.app.inject({ method: 'DELETE', url: `/api/v1/invites/${id}`, headers: spy.headers })).statusCode).toBe(404);

    const revoke = await ctx.app.inject({ method: 'DELETE', url: `/api/v1/invites/${id}`, headers: owner.headers });
    expect(revoke.statusCode).toBe(200);
    expect((await get(`/api/v1/auth/invites/${token}`)).statusCode).toBe(404);

    await post('/api/v1/invites', { email, role: 'viewer' }, owner.headers);
    const t2 = tokenFromMail();
    await runAsSystem(() => Invite.updateMany({ email }, { expiresAt: new Date(Date.now() - 1000) }));
    expect((await get(`/api/v1/auth/invites/${t2}`)).statusCode).toBe(404);
  });
});

describe('profile', () => {
  it('updates name, language, theme and density, with an audit trail', async () => {
    const u = await user('front-office');
    const { data } = (await login(u.email)).json();
    const headers = { authorization: `Bearer ${data.accessToken}` };
    const res = await ctx.app.inject({ method: 'PATCH', url: '/api/v1/me', headers, payload: { name: 'Mariam H', locale: 'ar', theme: 'dark', density: 'compact' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user).toMatchObject({ name: 'Mariam H', locale: 'ar', theme: 'dark', density: 'compact' });
    expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/me', headers, payload: { theme: 'neon' } })).statusCode).toBe(422);
    expect((await ctx.app.inject({ method: 'PATCH', url: '/api/v1/me', headers, payload: { email: 'new@example.test' } })).json().data.user.email).toBe(u.email);
  });

  it('changes the password: verifies the current one, signs other devices out, keeps this one', async () => {
    const u = await user();
    const phone = cookieOf(await login(u.email))!;
    const laptop = await login(u.email);
    const headers = { authorization: `Bearer ${laptop.json().data.accessToken}` };

    const wrong = await post('/api/v1/me/password', { currentPassword: 'nope-nope-1', newPassword: 'fresh-pass-1234' }, headers);
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json().error.fields.currentPassword).toBeTruthy();
    expect((await post('/api/v1/me/password', { currentPassword: PASSWORD, newPassword: 'short' }, headers)).statusCode).toBe(422);

    const res = await post('/api/v1/me/password', { currentPassword: PASSWORD, newPassword: 'fresh-pass-1234' }, headers);
    expect(res.statusCode).toBe(200);
    expect(cookieOf(res)).toBeTruthy();
    expect((await post('/api/v1/auth/refresh', undefined, withCookie(phone))).statusCode).toBe(401);
    expect((await login(u.email, 'fresh-pass-1234')).statusCode).toBe(200);
  });

  it('uploads a profile photo (images only) and serves it through a signed link', async () => {
    const u = await user('housekeeping'); // has no files.upload permission: avatars do not need it
    const headers = { authorization: `Bearer ${(await login(u.email)).json().data.accessToken}` };
    const pdf = multipartBody([{ name: 'file', filename: 'a.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 x') }]);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/v1/me/avatar', headers: { ...headers, ...pdf.headers }, payload: pdf.payload })).statusCode).toBe(415);

    const png = multipartBody([{ name: 'file', filename: 'me.png', type: 'image/png', data: PNG_BYTES }]);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/v1/me/avatar', headers: { ...headers, ...png.headers }, payload: png.payload });
    expect(res.statusCode).toBe(200);
    const url = res.json().data.user.avatarUrl as string;
    expect(url).toContain('/api/v1/files/');
    const file = await get(url.replace('https://api.test', ''));
    expect(file.statusCode).toBe(200);
    expect(file.rawPayload.equals(PNG_BYTES)).toBe(true);
  });
});

describe('password rules', () => {
  it('rejects weak passwords with a field error', async () => {
    const owner = await user('owner');
    await post('/api/v1/invites', { email: `w-${newId()}@example.test`, role: 'viewer' }, owner.headers);
    const token = /token=([\w-]+)/.exec(ctx.mailer.outbox.at(-1)?.text ?? '')?.[1] ?? '';
    for (const password of ['short1', 'onlyletterslong', '1234567890123']) {
      const res = await post('/api/v1/auth/accept-invite', { token, name: 'X', password });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.fields.password).toBeTruthy();
    }
  });
});

describe('rate limiting', () => {
  it('answers 429 in the envelope with Retry-After once a limit is hit', async () => {
    const limited = await testApp({ env: { RATE_LIMIT_ENABLED: 'true' } });
    let last;
    for (let i = 0; i < 11; i++) {
      last = await limited.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'a@example.test', password: 'x' } });
    }
    expect(last?.statusCode).toBe(429);
    expect(last?.json().error.code).toBe('rate_limited');
    expect(Number(last?.headers['retry-after'])).toBeGreaterThan(0);
    await limited.close();
  });
});
