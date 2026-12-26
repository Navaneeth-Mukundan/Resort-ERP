import type { FastifyInstance, FastifyRequest } from 'fastify';
import { closeDaySchema } from '@resort/shared';
import type { Permission } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { ok } from '../../core/envelope';
import { forbidden } from '../../core/errors';
import { parseListQuery } from '../../core/list';
import { scopeOf } from '../bookings/routes';
import { closeDay, listAudits, previewDay } from './service';

type P = { Params: { propertyId: string } };

/** The business day: which one is open, what closing it would do, closing it, and the days closed so far. */
export function nightAuditRoutes(app: FastifyInstance): void {
  const base = '/api/v1/properties/:propertyId';
  const can = (request: FastifyRequest<P>, permission: Permission): boolean => Boolean(request.auth && hasPermission(request.auth, permission, request.params.propertyId));

  app.get<P>(`${base}/business-day`, { config: { permission: 'properties.view' } }, async (request) => ok((await scopeOf(request.params.propertyId)).property.day));

  app.get<P>(`${base}/night-audit`, { config: { permission: 'reports.operational.view' } }, async (request) => {
    const { scope, property } = await scopeOf(request.params.propertyId);
    return ok(await previewDay(scope, property, can(request, 'reports.financial.view')));
  });

  app.post<P>(`${base}/night-audit/close`, { config: { permission: 'nightAudit.run' } }, async (request) => {
    const body = closeDaySchema.parse(request.body);
    if (body.noShows.length > 0 && !can(request, 'bookings.cancel')) throw forbidden();
    const { scope, property } = await scopeOf(request.params.propertyId);
    return ok(await closeDay(scope, property, body, can(request, 'reports.financial.view')));
  });

  app.get<P>(`${base}/night-audits`, { config: { permission: 'reports.operational.view' } }, async (request) => {
    const { scope } = await scopeOf(request.params.propertyId);
    const { page, pageSize } = parseListQuery(request.query as Record<string, unknown>, { sortable: ['date'], filterable: {}, defaultSort: 'date:desc' });
    const { data, total } = await listAudits(scope, page, pageSize, can(request, 'reports.financial.view'));
    return ok(data, { page, pageSize, total });
  });
}
