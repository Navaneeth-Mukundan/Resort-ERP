import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Types } from 'mongoose';
import { highestRole, isRole } from '@resort/shared';
import type { SessionInfo } from '@resort/shared';
import { loadRoles } from '../../auth/roles';
import type { Env } from '../../core/env';
import { runAsSystem } from '../../tenancy/context';
import { signFileUrl } from '../files/signing';
import { FileDoc } from '../files/model';
import { AuthSession, Membership, Organization, Property, User } from '../identity/models';
import type { AuthSessionDoc } from '../identity/models';
import type { FastifyInstance } from 'fastify';

export const COOKIE_NAME = 'resort_rt';
export const COOKIE_PATH = '/api/v1/auth';
const DAY = 24 * 3600 * 1000;
export const REMEMBER_TTL_MS = 30 * DAY;
export const SESSION_TTL_MS = DAY;
/** A refresh token that was rotated this recently may be presented again (two tabs racing). */
export const ROTATION_GRACE_MS = 10_000;

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
export const newToken = (): string => randomBytes(32).toString('base64url');

export function cookieOptions(env: Env, remember: boolean) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV !== 'test',
    sameSite: 'lax' as const,
    path: COOKIE_PATH,
    ...(remember ? { maxAge: REMEMBER_TTL_MS / 1000 } : {}),
  };
}

export function setRefreshCookie(env: Env, reply: FastifyReply, token: string, remember: boolean): void {
  void reply.setCookie(COOKIE_NAME, token, cookieOptions(env, remember));
}

export function clearRefreshCookie(env: Env, reply: FastifyReply): void {
  void reply.clearCookie(COOKIE_NAME, { ...cookieOptions(env, false), maxAge: 0 });
}

/** Starts a refresh-token chain (login) or continues one (rotation). Returns the raw token for the cookie. */
export async function createSession(
  request: FastifyRequest,
  input: { userId: string; orgId: string; remember: boolean; familyId?: string },
): Promise<string> {
  const token = newToken();
  await runAsSystem(() =>
    AuthSession.create({
      userId: new Types.ObjectId(input.userId),
      orgId: new Types.ObjectId(input.orgId),
      familyId: input.familyId ?? randomUUID(),
      tokenHash: sha256(token),
      remember: input.remember,
      expiresAt: new Date(Date.now() + (input.remember ? REMEMBER_TTL_MS : SESSION_TTL_MS)),
      userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300),
      ip: request.ip,
    } satisfies Partial<AuthSessionDoc>),
  );
  return token;
}

export function revokeFamily(familyId: string): Promise<unknown> {
  return runAsSystem(() => AuthSession.updateMany({ familyId, revokedAt: null }, { revokedAt: new Date() }));
}

export function revokeAllSessions(userId: string): Promise<unknown> {
  return runAsSystem(() =>
    AuthSession.updateMany({ userId: new Types.ObjectId(userId), revokedAt: null }, { revokedAt: new Date() }),
  );
}

/** Everything the web app needs to know about the signed-in user in one organization. */
export async function buildSessionInfo(app: FastifyInstance, userId: string, orgId: string): Promise<SessionInfo | null> {
  const [user, org, memberships] = await runAsSystem(() =>
    Promise.all([
      User.findById(userId).lean(),
      Organization.findById(orgId).lean(),
      Membership.find({ userId: new Types.ObjectId(userId), orgId: new Types.ObjectId(orgId) }).lean(),
    ]),
  );
  if (!user || !org || user.status !== 'active' || memberships.length === 0) return null;

  const held = memberships.map((m) => m.role);
  const roles = await loadRoles(orgId, held);
  const system = held.filter(isRole);
  const role = system.length > 0 ? highestRole(system) : held[0]!;
  const orgWide = memberships.some((m) => m.propertyId === null);
  const propertyIds = memberships.flatMap((m) => (m.propertyId ? [m.propertyId] : []));
  const properties = await runAsSystem(() =>
    Property.find({
      orgId: new Types.ObjectId(orgId),
      deletedAt: null,
      ...(orgWide ? {} : { _id: { $in: propertyIds } }),
    })
      .sort({ name: 1 })
      .lean(),
  );

  let avatarUrl: string | null = null;
  if (user.avatarFileId) {
    const file = await runAsSystem(() =>
      FileDoc.findOne({ _id: user.avatarFileId, orgId: new Types.ObjectId(orgId), deletedAt: null }).select('_id').lean(),
    );
    if (file) avatarUrl = signFileUrl(app, String(file._id)).url;
  }

  return {
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      phone: user.phone,
      avatarUrl,
      locale: user.locale,
      theme: user.theme,
      density: user.density,
    },
    org: { id: String(org._id), name: org.name },
    role,
    roleName: roles.get(role)!.name,
    permissions: [...new Set([...roles.values()].flatMap((r) => r.permissions))],
    properties: properties.map((p) => ({ id: String(p._id), slug: p.slug, name: p.name, location: p.location ?? '', status: p.status ?? 'active' })),
  };
}
