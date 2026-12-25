import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import { createTokens } from './auth/tokens';
import type { Tokens } from './auth/tokens';
import { pingDb } from './core/db';
import type { DbPing } from './core/db';
import type { Env } from './core/env';
import { registerErrorHandling } from './plugins/errors';
import { registerSecurity } from './plugins/security';
import { auditRoutes } from './modules/audit/routes';
import { fileRoutes } from './modules/files/routes';
import { LocalDiskStorage } from './modules/files/local-storage';
import type { FileStorage } from './modules/files/storage';
import { healthRoutes } from './modules/health/routes';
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
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  void app.register(multipart, { limits: { files: 1, fields: 10 } });

  healthRoutes(app);
  auditRoutes(app);
  fileRoutes(app);
  return app;
}

function buildMailer(env: Env, log: { info(obj: object, msg?: string): void; warn(msg: string): void }): Mailer {
  if (env.MAIL_PROVIDER === 'resend') {
    log.warn('MAIL_PROVIDER=resend has no adapter yet: mail is logged to the console instead of sent');
  }
  return new ConsoleMailer(env.MAIL_FROM, log);
}
