import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  ImportResult,
  ImportUnitsInput,
  ParsedSheet,
  RateCalendarResult,
  RatePlanFields,
  RatePlanRecord,
  UnitBlockRecord,
  UnitRecord,
  UnitTypeRecord,
} from '@resort/shared';
import { api } from '../client';
import { listQuery } from '../list-params';
import type { ListParams } from '../list-params';
import { queryKeys } from '../query-keys';

const base = (propertyId: string) => `/api/v1/properties/${propertyId}`;

export type UnitFieldsInput = Partial<{
  name: string;
  unitTypeId: string;
  bedrooms: number;
  bathrooms: number;
  maxAdults: number;
  maxChildren: number;
  beds: string;
  floor: string;
  sizeM2: number | null;
  features: UnitRecord['features'];
  notes: string;
  active: boolean;
  status: 'vacant_clean' | 'vacant_dirty';
}>;

export type UnitTypeInput = Pick<UnitTypeRecord, 'name' | 'category' | 'defaultOccupancy' | 'baseRate' | 'description'>;
export type ImportInput = ImportUnitsInput;

/** Every unit, unit type, rate and import endpoint of a property. Mutations go through `usePropertyMutation`. */
export const unitsApi = {
  list: (propertyId: string, params: ListParams) => api.list<UnitRecord>(`${base(propertyId)}/units`, { query: listQuery(params) }),
  one: (propertyId: string, id: string) => api.get<UnitRecord>(`${base(propertyId)}/units/${id}`),
  update: (propertyId: string, id: string, input: UnitFieldsInput) => api.patch<UnitRecord>(`${base(propertyId)}/units/${id}`, { body: input }),
  remove: (propertyId: string, id: string) => api.delete<null>(`${base(propertyId)}/units/${id}`),
  duplicate: (propertyId: string, id: string, name: string) => api.post<UnitRecord>(`${base(propertyId)}/units/${id}/duplicate`, { body: { name } }),
  bulk: (propertyId: string, input: { ids: string[]; status?: 'vacant_clean' | 'vacant_dirty'; active?: boolean }) =>
    api.post<{ updated: number; requested: number }>(`${base(propertyId)}/units/bulk-update`, { body: input }),
  addPhoto: (propertyId: string, id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<UnitRecord>(`${base(propertyId)}/units/${id}/photos`, { body: form });
  },
  removePhoto: (propertyId: string, id: string, fileId: string) => api.delete<UnitRecord>(`${base(propertyId)}/units/${id}/photos/${fileId}`),
  blocks: (propertyId: string, id: string) => api.get<UnitBlockRecord[]>(`${base(propertyId)}/units/${id}/blocks`),
  addBlock: (propertyId: string, id: string, input: { from: string; to: string; reason: string }) =>
    api.post<UnitBlockRecord>(`${base(propertyId)}/units/${id}/blocks`, { body: input }),
  removeBlock: (propertyId: string, id: string, blockId: string) => api.delete<null>(`${base(propertyId)}/units/${id}/blocks/${blockId}`),

  updateType: (propertyId: string, id: string, input: Partial<UnitTypeInput>) => api.patch<UnitTypeRecord>(`${base(propertyId)}/unit-types/${id}`, { body: input }),

  plans: (propertyId: string) => api.get<RatePlanRecord[]>(`${base(propertyId)}/rate-plans`),
  createPlan: (propertyId: string, input: RatePlanFields) => api.post<RatePlanRecord>(`${base(propertyId)}/rate-plans`, { body: input }),
  updatePlan: (propertyId: string, id: string, input: Partial<RatePlanFields>) => api.patch<RatePlanRecord>(`${base(propertyId)}/rate-plans/${id}`, { body: input }),
  removePlan: (propertyId: string, id: string) => api.delete<null>(`${base(propertyId)}/rate-plans/${id}`),
  calendar: (propertyId: string, from: string, days: number) => api.get<RateCalendarResult>(`${base(propertyId)}/rate-calendar`, { query: { from, days } }),
  setRates: (propertyId: string, input: { unitTypeId: string; from: string; to: string; rate: number | null }) =>
    api.put<{ days: number; rate: number | null }>(`${base(propertyId)}/rate-calendar`, { body: input }),

  importTemplate: (propertyId: string) => api.get<{ filename: string; contentType: string; base64: string }>(`${base(propertyId)}/units/import/template`),
  importParse: (propertyId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api.post<ParsedSheet>(`${base(propertyId)}/units/import/parse`, { body: form });
  },
  importRun: (propertyId: string, input: ImportInput) => api.post<ImportResult>(`${base(propertyId)}/units/import`, { body: input }),
};

export function useUnitsList(propertyId: string, params: ListParams) {
  return useQuery({
    queryKey: queryKeys.properties.unitsList(propertyId, params),
    queryFn: ({ signal }) => api.list<UnitRecord>(`${base(propertyId)}/units`, { query: listQuery(params), signal }),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}

export function useUnit(propertyId: string, id: string | null) {
  return useQuery({
    queryKey: queryKeys.properties.unit(propertyId, id ?? ''),
    queryFn: () => unitsApi.one(propertyId, id as string),
    enabled: Boolean(propertyId && id),
  });
}

export function useUnitBlocks(propertyId: string, id: string | null) {
  return useQuery({
    queryKey: queryKeys.properties.unitBlocks(propertyId, id ?? ''),
    queryFn: () => unitsApi.blocks(propertyId, id as string),
    enabled: Boolean(propertyId && id),
  });
}

export function useRatePlans(propertyId: string) {
  return useQuery({ queryKey: queryKeys.properties.ratePlans(propertyId), queryFn: () => unitsApi.plans(propertyId), enabled: Boolean(propertyId) });
}

export function useRateCalendar(propertyId: string, from: string, days: number) {
  return useQuery({
    queryKey: queryKeys.properties.calendar(propertyId, from, days),
    queryFn: () => unitsApi.calendar(propertyId, from, days),
    enabled: Boolean(propertyId),
    placeholderData: keepPreviousData,
  });
}
