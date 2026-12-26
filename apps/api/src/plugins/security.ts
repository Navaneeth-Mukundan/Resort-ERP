import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Types } from 'mongoose';
import type { Permission } from '@resort/shared';
import { forbidden, unauthenticated } from '../core/errors';
import { resolveAccess } from '../auth/access';
import type { AuthContext } from '../auth/access';
import { loadRoles } from '../auth/roles';
import type { Tokens } from '../auth/tokens';
import { Membership, User } from '../modules/identity/models';
import { runAsSystem, tenantStorage } from '../tenancy/context';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Permission key the caller must hold. Every non-public route declares one. */
    permission?: Permission;
    /** Route that needs no sign-in (health, signed file links). Must be said out loud. */
    public?: boolean;
    /** Needs a valid session but no permission key: the caller's own profile and password. */
    self?: boolean;
    /** Name of the route param holding the property id. Defaults to `propertyId`. */
    propertyParam?: string;
  }
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

const isObjectId = (v: unknown): v is string => typeof v === 'string' && Types.ObjectId.isValid(v) && v.length === 24;

async function loadAuth(tokens: Tokens, request: FastifyRequest): Promise<AuthContext> {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthenticated();
  const { userId, orgId } = await tokens.verifyAccessToken(header.slice(7));
  if (!isObjectId(userId) || !isObjectId(orgId)) throw unauthenticated();

  // Identity lookups happen before any tenant is known, so they run in system mode.
  const [user, memberships] = await runAsSystem(() =>
    Promise.all([
      User.findById(userId).select('status').lean<{ status: string }>(),
      Membership.find({ userId: new Types.ObjectId(userId), orgId: new Types.ObjectId(orgId) }).lean(),
    ]),
  );
  if (!user || user.status !== 'active') throw unauthenticated('This account is not active');
  if (memberships.length === 0) throw forbidden('You are not a member of this organization');
  const roles = await loadRoles(orgId, memberships.map((m) => m.role));
  return {
    userId,
    orgId,
    grants: memberships.map((m) => ({ propertyId: m.propertyId ? String(m.propertyId) : null, permissions: roles.get(m.role)!.permissions })),
  };
}

/**
 * Registers the three-step guard on the whole app:
 *  1. startup: a route must declare `config.permission` or `config.public`, otherwise the app will not boot;
 *  2. onRequest: verify the bearer token and load the caller's grants from the database (so revoking a
 *     role takes effect on the next request, not when the token expires);
 *  3. preHandler: check the permission (for the route's property, if it has one) and run the rest of the
 *     request inside the tenant context.
 * Call this BEFORE registering any route.
 */
export function registerSecurity(app: FastifyInstance, tokens: Tokens): void {
  app.addHook('onRoute', (route) => {
    if (route.method === 'OPTIONS' || route.url === '*') return; // CORS preflight and the 404 catch-all
    const config = (route.config ?? {}) as { permission?: Permission; public?: boolean; self?: boolean };
    if (!config.permission && !config.public && !config.self) {
      throw new Error(`Route ${String(route.method)} ${route.url} must declare config.permission, config.public or config.self`);
    }
  });

  app.addHook('onRequest', async (request) => {
    const config = request.routeOptions.config;
    if (!config || config.public) return;
    if (request.method === 'OPTIONS') return;
    request.auth = await loadAuth(tokens, request);
  });

  app.addHook('preHandler', (request, _reply, done) => {
    const config = request.routeOptions.config;
    const auth = request.auth;
    if (!config || config.public) return done();
    if (!auth) return done(unauthenticated());
    if (config.self && !config.permission) {
      // Own-account routes: a context that sees no property data unless the handler deliberately elevates.
      tenantStorage.run({ orgId: auth.orgId, userId: auth.userId, allowedPropertyIds: [], system: false }, done);
      return;
    }
    if (!config.permission) return done(); // the 404 catch-all: boot-time checks guarantee real routes never get here

    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const propertyId = params[config.propertyParam ?? 'propertyId'];
    if (propertyId !== undefined && !isObjectId(propertyId)) return done(forbidden());

    const access = resolveAccess(auth, config.permission, propertyId);
    if (!access.allowed) return done(forbidden());

    // Everything after this point (handler, serializers) sees only this organization.
    tenantStorage.run(
      { orgId: auth.orgId, userId: auth.userId, allowedPropertyIds: access.propertyIds, system: false },
      done,
    );
  });
}
