import type { FastifyInstance } from 'fastify';
import { parseListQuery, runList } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { AuditLog } from './model';

export const auditListConfig: ListConfig = {
  sortable: ['createdAt', 'action', 'entity'],
  filterable: { action: 'string', entity: 'string', entityId: 'objectId', actorId: 'objectId', propertyId: 'objectId', createdAt: 'date' },
  searchable: ['action', 'entity'],
  defaultSort: 'createdAt:desc',
};

export function auditRoutes(app: FastifyInstance): void {
  app.get('/api/v1/audit-logs', { config: { permission: 'audit.view' } }, async (request) => {
    const parsed = parseListQuery(request.query as Record<string, unknown>, auditListConfig);
    return runList(AuditLog, parsed);
  });
}
