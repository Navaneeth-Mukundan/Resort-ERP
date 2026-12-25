import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuditLogEntry } from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

export function useAuditLogs(params: ListParams = {}) {
  return useQuery({
    queryKey: queryKeys.auditLogs.list(params),
    queryFn: ({ signal }) => api.list<AuditLogEntry>('/api/v1/audit-logs', { query: listQuery(params), signal }),
    placeholderData: keepPreviousData,
  });
}
