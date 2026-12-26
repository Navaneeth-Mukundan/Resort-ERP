import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { createTokens } from './auth/tokens';
import type { Tokens } from './auth/tokens';
import { pingDb } from './core/db';
import type { DbPing } from './core/db';
import type { Env } from './core/env';
import { registerErrorHandling } from './plugins/errors';
import { registerSecurity } from './plugins/security';
import { authRoutes } from './modules/auth/routes';
import { inviteRoutes } from './modules/auth/invite-routes';
import { meRoutes } from './modules/auth/me-routes';
import { auditRoutes } from './modules/audit/routes';
import { fileRoutes } from './modules/files/routes';
import { LocalDiskStorage } from './modules/files/local-storage';
import type { FileStorage } from './modules/files/storage';
import { healthRoutes } from './modules/health/routes';
import { importRoutes } from './modules/properties/import-routes';
import { rateRoutes } from './modules/properties/rate-routes';
import { organizationRoutes } from './modules/properties/org-routes';
import { propertyRoutes } from './modules/properties/routes';
import { guestRoutes } from './modules/guests/routes';
import { frontDeskRoutes } from './modules/bookings/front-desk-routes';
import { billingRoutes } from './modules/billing/routes';
import { bookingRoutes } from './modules/bookings/routes';
import { employeeRoutes } from './modules/employees/routes';
import { expenseRoutes } from './modules/expenses/routes';
import { nightAuditRoutes } from './modules/night-audit/routes';
import { importDataRoutes } from './modules/imports/routes';
import { exportRoutes } from './modules/imports/export';
import { publicRoutes } from './modules/integrations/public-routes';
import { integrationRoutes } from './modules/integrations/routes';
import { teamRoutes } from './modules/identity/team-routes';
import { notificationRoutes } from './modules/notifications/routes';
import { reportRoutes } from './modules/reports/routes';
import { unitRoutes } from './modules/properties/unit-routes';
import { ConsoleMailer } from './modules/mail/mailer';
import type { Mailer } from './modules/mail/mailer';

declare module 'fastify' {
  interface FastifyInstance {
    env: Env;
    tokens: Tokens;
    mailer: Mailer;
    storage: FileStorage;
    ping: () => Promise<DbPing>;
  }
}

/** Things tests (and later, other environments) replace. */
export interface AppDeps {
  mailer?: Mailer;
  storage?: FileStorage;
  ping?: () => Promise<DbPing>;
}

export function buildApp(env: Env, deps: AppDeps = {}) {
  const app = Fastify({ logger: env.NODE_ENV !== 'test' });

  app.decorate('env', env);
  app.decorate('tokens', createTokens(env.JWT_SECRET));
  app.decorate('mailer', deps.mailer ?? buildMailer(env, app.log));
  app.decorate('storage', deps.storage ?? new LocalDiskStorage(env.UPLOAD_DIR));
  app.decorate('ping', deps.ping ?? (() => pingDb()));

  registerErrorHandling(app);
  registerSecurity(app, app.tokens);

  void app.register(cors, {
    origin: [env.APP_URL],
    credentials: true,
    exposedHeaders: ['retry-after'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  void app.register(cookie);
  // Limits apply only to routes that opt in with config.rateLimit (auth routes). In-memory store for now;
  // it moves to Redis when more than one API instance runs.
  void app.register(rateLimit, { global: false });
  void app.register(multipart, { limits: { files: 1, fields: 10 } });

  // Routes register after the plugins above have loaded (Fastify loads `register` calls in order), so the
  // rate-limit plugin sees every route's config.
  void app.register(async (scope) => {
    healthRoutes(scope);
    authRoutes(scope);
    meRoutes(scope);
    inviteRoutes(scope);
    auditRoutes(scope);
    fileRoutes(scope);
    propertyRoutes(scope);
    unitRoutes(scope);
    importRoutes(scope);
    rateRoutes(scope);
    guestRoutes(scope);
    bookingRoutes(scope);
    frontDeskRoutes(scope);
    billingRoutes(scope);
    nightAuditRoutes(scope);
    expenseRoutes(scope);
    employeeRoutes(scope);
    reportRoutes(scope);
    organizationRoutes(scope);
    teamRoutes(scope);
    notificationRoutes(scope);
    importDataRoutes(scope);
    exportRoutes(scope);
    integrationRoutes(scope);
    publicRoutes(scope);
  });
  return app;
}

function buildMailer(env: Env, log: { info(obj: object, msg?: string): void; warn(msg: string): void }): Mailer {
  if (env.MAIL_PROVIDER === 'resend') {
    log.warn('MAIL_PROVIDER=resend has no adapter yet: mail is logged to the console instead of sent');
  }
  return new ConsoleMailer(env.MAIL_FROM, log);
}
