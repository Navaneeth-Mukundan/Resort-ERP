import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { BusinessDay, CloseDayInput, DashboardData, NightAuditPreview, NightAuditRecord } from '@resort/shared';
import { useCurrentProperty } from '@/components/units/use-current-property';
import { todayString } from '@/lib/dates';
import { api } from '../client';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;

export const nightAuditApi = {
  close: (propertyId: string, input: CloseDayInput) => api.post<NightAuditRecord>(`${base(propertyId)}/night-audit/close`, { body: input }),
};

export function useBusinessDay(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.businessDay(propertyId), queryFn: () => api.get<BusinessDay>(`${base(propertyId)}/business-day`), enabled: Boolean(propertyId), refetchInterval: 60_000 });
}

/** "Today" at the property in the URL: its open business day. The property pages wait for it, so it is there on the first render. */
export function useToday(): string {
  return useBusinessDay(useCurrentProperty()?.id ?? '').data?.date ?? todayString();
}

export function useDashboard(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.dashboard(propertyId), queryFn: () => api.get<DashboardData>(`${base(propertyId)}/dashboard`), enabled: Boolean(propertyId), refetchInterval: 60_000 });
}

export function useNightAudit(propertyId: string) {
  return useQuery({ queryKey: queryKeys.bookings.nightAudit(propertyId), queryFn: () => api.get<NightAuditPreview>(`${base(propertyId)}/night-audit`), enabled: Boolean(propertyId), refetchInterval: 60_000 });
}

export function useNightAudits(propertyId: string, page: number) {
  return useQuery({
    queryKey: queryKeys.bookings.nightAudits(propertyId, page),
    queryFn: () => api.list<NightAuditRecord>(`${base(propertyId)}/night-audits`, { query: { page, pageSize: 10 } }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
