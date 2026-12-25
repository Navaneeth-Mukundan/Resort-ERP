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
  properties: {
    all: ['properties'] as const,
    list: ['properties', 'list'] as const,
    one: (id: string) => ['properties', 'one', id] as const,
    stats: ['properties', 'stats'] as const,
    overview: (from?: string, to?: string) => ['properties', 'overview', from ?? '', to ?? ''] as const,
    unitTypes: (id: string) => ['properties', id, 'unit-types'] as const,
    units: (id: string) => ['properties', id, 'units'] as const,
  },
  organization: ['organization'] as const,
  files: {
    all: ['files'] as const,
    list: (params: ListParams) => ['files', 'list', params] as const,
    url: (id: string) => ['files', 'url', id] as const,
  },
};
