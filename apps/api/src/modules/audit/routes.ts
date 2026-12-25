import type { FastifyInstance } from 'fastify';
import type { AuditLogEntry } from '@resort/shared';
import { parseListQuery, runList } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { AuditLog } from './model';

export const auditListConfig: ListConfig = {
  sortable: ['createdAt', 'action', 'entity'],
  filterable: { action: 'string', entity: 'string', entityId: 'objectId', actorId: 'objectId', propertyId: 'objectId', createdAt: 'date' },
  searchable: ['action', 'entity'],
  defaultSort: 'createdAt:desc',
};

const idOrNull = (v: unknown): string | null => (v ? String(v) : null);

function toEntry(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row._id),
    action: String(row.action),
    entity: String(row.entity),
    entityId: String(row.entityId),
    actorId: idOrNull(row.actorId),
    propertyId: idOrNull(row.propertyId),
    changes: (row.changes as AuditLogEntry['changes']) ?? [],
    createdAt: new Date(row.createdAt as Date).toISOString(),
  };
}

export function auditRoutes(app: FastifyInstance): void {
  app.get('/api/v1/audit-logs', { config: { permission: 'audit.view' } }, async (request) => {
    const parsed = parseListQuery(request.query as Record<string, unknown>, auditListConfig);
    return runList(AuditLog, parsed, { map: toEntry });
  });
}
