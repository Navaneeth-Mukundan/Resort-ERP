import { Types } from 'mongoose';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PRODUCT_NAME, acceptInviteSchema, forgotPasswordSchema, loginSchema, resetPasswordSchema } from '@resort/shared';
import type { InvitePreview, LoginResult } from '@resort/shared';
import { AppError, forbidden, invalid, notFound, unauthenticated } from '../../core/errors';
import { ok } from '../../core/envelope';
import { runAsSystem, runWithTenant } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { isDuplicateKey } from '../bookings/service';
import { Employee } from '../employees/models';
import type { AuditInput } from '../audit/service';
import { Invite, Membership, Organization, PasswordReset, User } from '../identity/models';
import { resetPasswordMail } from '../mail/templates';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password';
import {
  COOKIE_NAME,
  ROTATION_GRACE_MS,
  buildSessionInfo,
  clearRefreshCookie,
  createSession,
  revokeAllSessions,
  revokeFamily,
  setRefreshCookie,
  sha256,
  newToken,
} from './sessions';
import { AuthSession } from '../identity/models';
import { loadRoles } from '../../auth/roles';

export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_TTL_MS = 60 * 60 * 1000;
const ACCESS_TTL_SECONDS = 15 * 60;

const INVALID_LOGIN = 'Invalid email or password';

/** Writes an audit row for a user inside an organization they belong to (login happens before any tenant context). */
export function auditAs(orgId: string, userId: string, input: AuditInput): Promise<void> {
  return runWithTenant({ orgId, userId, allowedPropertyIds: null }, () => writeAudit(input));
}

/** Cookie-authenticated endpoints must come from our own web origin (CSRF defence on top of SameSite). */
function assertSameOrigin(app: FastifyInstance, request: FastifyRequest): void {
  const origin = request.headers.origin;
  if (origin && origin !== app.env.APP_URL) throw forbidden('Request origin is not allowed');
}

const rateLimit = (max: number, windowMinutes: number) => ({ max, timeWindow: `${windowMinutes} minutes` });

export function authRoutes(app: FastifyInstance): void {
  const enabled = app.env.RATE_LIMIT_ENABLED;
  const limit = (max: number, minutes: number) => (enabled ? { rateLimit: rateLimit(max, minutes) } : { rateLimit: false as const });

  async function issueLogin(
    request: FastifyRequest,
    reply: FastifyReply,
    userId: string,
    orgId: string,
    remember: boolean,
    familyId?: string,
  ): Promise<LoginResult | null> {
    const info = await buildSessionInfo(app, userId, orgId);
    if (!info) return null;
    const token = await createSession(request, { userId, orgId, remember, ...(familyId ? { familyId } : {}) });
    setRefreshCookie(app.env, reply, token, remember);
    const accessToken = await app.tokens.signAccessToken({ userId, orgId });
    return { accessToken, expiresIn: ACCESS_TTL_SECONDS, ...info };
  }
  app.decorate('issueLogin', issueLogin);

  app.post('/api/v1/auth/login', { config: { public: true, ...limit(10, 1) } }, async (request, reply) => {
    const { email, password, remember } = loginSchema.parse(request.body);
    const user = await runAsSystem(() => User.findOne({ email }).select('+passwordHash'));

    if (!user || user.status !== 'active' || !user.passwordHash) {
      await burnPasswordCheck(password);
      throw unauthenticated(INVALID_LOGIN);
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AppError('account_locked', 'Too many failed attempts. Try again later', undefined, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000));
    }

    if (!(await verifyPassword(user.passwordHash, password))) {
      user.failedLogins += 1;
      const lock = user.failedLogins >= LOCKOUT_THRESHOLD;
      if (lock) {
        user.lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
        user.failedLogins = 0;
      }
      await runAsSystem(() => user.save());
      if (lock) {
        const orgs = await runAsSystem(() => Membership.find({ userId: user._id }).distinct('orgId'));
        for (const orgId of orgs) await auditAs(String(orgId), String(user._id), { action: 'auth.lockout', entity: 'user', entityId: String(user._id) });
        throw new AppError('account_locked', 'Too many failed attempts. Try again later', undefined, LOCKOUT_MINUTES * 60);
      }
      throw unauthenticated(INVALID_LOGIN);
    }

    const memberships = await runAsSystem(() => Membership.find({ userId: user._id }).sort({ createdAt: 1 }).lean());
    const first = memberships[0];
    if (!first) throw forbidden('This account has no access yet. Ask for an invitation');
    const orgId = String(first.orgId);

    user.failedLogins = 0;
    user.lockedUntil = null;
    user.lastLoginAt = new Date();
    await runAsSystem(() => user.save());

    const result = await issueLogin(request, reply, String(user._id), orgId, remember);
    if (!result) throw forbidden('This account has no access yet. Ask for an invitation');
    await auditAs(orgId, String(user._id), { action: 'auth.login', entity: 'user', entityId: String(user._id) });
    return ok(result);
  });

  app.post('/api/v1/auth/refresh', { config: { public: true, ...limit(60, 1) } }, async (request, reply) => {
    assertSameOrigin(app, request);
    const raw = request.cookies[COOKIE_NAME];
    const fail = () => {
      clearRefreshCookie(app.env, reply);
      return unauthenticated('Your session has ended. Sign in again');
    };
    if (!raw) throw fail();

    const session = await runAsSystem(() => AuthSession.findOne({ tokenHash: sha256(raw) }));
    if (!session) throw fail();
    const now = Date.now();
    const userId = String(session.userId);
    const orgId = String(session.orgId);

    if (session.revokedAt) {
      const justRotated = session.rotatedAt && now - session.rotatedAt.getTime() < ROTATION_GRACE_MS;
      if (!justRotated) {
        // An old token came back: either a stolen copy or a long-dead tab. End the whole chain to be safe.
        await revokeFamily(session.familyId);
        throw fail();
      }
      // Two tabs raced: hand out an access token and leave the cookie the winner already received.
      const info = await buildSessionInfo(app, userId, orgId);
      if (!info) throw fail();
      const accessToken = await app.tokens.signAccessToken({ userId, orgId });
      return ok({ accessToken, expiresIn: ACCESS_TTL_SECONDS, ...info } satisfies LoginResult);
    }
    if (session.expiresAt.getTime() < now) throw fail();

    const info = await buildSessionInfo(app, userId, orgId);
    if (!info) {
      await revokeFamily(session.familyId);
      throw fail();
    }
    session.revokedAt = new Date(now);
    session.rotatedAt = new Date(now);
    await runAsSystem(() => session.save());
    const token = await createSession(request, { userId, orgId, remember: session.remember, familyId: session.familyId });
    setRefreshCookie(app.env, reply, token, session.remember);
    const accessToken = await app.tokens.signAccessToken({ userId, orgId });
    return ok({ accessToken, expiresIn: ACCESS_TTL_SECONDS, ...info } satisfies LoginResult);
  });

  app.post('/api/v1/auth/logout', { config: { public: true, ...limit(60, 1) } }, async (request, reply) => {
    assertSameOrigin(app, request);
    const raw = request.cookies[COOKIE_NAME];
    if (raw) {
      const session = await runAsSystem(() => AuthSession.findOne({ tokenHash: sha256(raw) }));
      if (session) {
        await revokeFamily(session.familyId);
        await auditAs(String(session.orgId), String(session.userId), { action: 'auth.logout', entity: 'user', entityId: String(session.userId) });
      }
    }
    clearRefreshCookie(app.env, reply);
    return ok({ loggedOut: true });
  });

  app.post('/api/v1/auth/logout-all', { config: { self: true, ...limit(20, 1) } }, async (request, reply) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    await revokeAllSessions(auth.userId);
    await auditAs(auth.orgId, auth.userId, { action: 'auth.logout_all', entity: 'user', entityId: auth.userId });
    clearRefreshCookie(app.env, reply);
    return ok({ loggedOut: true });
  });

  // Always answers the same, whether or not the email has an account.
  app.post('/api/v1/auth/forgot-password', { config: { public: true, ...limit(5, 15) } }, async (request) => {
    const { email } = forgotPasswordSchema.parse(request.body);
    const user = await runAsSystem(() => User.findOne({ email, status: 'active' }).lean());
    if (user) {
      const token = newToken();
      await runAsSystem(() =>
        PasswordReset.create({ userId: user._id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) }),
      );
      await app.mailer.send(
        resetPasswordMail(user.email, user.locale, {
          name: user.name,
          product: PRODUCT_NAME,
          link: `${app.env.APP_URL}/reset-password?token=${token}`,
          minutes: RESET_TTL_MS / 60_000,
        }),
      );
    }
    return ok({ sent: true });
  });

  app.post('/api/v1/auth/reset-password', { config: { public: true, ...limit(10, 15) } }, async (request) => {
    const { token, password } = resetPasswordSchema.parse(request.body);
    const reset = await runAsSystem(() => PasswordReset.findOne({ tokenHash: sha256(token) }));
    if (!reset || reset.usedAt || reset.expiresAt.getTime() < Date.now()) {
      throw invalid({ token: 'This link is invalid or has expired' });
    }
    const passwordHash = await hashPassword(password);
    reset.usedAt = new Date();
    await runAsSystem(() => reset.save());
    await runAsSystem(() =>
      User.updateOne(
        { _id: reset.userId },
        { passwordHash, passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null },
      ),
    );
    await revokeAllSessions(String(reset.userId));
    const orgs = await runAsSystem(() => Membership.find({ userId: reset.userId }).distinct('orgId'));
    for (const orgId of orgs) await auditAs(String(orgId), String(reset.userId), { action: 'auth.password_reset', entity: 'user', entityId: String(reset.userId) });
    return ok({ reset: true });
  });

  // ---- invites (public side) ----
  async function findPendingInvite(token: string) {
    const invite = await runAsSystem(() => Invite.findOne({ tokenHash: sha256(token) }));
    if (!invite || invite.status !== 'pending' || invite.expiresAt.getTime() < Date.now()) {
      throw notFound('Invitation');
    }
    return invite;
  }

  app.get<{ Params: { token: string } }>('/api/v1/auth/invites/:token', { config: { public: true, ...limit(30, 15) } }, async (request) => {
    const invite = await findPendingInvite(request.params.token);
    const [org, existing] = await runAsSystem(() =>
      Promise.all([Organization.findById(invite.orgId).lean(), User.exists({ email: invite.email })]),
    );
    const preview: InvitePreview = {
      email: invite.email,
      orgName: org?.name ?? '',
      role: invite.role,
      roleName: (await loadRoles(String(invite.orgId), [invite.role])).get(invite.role)!.name,
      existingUser: Boolean(existing),
    };
    return ok(preview);
  });

  app.post('/api/v1/auth/accept-invite', { config: { public: true, ...limit(10, 15) } }, async (request, reply) => {
    const body = acceptInviteSchema.parse(request.body);
    const invite = await findPendingInvite(body.token);
    const existing = await runAsSystem(() => User.findOne({ email: invite.email }));

    let userId: string;
    if (existing) {
      userId = String(existing._id);
    } else {
      const fields: Record<string, string> = {};
      if (!body.name) fields.name = 'Enter your name';
      if (!body.password) fields.password = 'Choose a password';
      if (Object.keys(fields).length > 0) throw invalid(fields);
      const created = await runAsSystem(async () =>
        User.create({ email: invite.email, name: body.name, passwordHash: await hashPassword(body.password as string), passwordChangedAt: new Date() }),
      );
      userId = String(created._id);
    }

    await runAsSystem(async () => {
      const filter = { orgId: invite.orgId, userId: new Types.ObjectId(userId), propertyId: invite.propertyId, role: invite.role };
      if (!(await Membership.exists(filter))) await Membership.create(filter);
      if (!invite.employeeId) return;
      // Whoever has an employee record already keeps that one, and the invitation still counts.
      await Employee.updateOne({ _id: invite.employeeId, orgId: invite.orgId, userId: null }, { $set: { userId: filter.userId } }).catch((e: unknown) => {
        if (!isDuplicateKey(e)) throw e;
      });
    });
    invite.status = 'accepted';
    invite.acceptedAt = new Date();
    await runAsSystem(() => invite.save());
    const orgId = String(invite.orgId);
    await auditAs(orgId, userId, {
      action: 'invite.accept',
      entity: 'invite',
      entityId: String(invite._id),
      propertyId: invite.propertyId ? String(invite.propertyId) : null,
    });

    // A new account is signed in straight away. An existing account signs in with its own password:
    // an emailed link alone must not open a session on an account that already has credentials.
    if (existing) return ok({ accepted: true, session: null });
    const session = await issueLogin(request, reply, userId, orgId, false);
    return ok({ accepted: true, session });
  });
}

declare module 'fastify' {
  interface FastifyInstance {
    issueLogin: (
      request: FastifyRequest,
      reply: FastifyReply,
      userId: string,
      orgId: string,
      remember: boolean,
      familyId?: string,
    ) => Promise<LoginResult | null>;
  }
}
