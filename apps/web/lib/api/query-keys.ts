import type { ListParams } from './list-params';

/** Every TanStack Query key in one place, so invalidation never depends on a typo. */
export const queryKeys = {
  health: ['health'] as const,
  auditLogs: {
    all: ['audit-logs'] as const,
    list: (params: ListParams) => ['audit-logs', 'list', params] as const,
  },
  invites: {
    all: ['invites'] as const,
    list: (params: ListParams) => ['invites', 'list', params] as const,
  },
  files: {
    all: ['files'] as const,
    list: (params: ListParams) => ['files', 'list', params] as const,
    url: (id: string) => ['files', 'url', id] as const,
  },
};
