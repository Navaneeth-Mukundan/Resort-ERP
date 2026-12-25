import Fastify from 'fastify';
import { PRODUCT_NAME } from '@resort/shared';
import type { Env } from './core/env';

export function buildApp(env: Env) {
  const app = Fastify({ logger: env.NODE_ENV !== 'test' });

  app.get('/api/v1/health', async () => ({
    data: { status: 'ok', product: PRODUCT_NAME },
    meta: {},
  }));

  return app;
}
