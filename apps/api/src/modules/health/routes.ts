import type { FastifyInstance } from 'fastify';
import { PRODUCT_NAME } from '@resort/shared';
import type { HealthStatus } from '@resort/shared';
import { AppError } from '../../core/errors';
import { ok } from '../../core/envelope';

export function healthRoutes(app: FastifyInstance): void {
  app.get('/api/v1/health', { config: { public: true } }, async () => {
    const db = await app.ping();
    if (!db.ok) throw new AppError('service_unavailable', 'The database is not reachable');
    const body: HealthStatus = { status: 'ok', product: PRODUCT_NAME, db };
    return ok(body);
  });
}
