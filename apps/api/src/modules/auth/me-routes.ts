import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { changePasswordSchema, updateProfileSchema } from '@resort/shared';
import { forbidden, invalid, unauthenticated } from '../../core/errors';
import { ok } from '../../core/envelope';
import { runAsSystem, runWithTenant } from '../../tenancy/context';
import { diffChanges } from '../audit/service';
import { receiveUpload } from '../files/upload';
import { User } from '../identity/models';
import { hashPassword, verifyPassword } from './password';
import { auditAs } from './routes';
import { buildSessionInfo, revokeAllSessions } from './sessions';

/** The signed-in user's own account: profile, photo, password. Needs a session, not a permission key. */
export function meRoutes(app: FastifyInstance): void {
  const limited = (max: number, minutes: number) =>
    app.env.RATE_LIMIT_ENABLED ? { rateLimit: { max, timeWindow: `${minutes} minutes` } } : { rateLimit: false as const };

  async function currentInfo(userId: string, orgId: string) {
    const info = await buildSessionInfo(app, userId, orgId);
    if (!info) throw forbidden();
    return info;
  }

  app.get('/api/v1/me', { config: { self: true } }, async (request) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    return ok(await currentInfo(auth.userId, auth.orgId));
  });

  app.patch('/api/v1/me', { config: { self: true } }, async (request) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    const changes = updateProfileSchema.parse(request.body);
    const before = await runAsSystem(() => User.findById(auth.userId).lean());
    if (!before) throw unauthenticated();
    await runAsSystem(() => User.updateOne({ _id: before._id }, changes));
    const after = { ...before, ...changes };
    await auditAs(auth.orgId, auth.userId, {
      action: 'profile.update',
      entity: 'user',
      entityId: auth.userId,
      changes: diffChanges(before as unknown as Record<string, unknown>, after, Object.keys(changes)),
    });
    return ok(await currentInfo(auth.userId, auth.orgId));
  });

  app.post('/api/v1/me/password', { config: { self: true, ...limited(5, 15) } }, async (request, reply) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    const { currentPassword, newPassword } = changePasswordSchema.parse(request.body);
    const user = await runAsSystem(() => User.findById(auth.userId).select('+passwordHash'));
    if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw invalid({ currentPassword: 'Your current password is not correct' });
    }
    user.passwordHash = await hashPassword(newPassword);
    user.passwordChangedAt = new Date();
    await runAsSystem(() => user.save());
    // Every device signs out; this one gets a fresh session straight away.
    await revokeAllSessions(auth.userId);
    await auditAs(auth.orgId, auth.userId, { action: 'auth.password_change', entity: 'user', entityId: auth.userId });
    const session = await app.issueLogin(request, reply, auth.userId, auth.orgId, false);
    if (!session) throw forbidden();
    return ok(session);
  });

  app.post('/api/v1/me/avatar', { config: { self: true } }, async (request) => {
    const auth = request.auth;
    if (!auth) throw unauthenticated();
    // Deliberate, narrow elevation: a profile photo is an org-wide file even for a property-limited user.
    const file = await runWithTenant({ orgId: auth.orgId, userId: auth.userId, allowedPropertyIds: null }, () =>
      receiveUpload(app, request, {
        mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
        orgWide: true,
        auditAction: 'profile.avatar',
      }),
    );
    await runAsSystem(() => User.updateOne({ _id: new Types.ObjectId(auth.userId) }, { avatarFileId: file._id }));
    return ok(await currentInfo(auth.userId, auth.orgId));
  });
}
