import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  OrganizationRecord,
  OverviewResult,
  PropertyRecord,
  PropertyStats,
  UnitRecord,
  UnitTypeRecord,
  UpdatePropertyInput,
} from '@resort/shared';
import { api } from '../client';
import { queryKeys } from '../query-keys';

type UnitTypeInput = Pick<UnitTypeRecord, 'name' | 'category' | 'defaultOccupancy' | 'baseRate' | 'description'>;

export const propertiesApi = {
  list: () => api.get<PropertyRecord[]>('/api/v1/properties'),
  one: (id: string) => api.get<PropertyRecord>(`/api/v1/properties/${id}`),
  create: (input: { name: string; type: PropertyRecord['type'] }) => api.post<PropertyRecord>('/api/v1/properties', { body: input }),
  update: (id: string, input: UpdatePropertyInput) => api.patch<PropertyRecord>(`/api/v1/properties/${id}`, { body: input }),
  activate: (id: string) => api.post<PropertyRecord>(`/api/v1/properties/${id}/activate`),
  remove: (id: string) => api.delete<null>(`/api/v1/properties/${id}`),
  addPhoto: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<PropertyRecord>(`/api/v1/properties/${id}/photos`, { body: form });
  },
  orderPhotos: (id: string, photoIds: string[]) => api.put<PropertyRecord>(`/api/v1/properties/${id}/photos`, { body: { photoIds } }),
  removePhoto: (id: string, fileId: string) => api.delete<PropertyRecord>(`/api/v1/properties/${id}/photos/${fileId}`),
  setLogo: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<PropertyRecord>(`/api/v1/properties/${id}/logo`, { body: form });
  },
  removeLogo: (id: string) => api.delete<PropertyRecord>(`/api/v1/properties/${id}/logo`),
  unitTypes: (id: string) => api.get<UnitTypeRecord[]>(`/api/v1/properties/${id}/unit-types`),
  addUnitType: (id: string, input: UnitTypeInput) => api.post<UnitTypeRecord>(`/api/v1/properties/${id}/unit-types`, { body: input }),
  removeUnitType: (id: string, typeId: string) => api.delete<null>(`/api/v1/properties/${id}/unit-types/${typeId}`),
  units: (id: string) => api.get<UnitRecord[]>(`/api/v1/properties/${id}/units`, { query: { pageSize: 100 } }),
  addUnits: (id: string, input: { unitTypeId: string; names: string[] }) => api.post<UnitRecord[]>(`/api/v1/properties/${id}/units`, { body: input }),
  removeUnit: (id: string, unitId: string) => api.delete<null>(`/api/v1/properties/${id}/units/${unitId}`),
};

export function useProperties() {
  return useQuery({ queryKey: queryKeys.properties.list, queryFn: propertiesApi.list });
}

export function useProperty(id: string | undefined) {
  return useQuery({ queryKey: queryKeys.properties.one(id ?? ''), queryFn: () => propertiesApi.one(id as string), enabled: Boolean(id) });
}

/** Today's numbers for every property the caller can see. */
export function usePropertyStats(enabled = true) {
  return useQuery({
    queryKey: queryKeys.properties.stats,
    queryFn: ({ signal }) => api.get<PropertyStats[]>('/api/v1/properties/stats', { signal }),
    enabled,
    refetchInterval: 60_000,
  });
}

export function useOverview(enabled: boolean, range: { from?: string; to?: string } = {}) {
  return useQuery({
    queryKey: queryKeys.properties.overview(range.from, range.to),
    queryFn: ({ signal }) =>
      api.get<OverviewResult>('/api/v1/properties/overview', {
        signal,
        query: { ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) },
      }),
    enabled,
  });
}

export function useUnitTypes(propertyId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.properties.unitTypes(propertyId ?? ''),
    queryFn: () => propertiesApi.unitTypes(propertyId as string),
    enabled: Boolean(propertyId),
  });
}

export function useUnits(propertyId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.properties.units(propertyId ?? ''),
    queryFn: () => propertiesApi.units(propertyId as string),
    enabled: Boolean(propertyId),
  });
}

/** Any change to a property (or its units) refreshes every property query, and the session list is refreshed by callers. */
export function usePropertyMutation<TInput, TResult>(fn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.properties.all }),
  });
}

export function useOrganization() {
  return useQuery({ queryKey: queryKeys.organization, queryFn: () => api.get<OrganizationRecord>('/api/v1/organization') });
}
