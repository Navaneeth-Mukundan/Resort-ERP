import { useQuery } from '@tanstack/react-query';
import type { HealthStatus } from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

/** API and database status (used by the status page and the offline banner). */
export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => api.get<HealthStatus>('/api/v1/health', { signal }),
    refetchInterval: 60_000,
  });
}
